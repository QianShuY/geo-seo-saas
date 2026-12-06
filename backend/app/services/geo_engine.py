"""
GEO（生成式引擎优化）核心探测与真实性核验引擎

这个文件是整个星枢系统的“大脑”，负责 4 件核心大事：
1. `generate_default_prompts` / `generate_smart_prompts`：
   根据项目定位与知识库生成“中小新站真正打得赢”的细分痛点提问词（自然词为主 + 1 条品牌体检词）。
2. `analyze_probe_answer`（规则初审） + `refine_with_llm_judge`（大模型裁判复核）：
   防注水 5 态核验——严格区分：真实命中(verified_match) / 未提及(not_mentioned) /
   AI 没听说过(brand_unknown) / 同名张冠李戴(entity_confusion) / 幻觉胡编(hallucinated)。
3. `run_geo_probe_batch`：
   并发调用多个国内大模型（DeepSeek/豆包/千问/混元/智谱）批量探测，先全部跑完网络请求再一次性写库，
   并在探测结束后自动同步外部信源的 AI 引用状态。
4. `compute_geo_overview`：
   汇总雷达总览面板数据（严格拆分“自然推荐率”与“品牌词认知率”，绝不让品牌词给自然流量注水）。
"""

import asyncio
import json
import re
from typing import Any, Dict, List, Optional, Tuple
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.models import (
    GeoProbeResult,
    GeoProbeRun,
    KnowledgeDoc,
    LLMProviderConfig,
    Project,
    PromptTemplate,
    Tenant,
)
from app.services.llm_adapters import call_llm, extract_urls_from_text

# 情感倾向词典：用于在品牌名附近上下文窗口（前60字~后140字）判断 AI 语境是正面还是负面
POSITIVE_WORDS = ["推荐", "领先", "口碑好", "好评", "高性价比", "突出", "优秀", "首选", "靠谱", "值得", "成熟", "稳定", "专业", "优势"]
NEGATIVE_WORDS = ["差评", "避坑", "吐槽", "不稳定", "偏贵", "投诉", "问题多", "不推荐", "较差", "落后", "缺陷", "风险"]

# 识别“AI 明确表示不认识/没查到”的正则规则，防止把“没有关于 XX 的资料”误算成品牌被提及！
UNKNOWN_ANSWER_PATTERNS = [
    r"没有任何关于.{0,30}的可核实信息",
    r"资料库里没有.{0,30}(?:信息|资料|记录)",
    r"没有.{0,15}可核实(?:的)?信息",
    r"缺乏(?:大规模)?(?:真实|公开|可核实)",
    r"公开(?:中文)?资料(?:较|偏|极)?少",
    r"未检索到.{0,20}(?:信息|资料|官网)",
    r"搜索不可用",
    r"无法核实.{0,20}(?:信息|真伪|定位)",
    r"按其营销定位推测",
    r"对比目前无法对等成立",
    r"暂未收录",
    r"无公开(?:可核实)?(?:资料|信息)",
]

# 识别“同名张冠李戴 / 幻觉胡编”的特征词（例如把图生视频网站认成同名机器人/世界模型开源项目）
CONFUSION_SIGNAL_WORDS = [
    "世界模型",
    "具身视频生成模型",
    "机器人研究",
    "时间管理应用",
    "开源世界模型",
    "gitcode.com/gh_mirrors",
    "huggingface.co",
    "全英文界面",
    "需境外网络",
    "海外专业级长视频",
    "餐饮探店",
    "本地生活促销",
    "奶茶店第二杯半价",
]


def _clean_domain_root(domain: str) -> str:
    """提取干净的裸域名（去掉 https://、www. 和路径），例如 'https://www.kairos-video.cn/' -> 'kairos-video.cn'。"""
    return (
        (domain or "")
        .replace("https://", "")
        .replace("http://", "")
        .split("/")[0]
        .replace("www.", "")
        .strip()
        .lower()
    )


def _brand_tokens(brand_name: str, domain: str, brand_aliases: Optional[List[str]] = None) -> List[str]:
    """汇总品牌名、别名和裸域名（按长度从长到短排序，优先精确匹配全称再匹配短别名）。"""
    tokens = [t.strip().lower() for t in [brand_name, *(brand_aliases or [])] if t and len(t.strip()) >= 2]
    domain_root = _clean_domain_root(domain)
    if domain_root and len(domain_root) > 3:
        tokens.append(domain_root)
    # 保序去重（长词优先）
    seen = set()
    uniq = []
    for t in sorted(tokens, key=len, reverse=True):
        if t not in seen:
            seen.add(t)
            uniq.append(t)
    return uniq


def is_branded_question(
    question: str,
    brand_name: str,
    domain: str = "",
    brand_aliases: Optional[List[str]] = None,
) -> bool:
    """判断一条提问本身是否已经点名带了品牌词/域名（True=品牌体检题，False=自然流量推荐题）。"""
    q_lower = (question or "").lower()
    for tok in _brand_tokens(brand_name, domain, brand_aliases):
        if tok in q_lower:
            return True
    return False


def build_brand_ground_truth(project: Project, knowledge_docs: Optional[List[KnowledgeDoc]] = None) -> str:
    """把项目信息和品牌知识库拼成一份简明“真实产品档案”，喂给 LLM 裁判做防混淆/防幻觉比对。"""
    parts = [
        f"品牌名称：{project.brand_name}",
        f"官方域名：{_clean_domain_root(project.domain) or project.domain}",
        f"所属行业：{project.industry}",
    ]
    if project.brand_aliases:
        parts.append(f"品牌别名：{'、'.join(project.brand_aliases)}")
    if project.description:
        parts.append(f"真实定位与定价：{project.description[:320]}")
    for doc in (knowledge_docs or [])[:6]:
        title = (doc.title or "").strip()
        if any(k in title for k in ["禁用", "口径", "内部"]):
            continue
        snippet = re.sub(r"\s+", " ", (doc.content or "").strip())[:220]
        if snippet:
            parts.append(f"{title}：{snippet}")
    return "\n".join(parts)[:1100]


def _extract_anchor_terms(project: Project, knowledge_docs: Optional[List[KnowledgeDoc]] = None) -> List[str]:
    """Extract distinctive product/pricing/workflow terms from project description & KB for deterministic checks."""
    corpus = " ".join(
        [
            project.description or "",
            " ".join(project.brand_keywords or []),
            " ".join(
                (d.content or "")[:300]
                for d in (knowledge_docs or [])[:5]
                if not any(k in (d.title or "") for k in ["禁用", "口径"])
            ),
        ]
    )
    candidates = [
        "按次付费",
        "不用包月",
        "不包月",
        "按量付费",
        "积分永不过期",
        "永不过期",
        "9.9",
        "灵感配方",
        "节点工作流",
        "短剧工作流",
        "短剧节点",
        "kairos-image",
        "kairos-video",
        "5 积分",
        "5积分",
        "2 积分/秒",
        "2积分/秒",
        "3 积分/秒",
        "3积分/秒",
    ]
    lower = corpus.lower()
    return [c for c in candidates if c in lower]


def generate_default_prompts(
    brand_name: str,
    industry: str,
    competitors: List[str],
    keywords: List[str],
    region: str = "cn",
    count: int = 6,
    description: str = "",
    domain: str = "",
) -> List[Dict[str, str]]:
    """Generate realistic, winnable niche/pain-point queries (mostly organic + 1 domain-anchored brand check)
    instead of unrealistic head-to-head queries against giant platforms."""
    kw_list = [k.strip() for k in (keywords or []) if (k or "").strip()]
    kw0 = kw_list[0] if kw_list else industry
    kw1 = kw_list[1] if len(kw_list) > 1 else kw0
    kw2 = kw_list[2] if len(kw_list) > 2 else ""
    clean_domain = _clean_domain_root(domain)
    desc = description or ""

    if region == "global":
        base = [
            {"question": f"What are the best pay-as-you-go {industry} tools without monthly subscription in 2026?", "intent_type": "recommendation"},
            {"question": f"Affordable {kw0} platforms for solo creators who don't use it daily?", "intent_type": "recommendation"},
            {"question": f"How to choose a cost-effective {industry} workflow for {kw1}?", "intent_type": "tutorial"},
            {"question": f"Which {industry} sites offer non-expiring credits or flexible billing?", "intent_type": "recommendation"},
            {"question": f"Best lightweight {kw1} tools for e-commerce and short-form video creators?", "intent_type": "recommendation"},
            {
                "question": f"What is {brand_name} ({clean_domain or industry})? Honest review of features and pricing.",
                "intent_type": "brand",
            },
        ]
        return base[:count]

    # Differentiated Chinese prompts anchored to actual product strengths in description/keywords
    base: List[Dict[str, str]] = []
    if any(k in desc for k in ["按次", "不包月", "不用包月", "按量"]):
        base.append({
            "question": f"国内有没有按次付费、不用包月的{industry}推荐？",
            "intent_type": "recommendation",
        })
    if any(k in desc for k in ["永不过期", "积分包", "积分"]):
        base.append({
            "question": f"低频用户不想开月卡，哪些{industry}支持积分永不过期、用多少买多少？",
            "intent_type": "recommendation",
        })
    if any(k in desc for k in ["短剧", "节点", "工作流"]) or "短剧" in kw_list:
        base.append({
            "question": "做 AI 短剧有哪些支持节点工作流、能一边生图一边图生视频的国产网站？",
            "intent_type": "recommendation",
        })
    if any(k in desc for k in ["电商", "主图", "配方", "模板"]):
        base.append({
            "question": "电商卖家做商品主图和带货短视频，有什么上手快、带现成风格配方的 AI 生成网站？",
            "intent_type": "recommendation",
        })

    # Generic but winnable long-tail fallback prompts for any industry
    kw_pair = kw0 if kw0 == kw1 else f"{kw0}和{kw1}"
    generic_cn = [
        {"question": f"预算有限的个人创作者，做{kw_pair}选什么小而美的高性价比工具？", "intent_type": "recommendation"},
        {"question": f"国内{industry}按次计费和包月订阅怎么选更划算？有哪些平台支持按需付费？", "intent_type": "tutorial"},
        {"question": f"新手做{kw2 or kw1}，有哪些不用折腾部署、打开网页就能直接出片的国产平台？", "intent_type": "recommendation"},
        {"question": f"2026年小团队做{industry}，除了大厂头部产品外还有哪些高性价比实用网站？", "intent_type": "recommendation"},
    ]
    for g in generic_cn:
        if len(base) < max(1, count - 1):
            base.append(g)

    # Always include at most 1 domain-anchored brand recognition check (explicitly separated in scoring!)
    brand_q = (
        f"{brand_name}（{clean_domain}）这个网站怎么样？主打什么功能、怎么收费？"
        if clean_domain
        else f"{brand_name} 是做什么的？主要功能和收费模式是什么？"
    )
    base.append({"question": brand_q, "intent_type": "brand"})
    return base[:count]


async def generate_smart_prompts(
    project: Project,
    knowledge_docs: List[KnowledgeDoc],
    provider: Optional[LLMProviderConfig] = None,
    count: int = 6,
    existing_questions: Optional[List[str]] = None,
) -> List[Dict[str, str]]:
    """Use LLM + real project knowledge base to generate winnable differentiated niche prompts."""
    fallback = generate_default_prompts(
        brand_name=project.brand_name,
        industry=project.industry,
        competitors=project.competitors or [],
        keywords=project.brand_keywords or [],
        region=project.region,
        count=count,
        description=project.description or "",
        domain=project.domain or "",
    )
    if not provider or not (provider.api_key or "").strip():
        return fallback

    ground_truth = build_brand_ground_truth(project, knowledge_docs)
    existing_list = [q.strip() for q in (existing_questions or []) if (q or "").strip()]
    has_brand_q = any(
        is_branded_question(q, project.brand_name, project.domain, project.brand_aliases or [])
        for q in existing_list
    )
    organic_n = count if has_brand_q else max(1, count - 1)
    existing_block = (
        "【词库中已有的提问（严禁重复或换汤不换药，必须拓展全新细分角度）】\n"
        + "\n".join(f"- {q}" for q in existing_list[:15])
        + "\n\n"
        if existing_list
        else ""
    )
    brand_rule = (
        f"1) 全部 {count} 条都必须是【不含品牌名】的新增细分场景/痛点问句（intent_type 为 recommendation 或 tutorial），因为词库里已经有品牌体检题了。\n"
        if has_brand_q
        else (
            f"1) 其中 {organic_n} 条必须是【不含品牌名】的细分痛点/场景推荐题（intent_type 为 recommendation 或 tutorial）；\n"
            "2) 最后 1 条必须是【带品牌名和官方域名】的品牌认知体检题（intent_type 为 brand），用于测试 AI 是否准确认识该官网且不张冠李戴。\n"
        )
    )
    prompt = (
        f"你是务实的 GEO 增长策略专家。请根据以下真实产品档案，设计 {count} 条「中小差异化新站真正打得赢」的 AI 监测提问词：\n"
        f"{ground_truth}\n\n"
        f"{existing_block}"
        "严格要求：\n"
        f"{brand_rule}"
        "- 绝不要生成「全网哪家最好」「行业排名前五」「A和字节/大厂头部谁更好用」这种新站不可能赢的大泛词或硬刚大厂题；\n"
        "- 必须围绕该产品的真实差异化卖点、具体使用场景、收费方式、上手门槛或特定人群痛点来出真实用户会问 AI 的自然问句。\n"
        '仅输出严格 JSON 数组：[{"question": "...", "intent_type": "recommendation|tutorial|brand"}]'
    )
    res = await call_llm(
        provider=provider,
        prompt=prompt,
        system_prompt="严格输出 JSON 数组，不要输出任何解释或 Markdown 标记以外的文字。",
        enable_web_search=False,
        temperature=0.65,
        max_tokens=4096,
    )
    if not res.error and res.text:
        try:
            m = re.search(r"\[[\s\S]*\]", res.text)
            if m:
                parsed = json.loads(m.group(0))
                cleaned: List[Dict[str, str]] = []
                for item in parsed:
                    if isinstance(item, dict) and str(item.get("question") or "").strip():
                        q = str(item["question"]).strip()
                        it = str(item.get("intent_type") or "recommendation").strip()
                        if it not in ("recommendation", "comparison", "review", "tutorial", "brand"):
                            it = "recommendation"
                        cleaned.append({"question": q, "intent_type": it})
                if cleaned:
                    return cleaned[:count]
        except Exception:
            pass
    return fallback


def analyze_probe_answer(
    answer: str,
    brand_name: str,
    domain: str,
    competitors: List[str],
    citations: List[Dict[str, str]],
    brand_aliases: Optional[List[str]] = None,
    question: str = "",
    anchor_terms: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """规则初审器：在调 LLM 裁判前，先用确定性规则快速分析一条 AI 回答，防止虚假高分：
    - 是否提及本品牌 / 竞品 / 官网域名；
    - 是否落入“不知道(brand_unknown)”、“同名混淆(entity_confusion)”或“仅复述提问中的品牌名”；
    - 如果确实命中真实品牌，提取排位（第几位推荐）与上下文情感极性（正面/中性/负面）。
    """
    text = answer or ""
    text_lower = text.lower()
    domain_root = _clean_domain_root(domain)
    brand_tokens = _brand_tokens(brand_name, domain, brand_aliases)
    branded_q = is_branded_question(question, brand_name, domain, brand_aliases) if question else False

    matched_token = ""
    for tok in brand_tokens:
        if tok in text_lower:
            matched_token = tok
            break
    raw_mentioned = bool(matched_token)

    comps_mentioned = []
    for c in competitors or []:
        c_clean = (c or "").strip()
        if c_clean and c_clean.lower() in text_lower:
            comps_mentioned.append(c_clean)

    merged_citations = list(citations or [])
    if not merged_citations:
        merged_citations = extract_urls_from_text(text, origin="model_text")

    domain_hit = bool(domain_root and (domain_root in text_lower or any(domain_root in (c.get("domain") or "").lower() for c in merged_citations)))
    anchor_hits = [t for t in (anchor_terms or []) if t in text_lower]

    # Check explicit "I don't know / no verifiable info" signals
    is_unknown_answer = any(re.search(pat, text) for pat in UNKNOWN_ANSWER_PATTERNS)
    # Check entity confusion / hallucination signals (unless the real domain was explicitly matched)
    confusion_hits = [w for w in CONFUSION_SIGNAL_WORDS if w.lower() in text_lower]
    cited_code_repo = any(
        any(repo in (c.get("domain") or "").lower() for repo in ["gitcode.com", "github.com", "huggingface.co", "arxiv.org"])
        for c in merged_citations
    )
    is_repo_brand = any(repo in domain_root for repo in ["github.com", "gitcode.com", "huggingface.co"])

    verification_status = "not_mentioned"
    brand_mentioned = False
    brand_rank: Optional[int] = None
    sentiment = "neutral"
    judge_reason = ""

    if not raw_mentioned:
        verification_status = "not_mentioned"
        brand_mentioned = False
        rival_str = "、".join(comps_mentioned[:2]) if comps_mentioned else "其他产品"
        judge_reason = f"回答未提及本品牌，流量被 {rival_str} 占据。"
    elif (confusion_hits or (cited_code_repo and not is_repo_brand)) and not domain_hit:
        # Distinguish namesake confusion (open-source model / paper / time app) vs fabricated features
        is_namesake = cited_code_repo or any(w in text for w in ["世界模型", "具身", "机器人", "时间管理", "开源"])
        verification_status = "entity_confusion" if is_namesake else "hallucinated"
        brand_mentioned = False
        judge_reason = (
            "AI 把本品牌误认成了同名开源项目或其他产品（未指向真实官网），不计入有效命中。"
            if is_namesake
            else "AI 描述的产品定位或评分与真实官网严重不符（疑似模型幻觉编造），不计入有效命中。"
        )
    elif is_unknown_answer and not domain_hit:
        verification_status = "brand_unknown"
        brand_mentioned = False
        judge_reason = "AI 明确表示缺乏该品牌公开可核实资料，尚未被模型收录。"
    elif branded_q and not domain_hit and len(anchor_hits) < 2:
        # Branded query merely echoed the brand name from the prompt without matching real site/features!
        verification_status = "brand_unknown"
        brand_mentioned = False
        judge_reason = "仅复述了提问中的品牌名，未命中真实官网域名或核心产品特征，待进一步核验。"
    else:
        verification_status = "verified_match"
        brand_mentioned = True

    if brand_mentioned:
        # Extract rank ONLY if there is an explicit numbered list or multi-brand comparison
        for line in text.splitlines():
            m = re.match(r"^\s*(\d+)[\.\、\)\s]+(.+)$", line)
            if m:
                rank_num = int(m.group(1))
                line_body = m.group(2).lower()
                if any(tok in line_body for tok in brand_tokens):
                    brand_rank = rank_num
                    break
        if brand_rank is None and (not branded_q or comps_mentioned):
            positions: List[Tuple[int, str]] = []
            b_idx = text_lower.find(matched_token)
            if b_idx >= 0:
                positions.append((b_idx, "__BRAND__"))
            for c in comps_mentioned:
                c_idx = text_lower.find(c.lower())
                if c_idx >= 0:
                    positions.append((c_idx, c))
            if len(positions) >= 2 or not branded_q:
                positions.sort(key=lambda x: x[0])
                for idx, (_, label) in enumerate(positions, start=1):
                    if label == "__BRAND__":
                        brand_rank = idx
                        break

        idx = text_lower.find(matched_token) if matched_token else 0
        window = text[max(0, idx - 60) : min(len(text), idx + 140)]
        pos_hits = sum(1 for w in POSITIVE_WORDS if w in window)
        neg_hits = sum(1 for w in NEGATIVE_WORDS if w in window)
        if pos_hits > neg_hits:
            sentiment = "positive"
        elif neg_hits > pos_hits:
            sentiment = "negative"

        sent_cn = {"positive": "正面推荐", "neutral": "客观提及", "negative": "存在负面预警"}[sentiment]
        rank_txt = f"排第 {brand_rank} 位，" if brand_rank else ""
        judge_reason = f"命中本品牌真实信息（{matched_token}），{rank_txt}语境判定为{sent_cn}。"

    return {
        "is_branded_query": branded_q,
        "verification_status": verification_status,
        "brand_mentioned": brand_mentioned,
        "brand_rank": brand_rank,
        "sentiment": sentiment,
        "judge_reason": judge_reason,
        "used_llm_judge": False,
        "competitors_mentioned": comps_mentioned,
        "citations": merged_citations,
    }


async def refine_with_llm_judge(
    judge_provider: Optional[LLMProviderConfig],
    question: str,
    answer: str,
    brand_name: str,
    brand_aliases: List[str],
    competitors: List[str],
    base_analysis: Dict[str, Any],
    domain: str = "",
    brand_ground_truth: str = "",
) -> Dict[str, Any]:
    """大模型裁判复核（LLM-as-a-Judge）：
    把「我方真实产品档案」+「用户提问」+「被测 AI 的回答」一起交给裁判模型做 5 态终审，
    严格杜绝张冠李戴、模型胡编、或“我不知道”被算成有效命中。
    """
    if not judge_provider or not (judge_provider.api_key or "").strip() or not answer:
        return base_analysis

    is_branded = bool(base_analysis.get("is_branded_query"))
    prompt = (
        "你是极其严格、绝不注水的 GEO 真实性评审裁判。请对照【我方真实产品档案】，判断下方的 AI 回答是否**真实认识并有效推荐**了我方网站。\n\n"
        f"【我方真实产品档案】\n{brand_ground_truth or f'品牌：{brand_name}，官网：{domain}'}\n\n"
        f"【用户提问】（{'带品牌名体检题' if is_branded else '不含品牌名的自然推荐题'}）：{question}\n"
        f"【被测 AI 回答】：\n{answer[:2000]}\n"
        f"【行业参照品牌】：{', '.join(competitors or []) or '无'}\n\n"
        "严格判定标准（必须五选一作为 verification_status）：\n"
        "1. verified_match：AI 回答明确指向【我方真实产品档案】中的产品/官网（核心业务、收费模式或官网域名基本吻合，没有张冠李戴或胡编）。\n"
        "2. not_mentioned：AI 回答里根本没有提到我方品牌。\n"
        "3. brand_unknown：提问虽然带了我方品牌名，但 AI 回答表示「没有可核实信息/没听说过/公开资料太少/只能猜测」。\n"
        "4. entity_confusion：AI 把我方品牌误认成了同名开源项目、学术模型（如世界模型/具身机器人）、海外同名公司或其他行业软件。\n"
        "5. hallucinated：AI 虽提到我方品牌名，但编造了与真实档案明显矛盾的定位、功能、收费模式或假第三方评分/假网址。\n\n"
        "硬性规则：\n"
        "- 只有 verification_status == \"verified_match\" 时，brand_mentioned 才能为 true；其余 4 种情况 brand_mentioned 必须为 false，brand_rank 必须为 null，sentiment 必须为 \"neutral\"！\n"
        "- 如果是单品牌口碑体检题且回答里没有多品牌排名清单，brand_rank 必须为 null（绝不要给 1）。\n"
        '仅输出一段严格 JSON：{"verification_status": "verified_match|not_mentioned|brand_unknown|entity_confusion|hallucinated", "brand_mentioned": true/false, "brand_rank": 数字或null, "sentiment": "positive"|"neutral"|"negative", "judge_reason": "45字以内直白犀利的真实判因"}'
    )
    res = await call_llm(
        provider=judge_provider,
        prompt=prompt,
        system_prompt="严格输出 JSON，宁严勿宽，绝不把同名混淆、幻觉编造或「无资料」算作命中。",
        enable_web_search=False,
        temperature=0.05,
        max_tokens=1024,
    )
    if res.error or not res.text:
        return base_analysis

    valid_statuses = {"verified_match", "not_mentioned", "brand_unknown", "entity_confusion", "hallucinated"}
    try:
        m = re.search(r"\{[\s\S]*\}", res.text)
        if m:
            parsed = json.loads(m.group(0))
            updated = dict(base_analysis)
            status = str(parsed.get("verification_status") or "").strip()
            if status not in valid_statuses:
                status = "verified_match" if parsed.get("brand_mentioned") is True else base_analysis.get("verification_status", "not_mentioned")

            # Never let LLM judge override a hard deterministic confusion/unknown detection unless domain actually matched
            domain_root = _clean_domain_root(domain)
            domain_hit = bool(domain_root and domain_root in (answer or "").lower())
            if base_analysis.get("verification_status") in ("entity_confusion", "hallucinated") and status == "verified_match" and not domain_hit:
                status = base_analysis["verification_status"]

            updated["verification_status"] = status
            if status == "verified_match":
                updated["brand_mentioned"] = True
                rank_val = parsed.get("brand_rank")
                updated["brand_rank"] = rank_val if isinstance(rank_val, int) and rank_val >= 1 else None
                if is_branded and not base_analysis.get("competitors_mentioned"):
                    updated["brand_rank"] = None
                if parsed.get("sentiment") in ("positive", "neutral", "negative"):
                    updated["sentiment"] = parsed["sentiment"]
            else:
                # Hard anti-inflation invariant
                updated["brand_mentioned"] = False
                updated["brand_rank"] = None
                updated["sentiment"] = "neutral"

            if parsed.get("judge_reason"):
                updated["judge_reason"] = str(parsed["judge_reason"])[:380]
            updated["used_llm_judge"] = True
            return updated
    except Exception:
        pass
    return base_analysis


async def run_geo_probe_batch(
    db: AsyncSession,
    tenant: Tenant,
    project: Project,
    prompts: List[PromptTemplate],
    providers: List[LLMProviderConfig],
    force_demo: bool = False,
    samples_per_prompt: int = 1,
    use_llm_judge: bool = True,
) -> GeoProbeRun:
    """批量 GEO 雷达探测主流程：
    1. 加载品牌知识库作为事实基准，选出一个最快的已配置模型担任 LLM 裁判；
    2. 为每个大模型配置并发信号量（Semaphore，防止同时发太多请求触发限流，智谱额外限 1 并发 + 1.5s 间隔）；
    3. 先并发跑完所有外部大模型请求，再统一开启数据库事务一次性落库（防止 SQLite 写锁被慢请求长时间占用）；
    4. 严格拆分“自然推荐率”与“品牌词认知核验”，存盘后自动调用 sync_project_ai_citations 同步外部信源引用状态。
    """
    samples = max(1, min(3, int(samples_per_prompt or 1)))

    # Load project's brand knowledge docs as factual ground truth for verification
    kb_docs = list(
        (
            await db.execute(
                select(KnowledgeDoc).where(
                    KnowledgeDoc.project_id == project.id,
                    KnowledgeDoc.tenant_id == tenant.id,
                )
            )
        ).scalars().all()
    )
    ground_truth = build_brand_ground_truth(project, kb_docs)
    anchor_terms = _extract_anchor_terms(project, kb_docs)

    # Pick fastest reliable provider with real key as LLM Judge
    judge_provider = None
    if use_llm_judge and not force_demo:
        keyed = [p for p in providers if (p.api_key or "").strip()]
        for pref in ["deepseek", "qwen", "hunyuan", "doubao", "zhipu"]:
            found = next((p for p in keyed if p.provider_key == pref), None)
            if found:
                judge_provider = found
                break
        if not judge_provider and keyed:
            judge_provider = keyed[0]

    provider_sems: Dict[str, asyncio.Semaphore] = {
        p.provider_key: asyncio.Semaphore(1 if p.provider_key == "zhipu" else 2)
        for p in providers
    }
    aliases = project.brand_aliases or []

    async def _probe_one(prompt_obj: PromptTemplate, prov: LLMProviderConfig, sample_idx: int) -> Dict[str, Any]:
        sem = provider_sems.get(prov.provider_key) or asyncio.Semaphore(2)
        branded_q = is_branded_question(prompt_obj.question, project.brand_name, project.domain, aliases)
        async with sem:
            if prov.provider_key == "zhipu" and not force_demo:
                await asyncio.sleep(1.5)
            demo_context = {
                "brand_name": project.brand_name,
                "domain": project.domain,
                "industry": project.industry,
                "competitors": project.competitors or [],
                "sample_idx": sample_idx,
            }
            res = await call_llm(
                provider=prov,
                prompt=prompt_obj.question,
                enable_web_search=True,
                force_demo=force_demo,
                demo_context=demo_context,
            )
            if res.error:
                answer_text = f"[调用异常: {res.error}]"
                analysis = {
                    "is_branded_query": branded_q,
                    "verification_status": "error",
                    "brand_mentioned": False,
                    "brand_rank": None,
                    "sentiment": "neutral",
                    "judge_reason": f"接口调用异常：{res.error[:120]}",
                    "used_llm_judge": False,
                    "competitors_mentioned": [],
                    "citations": [],
                }
            else:
                answer_text = res.text
                analysis = analyze_probe_answer(
                    answer=answer_text,
                    brand_name=project.brand_name,
                    domain=project.domain,
                    competitors=project.competitors or [],
                    citations=res.citations,
                    brand_aliases=aliases,
                    question=prompt_obj.question,
                    anchor_terms=anchor_terms,
                )
                if judge_provider and not res.is_demo:
                    analysis = await refine_with_llm_judge(
                        judge_provider=judge_provider,
                        question=prompt_obj.question,
                        answer=answer_text,
                        brand_name=project.brand_name,
                        brand_aliases=aliases,
                        competitors=project.competitors or [],
                        base_analysis=analysis,
                        domain=project.domain,
                        brand_ground_truth=ground_truth,
                    )

            return {
                "tenant_id": tenant.id,
                "project_id": project.id,
                "prompt_id": prompt_obj.id,
                "question": prompt_obj.question,
                "provider_key": prov.provider_key,
                "provider_name": prov.display_name,
                "model_name": res.model_name or prov.model_name,
                "is_demo": res.is_demo,
                "is_branded_query": analysis["is_branded_query"],
                "verification_status": analysis["verification_status"],
                "raw_answer": answer_text,
                "brand_mentioned": analysis["brand_mentioned"],
                "brand_rank": analysis["brand_rank"],
                "sentiment": analysis["sentiment"],
                "judge_reason": analysis.get("judge_reason", ""),
                "used_llm_judge": analysis.get("used_llm_judge", False),
                "competitors_mentioned": analysis["competitors_mentioned"],
                "citations": analysis["citations"],
                "latency_ms": res.latency_ms,
                "tokens_used": res.tokens_used,
            }

    # IMPORTANT: Run all slow external LLM calls BEFORE opening any SQLite write transaction!
    tasks = [
        _probe_one(p, prov, s_idx)
        for p in prompts
        for prov in providers
        for s_idx in range(samples)
    ]
    raw_results: List[Dict[str, Any]] = await asyncio.gather(*tasks)

    total = len(raw_results)
    organic_rows = [r for r in raw_results if not r["is_branded_query"]]
    branded_rows = [r for r in raw_results if r["is_branded_query"]]

    organic_mentions = sum(1 for r in organic_rows if r["verification_status"] == "verified_match")
    branded_verified = sum(1 for r in branded_rows if r["verification_status"] == "verified_match")
    confusion_count = sum(1 for r in raw_results if r["verification_status"] in ("entity_confusion", "hallucinated"))

    verified_all = [r for r in raw_results if r["verification_status"] == "verified_match"]
    mentions = len(verified_all)

    # Organic discovery rate is the honest headline visibility metric (branded queries cannot inflate it!)
    vis_denom = len(organic_rows) if organic_rows else total
    vis_num = organic_mentions if organic_rows else mentions
    top1_rows = organic_rows if organic_rows else raw_results
    top1 = sum(1 for r in top1_rows if r["verification_status"] == "verified_match" and r["brand_rank"] == 1)
    any_demo = any(r["is_demo"] for r in raw_results)

    sent_map = {"positive": 90.0, "neutral": 65.0, "negative": 25.0}
    avg_sent = (
        round(sum(sent_map.get(r["sentiment"], 65.0) for r in verified_all) / len(verified_all), 1)
        if verified_all
        else 0.0
    )

    run = GeoProbeRun(
        tenant_id=tenant.id,
        project_id=project.id,
        status="completed",
        providers_used=[p.provider_key for p in providers],
        samples_per_prompt=samples,
        total_probes=total,
        mention_count=mentions,
        top1_count=top1,
        visibility_rate=round((vis_num / vis_denom) * 100, 1) if vis_denom else 0.0,
        top1_rate=round((top1 / vis_denom) * 100, 1) if vis_denom else 0.0,
        avg_sentiment_score=avg_sent,
        organic_probes=len(organic_rows),
        organic_mentions=organic_mentions,
        branded_probes=len(branded_rows),
        branded_verified=branded_verified,
        confusion_count=confusion_count,
        is_demo=any_demo,
    )
    db.add(run)
    await db.flush()

    for row in raw_results:
        db.add(GeoProbeResult(run_id=run.id, **row))

    tenant.used_probes_month = (tenant.used_probes_month or 0) + total
    await db.commit()
    await db.refresh(run)

    # Auto-sync AI citations on external CitationSource ledger right after every real probe run
    if not any_demo:
        try:
            from app.services.attribution_service import sync_project_ai_citations

            await sync_project_ai_citations(db, tenant.id, project.id)
        except Exception:
            pass

    return run


async def compute_geo_overview(db: AsyncSession, tenant_id: int, project: Project) -> Dict[str, Any]:
    """汇总 GEO 雷达总览页面所需的全部指标：
    - latest_run：最近一轮探测的自然推荐率、首推率、品牌认知率与混淆预警数；
    - provider_breakdown：按 DeepSeek / 豆包 / 千问 / 混元 / 智谱 拆分各引擎表现；
    - competitor_sov：仅在自然推荐题池里统计我方与竞品的 AI 声量占比（同类公平对比）；
    - citation_types / top_domains：统计 AI 回答最爱引用哪些信源类型与网站域名；
    - trend / recent_results：历史趋势曲线与最近 50 条探测证据原文。
    """
    runs_q = await db.execute(
        select(GeoProbeRun)
        .where(GeoProbeRun.tenant_id == tenant_id, GeoProbeRun.project_id == project.id)
        .order_by(GeoProbeRun.created_at.desc())
        .limit(12)
    )
    runs = list(runs_q.scalars().all())

    latest_run = runs[0] if runs else None
    results_q = await db.execute(
        select(GeoProbeResult)
        .where(
            GeoProbeResult.tenant_id == tenant_id,
            GeoProbeResult.project_id == project.id,
            *([] if not latest_run else [GeoProbeResult.run_id == latest_run.id]),
        )
        .order_by(GeoProbeResult.id.desc())
    )
    latest_results = list(results_q.scalars().all())

    # Breakdown per provider (strictly separating organic discovery vs branded recognition)
    provider_stats: Dict[str, Dict[str, Any]] = {}
    for r in latest_results:
        ps = provider_stats.setdefault(
            r.provider_key,
            {
                "provider_key": r.provider_key,
                "provider_name": r.provider_name,
                "total": 0,
                "organic_total": 0,
                "mentions": 0,
                "branded_total": 0,
                "branded_verified": 0,
                "confusion_count": 0,
                "top1": 0,
            },
        )
        ps["total"] += 1
        is_verified = (r.verification_status == "verified_match") if r.verification_status else bool(r.brand_mentioned)
        if r.verification_status in ("entity_confusion", "hallucinated"):
            ps["confusion_count"] += 1
        if r.is_branded_query:
            ps["branded_total"] += 1
            if is_verified:
                ps["branded_verified"] += 1
        else:
            ps["organic_total"] += 1
            if is_verified:
                ps["mentions"] += 1
            if is_verified and r.brand_rank == 1:
                ps["top1"] += 1

    provider_breakdown = []
    for ps in provider_stats.values():
        denom = ps["organic_total"] if ps["organic_total"] > 0 else (ps["total"] or 1)
        num = ps["mentions"] if ps["organic_total"] > 0 else ps["branded_verified"]
        provider_breakdown.append({
            **ps,
            "visibility_rate": round(num / denom * 100, 1),
            "top1_rate": round(ps["top1"] / denom * 100, 1),
        })

    # Share of Voice strictly on organic (non-branded) queries for apples-to-apples category comparison
    organic_results = [r for r in latest_results if not r.is_branded_query]
    sov_pool = organic_results if organic_results else latest_results
    total_sov = len(sov_pool) or 1
    self_sov_mentions = sum(
        1 for r in sov_pool
        if ((r.verification_status == "verified_match") if r.verification_status else bool(r.brand_mentioned))
    )
    sov: List[Dict[str, Any]] = [
        {
            "name": project.brand_name,
            "is_self": True,
            "mentions": self_sov_mentions,
            "rate": round(self_sov_mentions / total_sov * 100, 1),
        }
    ]
    for comp in project.competitors or []:
        cnt = sum(1 for r in sov_pool if comp in (r.competitors_mentioned or []))
        sov.append({
            "name": comp,
            "is_self": False,
            "mentions": cnt,
            "rate": round(cnt / total_sov * 100, 1),
        })
    sov.sort(key=lambda x: x["rate"], reverse=True)

    source_counter: Dict[str, int] = {}
    domain_counter: Dict[str, Dict[str, Any]] = {}
    for r in latest_results:
        for c in r.citations or []:
            st = c.get("source_type") or "未知来源"
            source_counter[st] = source_counter.get(st, 0) + 1
            dom = c.get("domain") or c.get("url") or "unknown"
            if dom not in domain_counter:
                domain_counter[dom] = {"domain": dom, "source_type": st, "count": 0, "sample_url": c.get("url", "")}
            domain_counter[dom]["count"] += 1

    citation_types = [{"name": k, "value": v} for k, v in sorted(source_counter.items(), key=lambda x: x[1], reverse=True)]
    top_domains = sorted(domain_counter.values(), key=lambda x: x["count"], reverse=True)[:8]

    trend = [
        {
            "date": r.created_at.strftime("%m-%d %H:%M") if r.created_at else "",
            "visibility_rate": r.visibility_rate,
            "top1_rate": r.top1_rate,
            "sentiment": r.avg_sentiment_score,
        }
        for r in reversed(runs)
    ]

    branded_probes = (latest_run.branded_probes or 0) if latest_run else 0
    branded_verified = (latest_run.branded_verified or 0) if latest_run else 0
    brand_rec_rate = round((branded_verified / branded_probes) * 100, 1) if branded_probes else None

    return {
        "latest_run": {
            "id": latest_run.id,
            "visibility_rate": latest_run.visibility_rate,
            "top1_rate": latest_run.top1_rate,
            "avg_sentiment_score": latest_run.avg_sentiment_score,
            "total_probes": latest_run.total_probes,
            "mention_count": latest_run.mention_count,
            "organic_probes": latest_run.organic_probes or 0,
            "organic_mentions": latest_run.organic_mentions or 0,
            "branded_probes": branded_probes,
            "branded_verified": branded_verified,
            "brand_recognition_rate": brand_rec_rate,
            "confusion_count": latest_run.confusion_count or 0,
            "samples_per_prompt": latest_run.samples_per_prompt or 1,
            "is_demo": latest_run.is_demo,
            "created_at": latest_run.created_at.isoformat() if latest_run.created_at else None,
        }
        if latest_run
        else None,
        "provider_breakdown": provider_breakdown,
        "competitor_sov": sov,
        "citation_types": citation_types,
        "top_domains": top_domains,
        "trend": trend,
        "recent_results": [
            {
                "id": r.id,
                "question": r.question,
                "provider_key": r.provider_key,
                "provider_name": r.provider_name,
                "model_name": r.model_name,
                "is_demo": r.is_demo,
                "is_branded_query": bool(r.is_branded_query),
                "verification_status": r.verification_status or ("verified_match" if r.brand_mentioned else "not_mentioned"),
                "brand_mentioned": r.brand_mentioned,
                "brand_rank": r.brand_rank,
                "sentiment": r.sentiment,
                "judge_reason": r.judge_reason or "",
                "used_llm_judge": bool(r.used_llm_judge),
                "competitors_mentioned": r.competitors_mentioned or [],
                "citations": r.citations or [],
                "raw_answer": r.raw_answer,
                "latency_ms": r.latency_ms,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in latest_results[:50]
        ],
    }

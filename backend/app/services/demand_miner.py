"""
真实搜索热词挖掘 & 全网真实信源盘点引擎
核心逻辑非常纯粹，只做两件事：
1. `mine_real_search_demand`：
   并发请求百度下拉、Bing 联想、360 搜索三个公开接口，把真实用户在搜的热词抓回来，
   清洗垃圾词 -> 合并去重 -> 按“多引擎同时命中 + 商业意向强度”打分排序 -> 转成自然提问句。
2. `run_web_presence_crosscheck`：
   直连检查官网（首页 / llms.txt / sitemap.xml）是否存活，再调联网大模型反查全网到底有没有
   第三方页面提到我们，并把搜到的网页拆分成：官网页面 / 第三方真实信源 / 同名开源项目干扰。
"""

import asyncio
import json
import re
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote
import httpx
from app.models.models import KnowledgeDoc, LLMProviderConfig, Project
from app.services.geo_engine import _clean_domain_root
from app.services.llm_adapters import call_llm, extract_urls_from_text

# 模拟常见 Chrome 浏览器的请求头，避免搜索引擎下拉接口拒绝空 User-Agent 的请求
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
}


async def _fetch_baidu_suggest(client: httpx.AsyncClient, seed: str) -> List[str]:
    """抓取百度搜索框下拉联想词（返回标准 JSON，例如输入“AI图生视频”返回真实用户在搜的长尾词）。"""
    try:
        url = f"https://www.baidu.com/sugrec?prod=pc&wd={quote(seed)}"
        r = await client.get(url)
        if r.status_code != 200:
            return []
        data = r.json()
        return [str(g.get("q", "")).strip() for g in (data.get("g") or []) if str(g.get("q", "")).strip()]
    except Exception:
        return []


async def _fetch_bing_suggest(client: httpx.AsyncClient, seed: str, market: str = "zh-CN") -> List[str]:
    """抓取 Bing 搜索框联想词（返回格式为 [原词, [联想词1, 联想词2, ...]]）。"""
    try:
        url = f"https://api.bing.com/osjson.aspx?query={quote(seed)}&market={market}"
        r = await client.get(url)
        if r.status_code != 200:
            return []
        data = r.json()
        if isinstance(data, list) and len(data) >= 2 and isinstance(data[1], list):
            return [str(x).strip() for x in data[1] if str(x).strip()]
        return []
    except Exception:
        return []


async def _fetch_360_suggest(client: httpx.AsyncClient, seed: str) -> List[str]:
    """抓取 360 搜索下拉联想词，补齐国内 PC 端长尾搜索样本。"""
    try:
        url = f"https://sug.so.360.cn/suggest?word={quote(seed)}&encodein=utf-8&encodeout=utf-8&format=json"
        r = await client.get(url)
        if r.status_code != 200:
            return []
        data = r.json()
        return [str(x.get("word", "")).strip() for x in (data.get("result") or []) if str(x.get("word", "")).strip()]
    except Exception:
        return []


def _build_default_seeds(project: Project, custom_seed: str = "") -> List[str]:
    """生成 4~5 个搜索“种子词”：
    - 用户如果自己填了核心词，就围绕它扩展「推荐 / 哪个好用 / 怎么选」；
    - 没填时，自动从项目行业、卖点（按次付费/性价比）和关键词里提炼种子词。
    """
    if custom_seed and custom_seed.strip():
        base = custom_seed.strip()
        return [
            base,
            f"{base} 推荐",
            f"{base} 哪个好用",
            f"{base} 怎么选",
        ]

    ind = (project.industry or "").strip()
    kws = [k.strip() for k in (project.brand_keywords or []) if (k or "").strip()]
    desc = project.description or ""

    # 去掉行业名末尾的“网站”二字（如“AI图生视频网站”->“AI图生视频”），下拉词命中面会大很多
    core = re.sub(r"网站$", "", ind).strip() or ind or (kws[0] if kws else project.brand_name)

    seeds: List[str] = [
        core,
        f"{core} 哪个好用",
        f"{core} 推荐",
    ]
    if any(k in desc for k in ["按次", "不包月", "按量", "积分"]):
        seeds.append(f"{core} 按次付费")
    elif any(k in desc for k in ["免费", "性价比"]):
        seeds.append(f"{core} 性价比")
    else:
        seeds.append(f"{core} 怎么选")

    for kw in kws:
        if len(kw) >= 2 and kw.lower() not in core.lower():
            candidate = f"AI{kw}" if ("ai" in ind.lower() and "ai" not in kw.lower()) else kw
            if candidate not in seeds:
                seeds.append(f"{candidate} 推荐")
                break

    # 保序去重，最多保留 5 个种子词控制抓取速度
    seen = set()
    uniq = []
    for s in seeds:
        k = s.lower()
        if k not in seen:
            seen.add(k)
            uniq.append(s)
    return uniq[:5]


def _classify_intent(keyword: str, brand_name: str, domain_root: str) -> str:
    """判断一条搜索词的用户意图：brand（查品牌）、tutorial（学教程）、recommendation（求推荐选型）。"""
    low = keyword.lower()
    if (brand_name and brand_name.lower() in low) or (domain_root and domain_root in low):
        return "brand"
    if any(w in keyword for w in ["怎么", "教程", "提示词", "工作流", "部署", "方法", "步骤", "技巧", "如何"]):
        return "tutorial"
    return "recommendation"


def _keyword_to_natural_question(keyword: str, intent_type: str) -> str:
    """把碎片化的搜索词（如“ai图生视频 按次付费”）组装成用户在 AI 对话框里会直接问的自然问句。"""
    kw = keyword.strip().rstrip("？?。！")
    if not kw:
        return ""
    if any(w in kw for w in ["哪个", "哪家", "什么", "怎么", "如何", "有没有", "值得", "推荐", "好用", "划算", "对比", "区别"]):
        return kw if kw.endswith("？") else f"{kw}？"
    if intent_type == "tutorial":
        return f"新手怎么用好「{kw}」？有哪些实用步骤和省钱避坑建议？"
    if intent_type == "brand":
        return f"{kw} 怎么样？主打什么功能、怎么收费？"
    return f"2026年关于「{kw}」，有哪些高性价比、上手简单的实用平台推荐？"


async def mine_real_search_demand(
    project: Project,
    existing_questions: List[str],
    custom_seed: str = "",
    refine_with_ai: bool = False,
    provider: Optional[LLMProviderConfig] = None,
    limit: int = 24,
) -> Dict[str, Any]:
    """真实热词挖掘主流程（零编造，每条词都标明来自百度/Bing/360 哪几个引擎）：
    1. 构造 4~5 个种子词，使用 asyncio.gather 同时并发请求三大搜索下拉接口（约 1 秒内全部返回）；
    2. 过滤太短/太长/破解盗版等垃圾词，并按“归一化去空格”合并去重、记录命中了几个引擎；
    3. 排序打分：多引擎共同出现的高热词排最前，其次看是否包含“推荐/好用/性价比/怎么选”等强购买意图词；
    4. 若用户勾选“AI 口语化润色”，再把前 12 条热词交给大模型改写成更像真人在 AI 里说的话。
    """
    seeds = _build_default_seeds(project, custom_seed=custom_seed)
    market = "en-US" if project.region == "global" else "zh-CN"

    # 合并去重用的字典：{归一化热词: {"keyword": 原始词, "sources": 命中的引擎集合, "seed_hits": 命中次数}}
    merged: Dict[str, Dict[str, Any]] = {}
    source_counts = {"baidu": 0, "bing": 0, "so360": 0}

    async with httpx.AsyncClient(timeout=6.0, follow_redirects=True, headers=HEADERS) as client:
        tasks = []
        meta = []
        for s in seeds:
            if project.region != "global":
                tasks.append(_fetch_baidu_suggest(client, s))
                meta.append(("baidu", "百度下拉", s))
                tasks.append(_fetch_360_suggest(client, s))
                meta.append(("so360", "360 搜索", s))
            tasks.append(_fetch_bing_suggest(client, s, market=market))
            meta.append(("bing", "Bing 联想", s))

        # asyncio.gather：把十几个 HTTP 请求一次性发出去并发等结果，比串行快 10 倍
        results = await asyncio.gather(*tasks, return_exceptions=True)
        for (src_key, src_label, _seed), res in zip(meta, results):
            if not isinstance(res, list):
                continue
            for kw in res:
                clean_kw = re.sub(r"\s+", " ", kw).strip()
                if len(clean_kw) < 3 or len(clean_kw) > 48:
                    continue
                # 剔除破解、盗版、网盘等无效流量词
                if any(bad in clean_kw.lower() for bad in ["破解版", "盗版", "色情", "赌博", "微信群", "百度网盘", "迅雷"]):
                    continue
                norm = clean_kw.lower().replace(" ", "")
                source_counts[src_key] += 1
                entry = merged.setdefault(
                    norm,
                    {"keyword": clean_kw, "sources": set(), "seed_hits": 0},
                )
                entry["sources"].add(src_label)
                entry["seed_hits"] += 1
                # 同一个词如果不同引擎返回长短略有差异，保留信息更完整的那一版
                if len(clean_kw) > len(entry["keyword"]) and len(clean_kw) <= 32:
                    entry["keyword"] = clean_kw

    brand_name = project.brand_name or ""
    domain_root = _clean_domain_root(project.domain or "")
    existing_lower = [q.strip().lower() for q in (existing_questions or []) if q]

    # 排序打分规则：(命中引擎数, 商业意向词加分, 种子命中次数)，多引擎重叠的热词排最前
    high_intent_words = ["推荐", "好用", "哪家", "哪个", "网站", "网页", "平台", "工具", "按次", "免费", "收费", "性价比", "工作流", "短剧", "对比", "怎么选"]

    def _score_item(it: Dict[str, Any]) -> Tuple[int, int, int]:
        kw = it["keyword"]
        intent_bonus = sum(1 for w in high_intent_words if w in kw)
        return (len(it["sources"]), intent_bonus, it["seed_hits"])

    ranked = sorted(merged.values(), key=_score_item, reverse=True)[:limit]

    items: List[Dict[str, Any]] = []
    for it in ranked:
        kw = it["keyword"]
        intent_type = _classify_intent(kw, brand_name, domain_root)
        q_text = _keyword_to_natural_question(kw, intent_type)
        already = any(kw.lower() in ex or q_text.lower() == ex for ex in existing_lower)
        items.append({
            "keyword": kw,
            "question": q_text,
            "intent_type": intent_type,
            "sources": sorted(it["sources"]),
            "multi_engine": len(it["sources"]) >= 2,
            "already_in_library": already,
        })

    # 可选：调用大模型把前 12 条热词进一步润色成地道口语化提问（不改变原搜索意图）
    if refine_with_ai and provider and (provider.api_key or "").strip() and items:
        top_slice = items[:12]
        kw_list_str = "\n".join(f"{i+1}. {x['keyword']}" for i, x in enumerate(top_slice))
        prompt_txt = (
            f"以下是刚刚从百度/Bing/360 真实下拉框抓取到的用户搜索词（行业：{project.industry}）。\n"
            "请把每一条搜索词改写成 1 句自然、口语化的「真实用户在 DeepSeek/豆包/千问里会直接问的问题」，"
            "要求保留原搜索词的核心诉求，不生硬套模板，不要夹带我方品牌名。\n"
            f"原始真实搜索词：\n{kw_list_str}\n\n"
            '仅输出严格 JSON 数组（长度与输入一一对应）：[{"index": 1, "question": "自然提问？", "intent_type": "recommendation|tutorial"}]'
        )
        res = await call_llm(
            provider=provider,
            prompt=prompt_txt,
            system_prompt="严格输出 JSON 数组，保留真实搜索意图，拒绝假大空。",
            enable_web_search=False,
            temperature=0.35,
            max_tokens=1800,
        )
        if not res.error and res.text:
            try:
                m = re.search(r"\[[\s\S]*\]", res.text)
                if m:
                    parsed = json.loads(m.group(0))
                    for row in parsed:
                        if not isinstance(row, dict):
                            continue
                        idx = int(row.get("index", 0)) - 1
                        q = str(row.get("question") or "").strip()
                        if 0 <= idx < len(top_slice) and len(q) >= 6:
                            top_slice[idx]["question"] = q
                            if row.get("intent_type") in ("recommendation", "tutorial", "brand"):
                                top_slice[idx]["intent_type"] = row["intent_type"]
                            top_slice[idx]["already_in_library"] = any(
                                q.lower() == ex for ex in existing_lower
                            )
            except Exception:
                pass

    return {
        "seeds_used": seeds,
        "sources_summary": source_counts,
        "total_mined": len(items),
        "items": items,
    }


async def run_web_presence_crosscheck(
    project: Project,
    knowledge_docs: List[KnowledgeDoc],
    web_provider: Optional[LLMProviderConfig],
) -> Dict[str, Any]:
    """全网真实信源盘点（联网交叉核验）：
    第 1 步：直连检测官网三大核心文件（首页 / llms.txt / sitemap.xml）是否返回 HTTP 200；
    第 2 步：调用支持实时联网搜索的大模型，检索全网真实提到本品牌/域名的网页；
    第 3 步：按域名把返回的网页分成三类——官网页面 / 第三方背书 / 同名开源项目干扰，并给出真实密度诊断结论。
    """
    domain_root = _clean_domain_root(project.domain or "")
    base_url = project.domain if (project.domain or "").startswith("http") else f"https://{domain_root}"
    base_url = base_url.rstrip("/")

    # 第 1 步：官网核心文件直连体检
    site_assets = {"homepage": False, "llms_txt": False, "sitemap_xml": False}
    async with httpx.AsyncClient(timeout=7.0, follow_redirects=True, headers=HEADERS) as client:
        for key, path in [
            ("homepage", "/"),
            ("llms_txt", "/llms.txt"),
            ("sitemap_xml", "/sitemap.xml"),
        ]:
            try:
                r = await client.get(f"{base_url}{path}")
                site_assets[key] = r.status_code == 200 and len(r.text.strip()) > 30
            except Exception:
                site_assets[key] = False

    # 第 2 步：调用联网搜索大模型反查全网提及页面（优先千问/豆包/混元等带内置联网搜索的模型）
    official_pages: List[Dict[str, Any]] = []
    third_party_sources: List[Dict[str, Any]] = []
    namesake_interference: List[Dict[str, Any]] = []
    ai_web_summary = ""
    provider_used = ""
    error_note = ""

    if web_provider and (web_provider.api_key or "").strip():
        provider_used = f"{web_provider.display_name}（{web_provider.model_name}）"
        q = (
            f"请联网搜索关键词「{project.brand_name}」和域名「{domain_root}」，"
            "仅列出你通过实时联网确实检索到的网页信息（官网、知乎、微信公众号、小红书、百家号、媒体评测或同名开源项目）。"
            "不要编造任何未搜到的链接或数据；如果联网只搜到同名开源项目而没搜到该中文网站，请如实说明。"
        )
        res = await call_llm(
            provider=web_provider,
            prompt=q,
            system_prompt="你是严谨的联网信息核查员，只陈述实时联网搜到的客观页面，严禁编造不存在的评测或链接。",
            enable_web_search=True,
            temperature=0.1,
            max_tokens=1200,
        )
        if res.error:
            error_note = res.error[:180]
        else:
            ai_web_summary = (res.text or "").strip()
            all_cites = list(res.citations or [])
            if not all_cites:
                all_cites = extract_urls_from_text(ai_web_summary, origin="model_text")

            seen_urls = set()
            for c in all_cites:
                u = (c.get("url") or "").strip()
                if not u or u in seen_urls:
                    continue
                seen_urls.add(u)
                c_dom = (c.get("domain") or "").lower()
                title = (c.get("title") or u).strip()
                item = {
                    "title": title,
                    "url": u,
                    "domain": c_dom,
                    "source_type": c.get("source_type") or "外部网页",
                    "origin": c.get("origin") or "model_text",
                }
                if domain_root and domain_root in c_dom:
                    official_pages.append(item)
                elif any(repo in c_dom for repo in ["github.com", "gitcode.com", "huggingface.co", "arxiv.org", "gitee.com"]) or any(
                    w in title for w in ["世界模型", "具身", "开源", "论文", "机器人"]
                ):
                    namesake_interference.append(item)
                else:
                    third_party_sources.append(item)
    else:
        error_note = "尚未配置可用的联网大模型 API Key，仅完成了官网基础文件直连核验。"

    # Compute honest density verdict
    tp_count = len(third_party_sources)
    interf_count = len(namesake_interference)
    if tp_count == 0 and interf_count > 0:
        verdict = (
            f"全网第三方真实信源极度稀缺（本次联网检出 0 篇第三方报道/评测），且存在 {interf_count} 个同名干扰源。"
            "这就是大模型回答时容易把你认错或直接跳过你的根本原因——建议优先在知乎、公众号、百家号铺设 10+ 篇带官网域名的实测内容。"
        )
    elif tp_count < 5:
        verdict = (
            f"官网基建{'已就绪' if all(site_assets.values()) else '仍需补齐'}，但全网第三方有效信源偏少（本次联网检出 {tp_count} 条，建议破零门槛 ≥ 10 篇）。"
            "继续通过外部信源矩阵持续外发知乎/公众号/小红书/百家号，可明显提升 AI 自然推荐概率。"
        )
    else:
        verdict = (
            f"已检出 {tp_count} 条外部第三方信源，具备较好的全网信任背书基础，建议持续监测高价值场景词的 AI 排位。"
        )

    return {
        "brand_name": project.brand_name,
        "domain": domain_root,
        "provider_used": provider_used,
        "error": error_note,
        "site_assets": site_assets,
        "official_pages": official_pages,
        "third_party_sources": third_party_sources,
        "namesake_interference": namesake_interference,
        "ai_web_summary": ai_web_summary[:1600],
        "third_party_count": tp_count,
        "interference_count": interf_count,
        "density_target": 10,
        "verdict": verdict,
    }

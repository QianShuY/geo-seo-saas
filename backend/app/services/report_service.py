import asyncio
import re
import secrets
from typing import Any, Dict, List, Optional, Tuple
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.models import (
    KnowledgeDoc,
    LeadDiagnosisReport,
    LLMProviderConfig,
    Project,
    Tenant,
)
from app.services.geo_engine import (
    _clean_domain_root,
    _extract_anchor_terms,
    analyze_probe_answer,
    build_brand_ground_truth,
    generate_default_prompts,
    is_branded_question,
    refine_with_llm_judge,
)
from app.services.llm_adapters import call_llm
from app.services.seo_auditor import run_site_seo_geo_audit


# Generic Chinese heading/label words that frequently appear in bold markdown bullets but are NOT brand names
_NON_BRAND_LABELS = {
    "推荐", "推荐理由", "避坑", "避坑指南", "避坑建议", "注意事项", "注意", "总结", "结论",
    "核心结论", "适用人群", "适用场景", "核心优势", "优势", "缺点", "不足", "计费方式",
    "收费模式", "按次计费", "包月订阅", "按量付费", "按需付费", "订阅制", "免费额度",
    "高性价比", "国内平台", "国产平台", "海外平台", "工具推荐", "平台推荐", "选型建议",
    "选型指南", "购买建议", "省钱建议", "实操建议", "对比", "核心对比", "价格对比",
    "个人创作者", "新手推荐", "专业团队", "电商卖家", "短剧制作", "视频生成", "图片生成",
    "文生图", "图生视频", "文生视频", "开源方案", "本地部署", "云端工具", "综合推荐",
    "第一名", "第二名", "第三名", "优点", "亮点", "特色", "定位", "价格", "参考价格",
    "官网", "链接", "缺点与风险", "核心结论与建议", "怎么选", "建议", "提示", "说明",
}


def extract_mentioned_brands_from_answers(
    answers: List[str],
    exclude_tokens: List[str],
    limit: int = 5,
) -> List[Tuple[str, int]]:
    """Deterministically extract real product/brand names frequently recommended across AI answers
    when the user did not manually specify competitors (never fabricate '头部品牌A')."""
    exclude_lower = {t.strip().lower() for t in exclude_tokens if t and t.strip()}
    # Count in how many distinct answers each normalized brand appears
    canonical_map: Dict[str, str] = {}
    counts: Dict[str, int] = {}

    bullet_bold_re = re.compile(
        r"(?:^|\n)\s*(?:[-*•]|\d+[\.\、\)])\s*\*\*([^*\n]{2,26}?)\*\*\s*(?:[（(][^）)\n]{1,20}[）)])?\s*[：:—\-]?",
    )
    inline_bold_colon_re = re.compile(
        r"\*\*([^*\n]{2,22}?)\*\*\s*[：:]",
    )

    for ans in answers:
        if not ans:
            continue
        found_in_ans = set()
        candidates = bullet_bold_re.findall(ans) + inline_bold_colon_re.findall(ans)
        for raw in candidates:
            # Strip trailing colons, numbering prefixes, parenthetical explanations, slashes
            name = re.sub(r"^\d+[\.\、\)\s]+", "", raw.strip())
            name = re.sub(r"[：:，,。！!？?\-—\s]+$", "", name)
            name = re.split(r"[（(／/]", name)[0].strip()
            if not (2 <= len(name) <= 18):
                continue
            # Filter generic headings, sentences, prices, or digits
            if name in _NON_BRAND_LABELS:
                continue
            if any(bad in name for bad in ["建议", "避坑", "总结", "结论", "优势", "缺点", "场景", "方案", "模式", "计费", "订阅", "步骤", "第", "如何", "怎么", "为什么", "什么", "适合", "特点", "对比", "预算", "选型"]):
                continue
            if re.search(r"^\d+$|元|块|分钟|小时|积分|月卡|年卡|%|次$", name):
                continue
            key = name.lower().replace(" ", "")
            # Normalize common suffixes like "可灵AI" vs "可灵"
            base_key = re.sub(r"(?:ai|官网|平台)$", "", key)
            norm_key = base_key if len(base_key) >= 2 else key
            if any(ex and (ex in key or key in ex) for ex in exclude_lower):
                continue
            if norm_key not in canonical_map or len(name) < len(canonical_map[norm_key]):
                canonical_map[norm_key] = name
            found_in_ans.add(norm_key)

        for k in found_in_ans:
            counts[k] = counts.get(k, 0) + 1

    ranked = sorted(counts.items(), key=lambda x: (-x[1], len(canonical_map[x[0]])))
    return [(canonical_map[k], cnt) for k, cnt in ranked[:limit]]


async def _find_matching_project(
    db: AsyncSession,
    tenant_id: int,
    prospect_brand: str,
    prospect_domain: str,
) -> Tuple[Optional[Project], List[KnowledgeDoc]]:
    """If the diagnosed prospect matches an existing project in the tenant workspace,
    reuse its real aliases, description, keywords, and knowledge docs for ground-truth verification."""
    domain_root = _clean_domain_root(prospect_domain)
    brand_lower = (prospect_brand or "").strip().lower()
    rows = (
        await db.execute(select(Project).where(Project.tenant_id == tenant_id))
    ).scalars().all()
    matched: Optional[Project] = None
    for p in rows:
        p_domain = _clean_domain_root(p.domain)
        if domain_root and p_domain and domain_root == p_domain:
            matched = p
            break
        if brand_lower and (p.brand_name or "").strip().lower() == brand_lower:
            matched = p
            break
    if not matched:
        return None, []
    kb_docs = (
        await db.execute(
            select(KnowledgeDoc).where(KnowledgeDoc.project_id == matched.id).limit(8)
        )
    ).scalars().all()
    return matched, list(kb_docs)


def _select_balanced_evidences(probe_results: List[Dict[str, Any]], max_items: int = 6) -> List[Dict[str, Any]]:
    """Pick diverse, representative sample evidences across distinct questions and providers,
    including both organic queries and at least 1 branded check (if present)."""
    selected: List[Dict[str, Any]] = []
    seen_q: Dict[str, int] = {}
    used_indices = set()

    # Pass 1: prioritized interesting cases (verified_match, entity_confusion, hallucinated, brand_unknown) across unique questions
    for idx, r in enumerate(probe_results):
        st = r.get("verification_status")
        q = r.get("question", "")
        if st in ("verified_match", "entity_confusion", "hallucinated", "brand_unknown") and seen_q.get(q, 0) < 2:
            selected.append(r)
            used_indices.add(idx)
            seen_q[q] = seen_q.get(q, 0) + 1
            if len(selected) >= max_items:
                return selected

    # Pass 2: cover at least 1 answer per distinct question (preferring different providers)
    seen_providers = set()
    for idx, r in enumerate(probe_results):
        if idx in used_indices:
            continue
        q = r.get("question", "")
        pk = r.get("provider_key", "")
        if seen_q.get(q, 0) == 0:
            selected.append(r)
            used_indices.add(idx)
            seen_q[q] = 1
            seen_providers.add(pk)
            if len(selected) >= max_items:
                return selected

    # Pass 3: fill remaining slots with diverse providers
    for idx, r in enumerate(probe_results):
        if idx in used_indices:
            continue
        q = r.get("question", "")
        if seen_q.get(q, 0) < 2:
            selected.append(r)
            used_indices.add(idx)
            seen_q[q] = seen_q.get(q, 0) + 1
            if len(selected) >= max_items:
                return selected

    return selected


def build_honest_diagnosis_summary(
    prospect_brand: str,
    prospect_domain: str,
    industry: str,
    clean_comps: List[str],
    probe_results: List[Dict[str, Any]],
    audit_data: Dict[str, Any],
    competitors_auto_discovered: bool = False,
) -> Dict[str, Any]:
    """Compute honest, non-inflated diagnosis KPIs, competitor board, executive verdict, and data-aware 30-day roadmap."""
    organic_results = [r for r in probe_results if not r.get("is_branded_query")]
    branded_results = [r for r in probe_results if r.get("is_branded_query")]

    total = len(probe_results) or 1
    organic_total = len(organic_results)
    organic_mentions = sum(1 for r in organic_results if r.get("verification_status") == "verified_match")
    organic_top1 = sum(
        1 for r in organic_results if r.get("verification_status") == "verified_match" and r.get("brand_rank") == 1
    )

    branded_total = len(branded_results)
    branded_verified = sum(1 for r in branded_results if r.get("verification_status") == "verified_match")
    confusion_count = sum(
        1 for r in probe_results if r.get("verification_status") in ("entity_confusion", "hallucinated")
    )
    unknown_count = sum(1 for r in probe_results if r.get("verification_status") == "brand_unknown")

    # Headline visibility rate = organic non-branded recommendation rate (NEVER inflated by branded echo!)
    if organic_total > 0:
        vis_rate = round((organic_mentions / organic_total) * 100, 1)
        top1_rate = round((organic_top1 / organic_total) * 100, 1)
    else:
        vis_rate = round((branded_verified / total) * 100, 1)
        top1_rate = 0.0

    brand_recognition_rate = round((branded_verified / branded_total) * 100, 1) if branded_total > 0 else None

    # Honest GEO score (0~100): 75% organic visibility/top1 + 25% verified brand recognition
    organic_component = vis_rate * 0.7 + top1_rate * 0.3
    branded_component = brand_recognition_rate if brand_recognition_rate is not None else vis_rate
    geo_score = min(100, int(round(organic_component * 0.78 + branded_component * 0.22)))
    seo_score = int(audit_data.get("seo_score") or 0)
    ai_site_score = int(audit_data.get("ai_readiness_score") or 0)
    overall_score = int(round(geo_score * 0.55 + ai_site_score * 0.25 + seo_score * 0.20))

    # Competitor leaderboard (ONLY over organic queries so comparisons are apples-to-apples!)
    eval_pool = organic_results if organic_results else probe_results
    pool_total = len(eval_pool) or 1

    competitor_board: List[Dict[str, Any]] = [
        {
            "name": prospect_brand,
            "is_self": True,
            "mentions": organic_mentions if organic_results else branded_verified,
            "rate": vis_rate,
        }
    ]

    if clean_comps:
        for c in clean_comps:
            c_lower = c.lower()
            c_cnt = sum(
                1
                for r in eval_pool
                if c in (r.get("competitors_mentioned") or [])
                or c_lower in (r.get("raw_answer") or "").lower()
            )
            competitor_board.append({
                "name": c,
                "is_self": False,
                "mentions": c_cnt,
                "rate": round((c_cnt / pool_total) * 100, 1),
            })
    else:
        # Auto-discover REAL rivals mentioned by AI models (zero placeholder names!)
        discovered = extract_mentioned_brands_from_answers(
            [r.get("raw_answer") or "" for r in eval_pool],
            exclude_tokens=[prospect_brand, _clean_domain_root(prospect_domain)],
            limit=5,
        )
        if discovered:
            competitors_auto_discovered = True
            for name, cnt in discovered:
                competitor_board.append({
                    "name": name,
                    "is_self": False,
                    "mentions": cnt,
                    "rate": round((cnt / pool_total) * 100, 1),
                    "auto_discovered": True,
                })

    competitor_board.sort(key=lambda x: (-x["rate"], 0 if x["is_self"] else 1))

    # Provider breakdown (explicitly splitting organic vs branded)
    prov_map: Dict[str, Dict[str, Any]] = {}
    for r in probe_results:
        item = prov_map.setdefault(
            r["provider_key"],
            {
                "provider_key": r["provider_key"],
                "provider_name": r["provider_name"],
                "total": 0,
                "organic_total": 0,
                "organic_mentions": 0,
                "branded_total": 0,
                "branded_verified": 0,
                "confusion_count": 0,
                "mentions": 0,
                "top1": 0,
            },
        )
        item["total"] += 1
        st = r.get("verification_status")
        if r.get("is_branded_query"):
            item["branded_total"] += 1
            if st == "verified_match":
                item["branded_verified"] += 1
        else:
            item["organic_total"] += 1
            if st == "verified_match":
                item["organic_mentions"] += 1
                item["mentions"] += 1
                if r.get("brand_rank") == 1:
                    item["top1"] += 1
        if st in ("entity_confusion", "hallucinated"):
            item["confusion_count"] += 1

    provider_breakdown = [
        {
            **v,
            "visibility_rate": round(
                v["organic_mentions"] / (v["organic_total"] or 1) * 100, 1
            )
            if v["organic_total"] > 0
            else round(v["branded_verified"] / (v["branded_total"] or 1) * 100, 1),
        }
        for v in prov_map.values()
    ]

    # Citations breakdown
    cite_types: Dict[str, int] = {}
    for r in probe_results:
        for c in r.get("citations") or []:
            st = c.get("source_type") or "其他来源"
            cite_types[st] = cite_types.get(st, 0) + 1
    top_citations = [{"name": k, "value": v} for k, v in sorted(cite_types.items(), key=lambda x: x[1], reverse=True)]

    # Honest, non-inflated executive verdict
    top_rival = next((x for x in competitor_board if not x["is_self"] and x["mentions"] > 0), None)
    if organic_mentions == 0:
        rival_clause = (
            f"同类头部产品「{top_rival['name']}」在自然提问中的提及率已达 {top_rival['rate']}%，而"
            if top_rival
            else ""
        )
        if confusion_count > 0:
            brand_clause = f"同时在直接询问品牌名时，出现 {confusion_count} 次 AI 同名混淆或幻觉误判（未指向真实官网）。"
        elif branded_total > 0 and branded_verified == 0:
            brand_clause = "同时在直接询问品牌名时，主流 AI 暂未收录可核实的官网资料。"
        else:
            brand_clause = "急需通过细分场景差异化内容与外部高权重信源建立 AI 认知。"
        executive_headline = (
            f"在 {organic_total or total} 次不含品牌名的自然选型实测中，{rival_clause}「{prospect_brand}」暂未被主流 AI 主动推荐（0%）；"
            f"{brand_clause}"
        )
    elif top_rival and top_rival["rate"] > vis_rate:
        gap = round(top_rival["rate"] - vis_rate, 1)
        executive_headline = (
            f"在 {organic_total} 次自然选型实测中，「{prospect_brand}」获得 {vis_rate}% 真实推荐率（命中 {organic_mentions} 次），"
            f"低于头部参照「{top_rival['name']}」（{top_rival['rate']}%）约 {gap} 个百分点，仍具较大 AI 份额增量空间。"
        )
    else:
        executive_headline = (
            f"「{prospect_brand}」在 {organic_total} 次自然选型实测中获得 {vis_rate}% 真实推荐率（首推率 {top1_rate}%），"
            f"已进入主流 AI 候选名单，持续强化官网专栏与第三方评测信源可进一步稳固首推优势。"
        )

    # Data-aware 30-day roadmap (respect actual SEO score & real rivals!)
    rival_label = top_rival["name"] if top_rival else "行业主流方案"
    site_healthy = seo_score >= 90 and ai_site_score >= 90
    if site_healthy:
        week1 = {
            "week": "第 1 周 · 品牌实体消歧与专栏承接",
            "goal": f"官网基建已达标（SEO {seo_score} / AI 友好 {ai_site_score}），重点消除 AI 认知盲区",
            "actions": [
                f"保持 {prospect_domain} 现有 llms.txt 与 JSON-LD 结构化规范，补充「核心定位 + 计费方式 + 典型场景」品牌标准摘要页",
                "在官网关于页与产品页显式强化品牌全称与主域名关联，降低大模型同名混淆与幻觉风险",
                "打通官网自动发布接口与百度/Bing 主动推送，确保新增专栏文章当日进入索引队列",
            ],
        }
    else:
        week1 = {
            "week": "第 1 周 · 官网 AI 基建急救",
            "goal": "让 DeepSeek / 豆包 / 百度爬虫顺畅读懂品牌实体",
            "actions": [
                f"在 {prospect_domain} 根目录部署系统生成的 llms.txt 品牌说明书",
                "首页与核心产品页植入 Organization + Product + FAQPage JSON-LD 结构化代码",
                "优先修复体检报告中标红的 TDK、标题层级或 AI 爬虫访问限制",
            ],
        }

    roadmap_30d = [
        week1,
        {
            "week": "第 2 周 · 细分痛点 GEO 内容破局",
            "goal": "避开大厂泛词红海，优先抢占细分场景与高性价比选型长尾词",
            "actions": [
                f"围绕细分用户痛点批量产出「{industry}细分场景实操指南」「与{rival_label}的适用人群差异对比」等客观内容",
                "每篇文章遵循「结论前置 + 真实参数对比表 + 常见问题 FAQ」结构，提升 AI 摘要摘录概率",
                "同步发布至官网专栏并实时推送搜索引擎收录，沉淀第一方权威信源",
            ],
        },
        {
            "week": "第 3 周 · 外部高权重信源矩阵占位",
            "goal": "补齐知乎、公众号、小红书与百家号等 AI 高频参考渠道",
            "actions": [
                "在知乎核心细分问题下发布 4~6 篇真实体验评测与场景方案，自然带出官网域名与差异化卖点",
                "通过微信公众号、小红书与百家号同步分发适配版教程与避坑笔记，扩大多平台品牌印记",
                "在外部信源台账中追踪每篇外发的收录与 AI 引用状态，聚焦高回流渠道加码",
            ],
        },
        {
            "week": "第 4 周 · 复测验收与长效巡检",
            "goal": "量化自然推荐率与品牌认知准确率变化，形成持续优化闭环",
            "actions": [
                "开启每周定时 GEO 雷达巡检，对比 30 天前后自然推荐率与同名混淆率变化",
                "针对仍未命中的核心场景词定向补写实操案例，持续巩固细分领域 AI 推荐份额",
            ],
        },
    ]

    return {
        "overall_score": overall_score,
        "seo_score": seo_score,
        "geo_score": geo_score,
        "visibility_rate": vis_rate,
        "top1_rate": top1_rate,
        "competitors_resolved": [x["name"] for x in competitor_board if not x["is_self"]],
        "report_data": {
            "executive_headline": executive_headline,
            "summary_plain": audit_data.get("summary_plain") or "",
            "ai_site_score": ai_site_score,
            "competitor_board": competitor_board,
            "competitors_auto_discovered": competitors_auto_discovered,
            "provider_breakdown": provider_breakdown,
            "top_citations": top_citations,
            "seo_checks": audit_data.get("checks") or [],
            "llms_txt_preview": audit_data.get("llms_txt") or "",
            "sample_evidences": _select_balanced_evidences(probe_results, max_items=6),
            "roadmap_30d": roadmap_30d,
            "is_demo": any(r.get("is_demo") for r in probe_results),
            "total_probes": total,
            "organic_probes": organic_total,
            "organic_mentions": organic_mentions,
            "branded_probes": branded_total,
            "branded_verified": branded_verified,
            "brand_recognition_rate": brand_recognition_rate,
            "confusion_count": confusion_count,
            "unknown_count": unknown_count,
            "mentions": organic_mentions,
        },
    }


async def create_lead_diagnosis_report(
    db: AsyncSession,
    tenant: Tenant,
    prospect_brand: str,
    prospect_domain: str,
    industry: str,
    competitors: List[str],
    region: str = "cn",
    custom_prompts: List[str] = None,
    force_demo: bool = False,
) -> LeadDiagnosisReport:
    """Ground-promotion 1-click sales report generator: combines real SEO+AI audit + strict fact-grounded multi-AI GEO probing."""
    matched_project, kb_docs = await _find_matching_project(
        db=db,
        tenant_id=tenant.id,
        prospect_brand=prospect_brand,
        prospect_domain=prospect_domain,
    )

    clean_comps = [c.strip() for c in (competitors or []) if c.strip()]
    if not clean_comps and matched_project and matched_project.competitors:
        clean_comps = [c.strip() for c in matched_project.competitors if (c or "").strip()]

    brand_aliases = list(matched_project.brand_aliases or []) if matched_project else []
    project_desc = (matched_project.description or "") if matched_project else ""
    project_keywords = list(matched_project.brand_keywords or []) if matched_project else [industry]
    anchor_terms = _extract_anchor_terms(matched_project, kb_docs) if matched_project else []
    brand_ground_truth = (
        build_brand_ground_truth(matched_project, kb_docs)
        if matched_project
        else f"品牌名称：{prospect_brand}\n官方域名：{_clean_domain_root(prospect_domain) or prospect_domain}\n所属行业：{industry}"
    )

    # Pick enabled providers for the target region
    prov_q = await db.execute(
        select(LLMProviderConfig).where(
            LLMProviderConfig.tenant_id == tenant.id,
            LLMProviderConfig.region == region,
            LLMProviderConfig.is_enabled == True,  # noqa: E712
        )
    )
    providers = list(prov_q.scalars().all())
    if not providers:
        prov_q_all = await db.execute(
            select(LLMProviderConfig).where(LLMProviderConfig.tenant_id == tenant.id).limit(4)
        )
        providers = list(prov_q_all.scalars().all())

    selected_providers = providers[:4]
    judge_provider = next(
        (p for p in providers if (p.api_key or "").strip() and p.provider_key in ("deepseek", "qwen", "doubao")),
        next((p for p in providers if (p.api_key or "").strip()), None),
    )

    if custom_prompts and len(custom_prompts) > 0:
        prompts = [{"question": q.strip(), "intent_type": "custom"} for q in custom_prompts if q.strip()][:6]
    else:
        prompts = generate_default_prompts(
            brand_name=prospect_brand,
            industry=industry,
            competitors=clean_comps,
            keywords=project_keywords or [industry],
            region=region,
            count=5,
            description=project_desc,
            domain=prospect_domain,
        )

    # Run SEO audit and GEO probing concurrently
    audit_task = run_site_seo_geo_audit(
        target_url=prospect_domain,
        brand_name=prospect_brand,
        industry=industry,
    )

    provider_sems: Dict[str, asyncio.Semaphore] = {
        p.provider_key: asyncio.Semaphore(1 if p.provider_key == "zhipu" else 2)
        for p in selected_providers
    }
    demo_ctx = {
        "brand_name": prospect_brand,
        "domain": prospect_domain,
        "industry": industry,
        "competitors": clean_comps,
        "is_prospect_diagnosis": True,
    }

    async def _probe(q_obj, prov):
        sem = provider_sems.get(prov.provider_key) or asyncio.Semaphore(2)
        q_text = q_obj["question"]
        branded_q = is_branded_question(q_text, prospect_brand, prospect_domain, brand_aliases)
        async with sem:
            if prov.provider_key == "zhipu" and not force_demo:
                await asyncio.sleep(1.5)
            res = await call_llm(
                provider=prov,
                prompt=q_text,
                enable_web_search=True,
                force_demo=force_demo,
                demo_context=demo_ctx,
            )
            if res.error:
                return {
                    "question": q_text,
                    "intent_type": q_obj["intent_type"],
                    "provider_key": prov.provider_key,
                    "provider_name": prov.display_name,
                    "is_demo": res.is_demo,
                    "is_branded_query": branded_q,
                    "verification_status": "error",
                    "raw_answer": f"[调用异常: {res.error}]",
                    "brand_mentioned": False,
                    "brand_rank": None,
                    "sentiment": "neutral",
                    "judge_reason": f"接口调用异常：{res.error[:120]}",
                    "used_llm_judge": False,
                    "competitors_mentioned": [],
                    "citations": [],
                }
            analysis = analyze_probe_answer(
                answer=res.text,
                brand_name=prospect_brand,
                domain=prospect_domain,
                competitors=clean_comps,
                citations=res.citations,
                brand_aliases=brand_aliases,
                question=q_text,
                anchor_terms=anchor_terms,
            )
            # Run fact-grounded LLM judge on branded queries or potential hits to eliminate false positives
            if not res.is_demo and judge_provider and (
                branded_q or analysis.get("brand_mentioned") or analysis.get("verification_status") != "not_mentioned"
            ):
                analysis = await refine_with_llm_judge(
                    judge_provider=judge_provider,
                    question=q_text,
                    answer=res.text,
                    brand_name=prospect_brand,
                    brand_aliases=brand_aliases,
                    competitors=clean_comps,
                    base_analysis=analysis,
                    domain=prospect_domain,
                    brand_ground_truth=brand_ground_truth,
                )
            return {
                "question": q_text,
                "intent_type": q_obj["intent_type"],
                "provider_key": prov.provider_key,
                "provider_name": prov.display_name,
                "is_demo": res.is_demo,
                "raw_answer": res.text,
                **analysis,
            }

    probe_tasks = [_probe(p, prov) for p in prompts for prov in selected_providers]
    audit_data, probe_results = await asyncio.gather(audit_task, asyncio.gather(*probe_tasks))

    summary = build_honest_diagnosis_summary(
        prospect_brand=prospect_brand,
        prospect_domain=prospect_domain,
        industry=industry,
        clean_comps=clean_comps,
        probe_results=probe_results,
        audit_data=audit_data,
    )

    token = secrets.token_urlsafe(12)
    report = LeadDiagnosisReport(
        tenant_id=tenant.id,
        share_token=token,
        prospect_brand=prospect_brand,
        prospect_domain=prospect_domain,
        industry=industry,
        competitors=summary["competitors_resolved"],
        region=region,
        overall_score=summary["overall_score"],
        seo_score=summary["seo_score"],
        geo_score=summary["geo_score"],
        visibility_rate=summary["visibility_rate"],
        top1_rate=summary["top1_rate"],
        status="completed",
        report_data=summary["report_data"],
    )
    db.add(report)
    tenant.used_reports_month = (tenant.used_reports_month or 0) + 1
    await db.commit()
    await db.refresh(report)
    return report

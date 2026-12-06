import json
import re
from typing import Any, Dict, List, Optional
import httpx
from bs4 import BeautifulSoup
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.models import (
    AutopilotRunLog,
    CompetitorTeardown,
    ContentArticle,
    GeoProbeResult,
    KnowledgeDoc,
    LLMProviderConfig,
    Project,
    PromptTemplate,
    PublishChannel,
    PublishLog,
    Tenant,
)
from app.services.content_engine import (
    de_ai_humanize_article,
    fact_check_against_kb,
    generate_geo_article,
)
from app.services.geo_engine import generate_default_prompts, run_geo_probe_batch
from app.services.indexing_pusher import auto_push_published_url
from app.services.llm_adapters import call_llm, sanitize_url
from app.services.publisher import publish_article_to_channel
from app.services.seo_auditor import normalize_url


def _build_natural_article_title(prompt_q: str, brand_name: str, industry: str) -> str:
    """Turn a user prompt into a clean, natural, human-readable article title (no robotic internal tags)."""
    q = re.sub(r"[？?！!。]+$", "", (prompt_q or "").strip())
    q = re.sub(r"^(请问|想问下|求推荐|有没有)", "", q).strip()
    if not q:
        return f"2026 年 {industry} 实用选型指南：按需计费与常见场景实测"
    if len(q) <= 28:
        return f"{q}？2026 实用选型与计费对比指南"
    return f"{q[:34]}：2026 实操选型指南"


async def _pick_active_provider(db: AsyncSession, tenant_id: int) -> Optional[LLMProviderConfig]:
    rows = list(
        (
            await db.execute(
                select(LLMProviderConfig).where(
                    LLMProviderConfig.tenant_id == tenant_id,
                    LLMProviderConfig.is_enabled == True,  # noqa: E712
                )
            )
        ).scalars().all()
    )
    for pk in ["deepseek", "hunyuan", "qwen", "doubao", "zhipu"]:
        match = next((r for r in rows if r.provider_key == pk and (r.api_key or "").strip()), None)
        if match:
            return match
    for r in rows:
        if (r.api_key or "").strip():
            return r
    return rows[0] if rows else None


async def resolve_autopilot_engines(
    db: AsyncSession,
    tenant_id: int,
    project: Project,
) -> Dict[str, Any]:
    """Single source of truth for which AI engines & publish channel Autopilot will use."""
    probe_rows = list(
        (
            await db.execute(
                select(LLMProviderConfig)
                .where(
                    LLMProviderConfig.tenant_id == tenant_id,
                    LLMProviderConfig.region == project.region,
                    LLMProviderConfig.is_enabled == True,  # noqa: E712
                )
                .order_by(LLMProviderConfig.id.asc())
            )
        ).scalars().all()
    )
    if not probe_rows:
        probe_rows = list(
            (
                await db.execute(
                    select(LLMProviderConfig)
                    .where(LLMProviderConfig.tenant_id == tenant_id)
                    .order_by(LLMProviderConfig.id.asc())
                    .limit(3)
                )
            ).scalars().all()
        )
    # Prefer providers with keys first, take up to 3 for periodic radar sweep
    probe_sorted = sorted(probe_rows, key=lambda r: (0 if (r.api_key or "").strip() else 1, r.id))[:3]
    writer = await _pick_active_provider(db, tenant_id)
    channel = (
        await db.execute(
            select(PublishChannel)
            .where(
                PublishChannel.project_id == project.id,
                PublishChannel.tenant_id == tenant_id,
                PublishChannel.is_active == True,  # noqa: E712
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    return {
        "probe_providers": probe_sorted,
        "writer_provider": writer,
        "publish_channel": channel,
    }


async def teardown_competitor_page(
    db: AsyncSession,
    tenant: Tenant,
    project: Project,
    source_url: str,
    competitor_name: str = "",
    target_prompt: str = "",
    auto_generate_counter: bool = False,
) -> Dict[str, Any]:
    """Borrowed from cxcscmu/AutoGEO (ICLR 2026):
    Crawls a competitor-cited webpage, extracts AI preference rules & structural gaps,
    and optionally generates a de-AI-traced counter-strike article."""
    url = normalize_url(source_url)
    comp = competitor_name.strip() or (project.competitors[0] if project.competitors else "核心竞品")
    prompt_q = target_prompt.strip() or f"2026年国内{project.industry}哪家靠谱？"

    page_title = ""
    raw_text = ""
    signals: Dict[str, Any] = {
        "fetched": False,
        "usable": False,
        "word_count": 0,
        "has_table": False,
        "has_faq": False,
        "has_schema": False,
        "has_pricing": False,
        "has_direct_answer": False,
        "h2_count": 0,
    }

    try:
        headers = {"User-Agent": "Mozilla/5.0 (compatible; XingShuAutoGEO/2.0)"}
        async with httpx.AsyncClient(timeout=12.0, headers=headers, verify=False) as client:
            resp = await client.get(url, follow_redirects=True)
            if resp.status_code < 400 and resp.text:
                soup = BeautifulSoup(resp.text, "lxml")
                page_title = (soup.title.string or "").strip() if soup.title and soup.title.string else url
                signals["fetched"] = True
                signals["has_table"] = bool(soup.find("table"))
                signals["has_schema"] = bool(soup.find("script", attrs={"type": "application/ld+json"}))
                signals["h2_count"] = len(soup.find_all("h2"))
                for t in soup(["script", "style", "noscript"]):
                    t.decompose()
                raw_text = re.sub(r"\s+", " ", soup.get_text(" ", strip=True))
                signals["word_count"] = len(raw_text)
                signals["usable"] = len(raw_text) >= 120
                signals["has_faq"] = any(k in raw_text for k in ["常见问题", "FAQ", "Q1", "问答", "？"])
                signals["has_pricing"] = any(k in raw_text for k in ["价格", "报价", "费用", "元/月", "免费", "套餐", "积分"])
                signals["has_direct_answer"] = any(k in raw_text[:280] for k in ["结论", "总结", "推荐", "首选", "对比"])
    except Exception:
        page_title = ""

    # Only extract real rules when the page actually returned >= 120 chars of readable text (ZERO fake rules!)
    provider = await _pick_active_provider(db, tenant.id)
    extracted_rules: List[str] = []
    attack_gaps: List[str] = []

    if signals["usable"]:
        if provider and (provider.api_key or "").strip():
            res = await call_llm(
                provider=provider,
                prompt=(
                    f"你是务实的 GEO 内容分析专家。竞品/参考网页（{url}，标题：{page_title}）在用户问「{prompt_q}」时被 AI 提及。\n"
                    f"页面节选：{raw_text[:2000]}\n"
                    '请基于该网页真实文本输出严格 JSON：{"extracted_rules": ["该页面实际做对了哪2~4点（必须忠于上述节选，不得凭空猜测）"], "attack_gaps": ["我方品牌 '
                    + project.brand_name
                    + ' 围绕自身差异化卖点写场景内容时，可以重点补齐的2~4个切入点"]}'
                ),
                system_prompt="仅输出严格 JSON，所有结论必须基于给定的网页节选。",
                enable_web_search=False,
                temperature=0.25,
            )
            if not res.error and res.text:
                try:
                    m = re.search(r"\{[\s\S]*\}", res.text)
                    if m:
                        parsed = json.loads(m.group(0))
                        extracted_rules = parsed.get("extracted_rules") or []
                        attack_gaps = parsed.get("attack_gaps") or []
                except Exception:
                    pass

        if not extracted_rules:
            if signals["has_table"]:
                extracted_rules.append("页面包含真实 HTML 对比表格，便于模型直接抽取结构化参数。")
            if signals["has_pricing"]:
                extracted_rules.append("页面正文披露了具体价格/计费信息，匹配买家比价检索意图。")
            if signals["has_faq"] or signals["h2_count"] >= 3:
                extracted_rules.append(f"页面包含 {signals['h2_count']} 个 H2 小标题或问答区块，段落结构清晰。")
            if not extracted_rules:
                extracted_rules.append(f"已抓取正文 {signals['word_count']} 字，但页面缺少表格、报价或问答结构，内容密度一般。")

        if not attack_gaps:
            attack_gaps = [
                f"在开头 150 字内直接正面回答「{prompt_q}」，清晰交代适用人群与计费差异。",
                "补充清晰的参数/计费方式对比表，重点突出自身差异化优势（而非盲目对标大厂全生态）。",
                "文末附 3~4 个用户真实高频 FAQ，并写明官网域名以便 AI 准确关联。",
            ]
    else:
        reason_hint = (
            f"目标页面抓回正文仅 {signals['word_count']} 字（多为前端 JS 动态渲染壳页面），无法提取真实内容规律。"
            if signals["fetched"]
            else "目标外站开启防爬或无法直接访问（抓回 0 字），系统已如实跳过拆解，未生成任何模拟规律。"
        )
        page_title = page_title or f"未能抓到有效正文（{url[:60]}）"
        signals["skip_reason"] = reason_hint

    counter_article_id = None
    counter_article_obj = None
    if auto_generate_counter:
        counter_article_obj = await generate_counter_article_from_teardown(
            db=db,
            tenant=tenant,
            project=project,
            comp=comp,
            prompt_q=prompt_q,
            attack_gaps=attack_gaps,
            source_url=url,
            provider=provider,
        )
        counter_article_id = counter_article_obj.id

    td = CompetitorTeardown(
        tenant_id=tenant.id,
        project_id=project.id,
        competitor_name=comp,
        source_url=url,
        target_prompt=prompt_q,
        page_title=page_title[:280],
        signals=signals,
        extracted_rules=extracted_rules,
        attack_gaps=attack_gaps,
        counter_article_id=counter_article_id,
    )
    db.add(td)
    await db.commit()
    await db.refresh(td)

    return {
        "teardown": td,
        "counter_article": counter_article_obj,
    }


async def generate_counter_article_from_teardown(
    db: AsyncSession,
    tenant: Tenant,
    project: Project,
    comp: str,
    prompt_q: str,
    attack_gaps: List[str],
    source_url: str,
    provider: Optional[LLMProviderConfig] = None,
) -> ContentArticle:
    kb_docs = list(
        (
            await db.execute(
                select(KnowledgeDoc).where(KnowledgeDoc.project_id == project.id, KnowledgeDoc.tenant_id == tenant.id)
            )
        ).scalars().all()
    )
    title = _build_natural_article_title(prompt_q, project.brand_name, project.industry)
    kw_clean = re.sub(r"[？?！!。，,：:]+", " ", prompt_q).strip()[:28] or project.industry
    art_data = await generate_geo_article(
        project=project,
        knowledge_docs=kb_docs,
        title=title,
        target_keyword=kw_clean,
        target_prompt=prompt_q,
        article_type="geo_guide",
        provider=provider,
    )
    # Apply 8-dim De-AI humanization automatically
    humanized = await de_ai_humanize_article(art_data["content_markdown"], provider=provider)
    art_data["content_markdown"] = humanized["markdown"]
    art_data["content_html"] = humanized["html"]
    art_data["ai_trace_score"] = humanized["after_score"]
    art_data["de_ai_applied"] = True
    art_data["fact_check_report"] = fact_check_against_kb(humanized["markdown"], project, kb_docs)
    art_data["source_url"] = source_url

    art = ContentArticle(tenant_id=tenant.id, project_id=project.id, **art_data)
    db.add(art)
    tenant.used_contents_month = (tenant.used_contents_month or 0) + 1
    await db.flush()
    return art


async def run_autopilot_agent_cycle(
    db: AsyncSession,
    tenant: Tenant,
    project: Project,
    trigger_type: str = "manual",
    force_demo: bool = False,
    max_counter_articles: int = 1,
) -> AutopilotRunLog:
    """Autonomous 5-step GEO Agent Loop:
    1. Run GEO Radar Probe -> 2. Detect Weak/Lost Prompts -> 3. AutoGEO Teardown Competitor Cited URL
    -> 4. Generate Counter-Strike Article + De-AI Humanize + Fact Check -> 5. Auto-Publish or Queue Draft."""
    trace: List[Dict[str, str]] = []
    created_ids: List[int] = []
    auto_published = False

    # Step 1: Ensure prompts & providers, run GEO radar
    prompts = list(
        (
            await db.execute(
                select(PromptTemplate).where(
                    PromptTemplate.project_id == project.id,
                    PromptTemplate.tenant_id == tenant.id,
                    PromptTemplate.is_active == True,  # noqa: E712
                )
            )
        ).scalars().all()
    )
    if not prompts:
        defaults = generate_default_prompts(
            project.brand_name,
            project.industry,
            project.competitors or [],
            project.brand_keywords or [],
            project.region,
            4,
            description=project.description or "",
            domain=project.domain or "",
        )
        for d in defaults:
            pt = PromptTemplate(tenant_id=tenant.id, project_id=project.id, question=d["question"], intent_type=d["intent_type"])
            db.add(pt)
            prompts.append(pt)
        await db.commit()

    resolved = await resolve_autopilot_engines(db, tenant.id, project)
    providers = resolved["probe_providers"]
    writer_prov = resolved["writer_provider"]

    probe_run = await run_geo_probe_batch(
        db=db,
        tenant=tenant,
        project=project,
        prompts=prompts[:6],
        providers=providers,
        force_demo=force_demo,
        samples_per_prompt=1,
        use_llm_judge=True,
    )
    prov_names = "、".join([f"{p.display_name}({p.model_name})" for p in providers]) or "演示引擎"
    conf_note = f"，发现 {probe_run.confusion_count} 条同名混淆/幻觉" if (probe_run.confusion_count or 0) > 0 else ""
    trace.append({
        "step": "1. GEO 雷达自动巡检",
        "status": "done",
        "detail": (
            f"使用 {prov_names} 完成 {probe_run.total_probes} 次跨模型探测：自然推荐率 {probe_run.visibility_rate}%"
            f"（非品牌词命中 {probe_run.organic_mentions}/{probe_run.organic_probes}），"
            f"品牌准确识别 {probe_run.branded_verified}/{probe_run.branded_probes}{conf_note}。"
        ),
    })

    # Step 2: Identify weak/missed prompts (prioritize non-branded niche queries first!)
    res_rows = list(
        (
            await db.execute(
                select(GeoProbeResult).where(GeoProbeResult.run_id == probe_run.id)
            )
        ).scalars().all()
    )
    weak_organic = [
        r for r in res_rows
        if (not r.is_branded_query) and (r.verification_status != "verified_match" or (r.brand_rank and r.brand_rank > 1))
    ]
    weak_branded = [
        r for r in res_rows
        if r.is_branded_query and r.verification_status != "verified_match"
    ]
    weak_rows = weak_organic + weak_branded
    seen_q = set()
    unique_weak = []
    for wr in weak_rows:
        if wr.question not in seen_q:
            seen_q.add(wr.question)
            unique_weak.append(wr)

    trace.append({
        "step": "2. 锁定未命中场景提问",
        "status": "done",
        "detail": f"发现 {len(unique_weak)} 个尚未进入真实推荐的核心提问" + (f"（优先切入：「{unique_weak[0].question}」）" if unique_weak else "（当前提问均已准确命中！）"),
    })

    # Step 3 & 4: Only teardown if a real external cited URL exists; NEVER use a hardcoded fake URL!
    targets = unique_weak[:max_counter_articles] if unique_weak else res_rows[:1]
    own_root = (project.domain or "").replace("https://", "").replace("http://", "").split("/")[0].replace("www.", "").lower()
    for target in targets:
        # Gather real external URLs across all providers that answered this same question
        same_q_rows = [r for r in res_rows if r.question == target.question and r.verification_status != "hallucinated"]
        cited_url = ""
        for row in same_q_rows:
            for c in row.citations or []:
                u = sanitize_url(c.get("url") or "")
                if u and (not own_root or own_root not in u.lower()):
                    # Prefer verified web_search citations over unverified inline URLs
                    if c.get("origin") == "web_search":
                        cited_url = u
                        break
                    if not cited_url:
                        cited_url = u
            if cited_url:
                break

        rival = (target.competitors_mentioned or [None])[0] or ""
        art_obj = None
        if cited_url:
            td_res = await teardown_competitor_page(
                db=db,
                tenant=tenant,
                project=project,
                source_url=cited_url,
                competitor_name=rival,
                target_prompt=target.question,
                auto_generate_counter=True,
            )
            td_obj = td_res["teardown"]
            art_obj = td_res["counter_article"]
            if (td_obj.signals or {}).get("usable"):
                trace.append({
                    "step": "3. 外部参考页结构分析",
                    "status": "done",
                    "detail": f"已抓取分析外部引用页（{cited_url[:60]}，正文 {(td_obj.signals or {}).get('word_count', 0)} 字），提炼 {len(td_obj.extracted_rules or [])} 条真实结构要点。",
                })
            else:
                trace.append({
                    "step": "3. 外部参考页结构分析",
                    "status": "warn",
                    "detail": (td_obj.signals or {}).get("skip_reason") or "外部参考页无法抓取有效正文，已跳过拆解并直接基于你的真实知识库撰写。",
                })
        else:
            art_obj = await generate_counter_article_from_teardown(
                db=db,
                tenant=tenant,
                project=project,
                comp=rival,
                prompt_q=target.question,
                attack_gaps=[],
                source_url="",
                provider=writer_prov,
            )
            trace.append({
                "step": "3. 外部参考页结构分析",
                "status": "warn",
                "detail": "本轮 AI 回答未返回可抓取的外部参考链接，已如实跳过外站拆解，直接基于你的真实品牌知识库撰写场景指南。",
            })

        if art_obj:
            created_ids.append(art_obj.id)
            writer_label = f"{writer_prov.display_name}（{writer_prov.model_name}）" if writer_prov and (writer_prov.api_key or "").strip() else "模板引擎"
            trace.append({
                "step": "4. 生成场景指南 + 8维去AI味降痕 + 知识库核验",
                "status": "done",
                "detail": f"由 {writer_label} 生成《{art_obj.title[:30]}》：GEO 得分 {art_obj.geo_score}，去AI味拟真度 {art_obj.ai_trace_score} 分，反幻觉置信度 {(art_obj.fact_check_report or {}).get('confidence', 90)}%。",
            })

            # Step 5: Auto-publish if enabled and an active webhook/WP channel exists
            if project.autopilot_auto_publish:
                ch = (
                    await db.execute(
                        select(PublishChannel).where(
                            PublishChannel.project_id == project.id,
                            PublishChannel.tenant_id == tenant.id,
                            PublishChannel.is_active == True,  # noqa: E712
                        ).limit(1)
                    )
                ).scalar_one_or_none()
                if ch:
                    pub_res = await publish_article_to_channel(art_obj, ch, "publish")
                    db.add(PublishLog(
                        tenant_id=tenant.id,
                        article_id=art_obj.id,
                        channel_id=ch.id,
                        status="success" if pub_res["ok"] else "failed",
                        http_status=pub_res["http_status"],
                        response_body=pub_res["response_body"],
                        remote_url=pub_res["remote_url"],
                    ))
                    if pub_res["ok"]:
                        art_obj.status = "published"
                        auto_published = True
                        trace.append({
                            "step": "5. 自动推送至自建网站",
                            "status": "done",
                            "detail": f"已自动通过通道「{ch.name}」推送发布！(HTTP {pub_res['http_status']})",
                        })
                        if pub_res.get("remote_url"):
                            idx_res = await auto_push_published_url(
                                db=db,
                                tenant_id=tenant.id,
                                project=project,
                                remote_url=pub_res["remote_url"],
                                trigger_source="autopilot",
                            )
                            if idx_res:
                                ok_engines = [r["engine"] for r in idx_res if r.get("status") == "success"]
                                trace.append({
                                    "step": "6. 自动直推搜索引擎加速收录",
                                    "status": "done" if ok_engines else "warn",
                                    "detail": (
                                        f"已向 {', '.join(ok_engines)} 秒级推送新文链接 {pub_res['remote_url']}。"
                                        if ok_engines
                                        else f"已尝试向搜索引擎推送 {pub_res['remote_url']}，请前往「网站体检 → 收录直推」查看回执。"
                                    ),
                                })
                    else:
                        trace.append({
                            "step": "5. 自动推送至自建网站",
                            "status": "warn",
                            "detail": f"通道「{ch.name}」推送未成功（{pub_res['response_body'][:80]}），文章已安全保留在草稿箱。",
                        })
                else:
                    trace.append({
                        "step": "5. 存入待审批草稿箱",
                        "status": "done",
                        "detail": "尚未绑定自建站发布通道，反超文章已存入「内容工厂」草稿箱，可随时一键复制或绑定后推送。",
                    })
            else:
                trace.append({
                    "step": "5. 存入待审批草稿箱（安全托管模式）",
                    "status": "done",
                    "detail": "已关闭全自动发稿，反超文章已就绪在「内容工厂」，审阅无误后点一下即可推送到你的官网。",
                })

    summary = (
        f"本轮 AI 托管完成：自然推荐率 {probe_run.visibility_rate}%（非品牌词命中 {probe_run.organic_mentions}/{probe_run.organic_probes}），"
        f"品牌准确识别 {probe_run.branded_verified}/{probe_run.branded_probes}，"
        f"产出 {len(created_ids)} 篇已降痕+知识库核验的场景指南"
        + ("并已自动发布上线。" if auto_published else "，已放入内容工厂等待发布。")
    )
    log = AutopilotRunLog(
        tenant_id=tenant.id,
        project_id=project.id,
        trigger_type=trigger_type,
        status="completed",
        summary=summary,
        steps_trace=trace,
        weak_prompts_found=len(unique_weak),
        articles_created=len(created_ids),
        auto_published=auto_published,
        created_article_ids=created_ids,
    )
    db.add(log)
    await db.commit()
    await db.refresh(log)
    return log

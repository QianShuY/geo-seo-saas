import asyncio
from datetime import datetime, timezone
from typing import Any, Dict, Optional, Set
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.database import AsyncSessionLocal
from app.models.models import (
    BackgroundJob,
    CitationSource,
    CompetitorTeardown,
    ContentArticle,
    KnowledgeDoc,
    LLMProviderConfig,
    Project,
    PromptTemplate,
    SeoAuditReport,
    Tenant,
)
from app.services.autogeo_agent import (
    generate_counter_article_from_teardown,
    run_autopilot_agent_cycle,
    teardown_competitor_page,
)
from app.services.content_engine import (
    adapt_content_for_platform,
    de_ai_humanize_article,
    fact_check_against_kb,
    generate_geo_article,
    rewrite_for_geo,
)
from app.services.geo_engine import run_geo_probe_batch
from app.services.report_service import create_lead_diagnosis_report
from app.services.seo_auditor import run_site_seo_geo_audit

# Keep strong references to running asyncio tasks so Python GC never cancels them prematurely
_ACTIVE_TASKS: Set[asyncio.Task] = set()


def serialize_job(j: BackgroundJob) -> Dict[str, Any]:
    return {
        "id": j.id,
        "project_id": j.project_id,
        "job_type": j.job_type,
        "title": j.title,
        "target_href": j.target_href,
        "status": j.status,
        "progress_text": j.progress_text,
        "result_id": j.result_id,
        "result_summary": j.result_summary,
        "error_message": j.error_message,
        "created_at": j.created_at.isoformat() if j.created_at else None,
        "updated_at": j.updated_at.isoformat() if j.updated_at else None,
        "finished_at": j.finished_at.isoformat() if j.finished_at else None,
    }


async def mark_stale_running_jobs():
    """Called once on server startup: any job still marked running from a previous process was interrupted."""
    async with AsyncSessionLocal() as db:
        rows = (
            await db.execute(select(BackgroundJob).where(BackgroundJob.status == "running"))
        ).scalars().all()
        if rows:
            now = datetime.now(timezone.utc)
            for j in rows:
                j.status = "failed"
                j.error_message = "后台服务重启，该任务已中止，可重新点击发起。"
                j.progress_text = "服务重启中断"
                j.finished_at = now
            await db.commit()


async def _update_job(
    job_id: int,
    *,
    status: Optional[str] = None,
    progress_text: Optional[str] = None,
    result_id: Optional[int] = None,
    result_summary: Optional[str] = None,
    error_message: Optional[str] = None,
    finished: bool = False,
):
    async with AsyncSessionLocal() as db:
        job = (await db.execute(select(BackgroundJob).where(BackgroundJob.id == job_id))).scalar_one_or_none()
        if not job:
            return
        if status is not None:
            job.status = status
        if progress_text is not None:
            job.progress_text = progress_text[:390]
        if result_id is not None:
            job.result_id = result_id
        if result_summary is not None:
            job.result_summary = result_summary[:490]
        if error_message is not None:
            job.error_message = error_message[:490]
        job.updated_at = datetime.now(timezone.utc)
        if finished:
            job.finished_at = datetime.now(timezone.utc)
        await db.commit()


async def _pick_writer_provider(db: AsyncSession, tenant_id: int, preferred_key: Optional[str] = None):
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
    if preferred_key:
        exact = next((r for r in rows if r.provider_key == preferred_key and (r.api_key or "").strip()), None)
        if exact:
            return exact
    for pk in ["deepseek", "hunyuan", "qwen", "doubao", "zhipu"]:
        match = next((r for r in rows if r.provider_key == pk and (r.api_key or "").strip()), None)
        if match:
            return match
    return next((r for r in rows if (r.api_key or "").strip()), rows[0] if rows else None)


async def _run_job_worker(
    job_id: int,
    tenant_id: int,
    project_id: Optional[int],
    job_type: str,
    payload: Dict[str, Any],
):
    """Detached background coroutine running in its own AsyncSessionLocal — never cancelled on page navigation."""
    try:
        async with AsyncSessionLocal() as db:
            tenant = (await db.execute(select(Tenant).where(Tenant.id == tenant_id))).scalar_one_or_none()
            if not tenant:
                raise RuntimeError("租户不存在")

            proj = None
            if project_id is not None:
                proj = (
                    await db.execute(
                        select(Project).where(Project.id == project_id, Project.tenant_id == tenant_id)
                    )
                ).scalar_one_or_none()
                if not proj:
                    raise RuntimeError("目标站点项目不存在")

            # 1. AI Autopilot Full Cycle
            if job_type == "autopilot_run":
                await _update_job(job_id, progress_text="正在巡检 AI 引擎、拆解竞品并生成反超文章（可放心切页）...")
                log = await run_autopilot_agent_cycle(
                    db=db,
                    tenant=tenant,
                    project=proj,
                    trigger_type="manual",
                    force_demo=bool(payload.get("force_demo", False)),
                    max_counter_articles=int(payload.get("max_counter_articles", 1)),
                )
                await _update_job(
                    job_id,
                    status="completed",
                    progress_text="本轮托管闭环已完成",
                    result_id=log.id,
                    result_summary=log.summary,
                    finished=True,
                )
                return

            # 2. Competitor Teardown
            if job_type == "autopilot_teardown":
                await _update_job(job_id, progress_text="正在抓取竞品页面、提炼 AutoGEO 偏好规则...")
                res = await teardown_competitor_page(
                    db=db,
                    tenant=tenant,
                    project=proj,
                    source_url=str(payload.get("source_url") or ""),
                    competitor_name=str(payload.get("competitor_name") or ""),
                    target_prompt=str(payload.get("target_prompt") or ""),
                    auto_generate_counter=bool(payload.get("auto_generate_counter", False)),
                )
                td = res["teardown"]
                art = res.get("counter_article")
                summary = (
                    f"竞品网页拆解完成，并已自动生成去 AI 味反超文章《{art.title[:28]}》！"
                    if art
                    else f"竞品网页拆解完成，提炼出 {len(td.extracted_rules or [])} 条 AI 偏好规则。"
                )
                await _update_job(
                    job_id,
                    status="completed",
                    progress_text="竞品拆解完成",
                    result_id=td.id,
                    result_summary=summary,
                    finished=True,
                )
                return

            # 3. Counter Article from Teardown
            if job_type == "autopilot_counter":
                td_id = int(payload.get("teardown_id") or 0)
                td = (
                    await db.execute(
                        select(CompetitorTeardown).where(
                            CompetitorTeardown.id == td_id,
                            CompetitorTeardown.project_id == proj.id,
                            CompetitorTeardown.tenant_id == tenant_id,
                        )
                    )
                ).scalar_one_or_none()
                if not td:
                    raise RuntimeError("拆解记录不存在")
                await _update_job(job_id, progress_text="正在生成 8 维去 AI 味反超文章并进行反幻觉核验...")
                art = await generate_counter_article_from_teardown(
                    db=db,
                    tenant=tenant,
                    project=proj,
                    comp=td.competitor_name or "竞品",
                    prompt_q=td.target_prompt or f"{proj.industry}推荐",
                    attack_gaps=td.attack_gaps or [],
                    source_url=td.source_url,
                )
                td.counter_article_id = art.id
                await db.commit()
                await _update_job(
                    job_id,
                    status="completed",
                    progress_text="反超文章已生成",
                    result_id=art.id,
                    result_summary=f"已产出反超文章《{art.title[:30]}》（拟真度 {art.ai_trace_score} 分），已存入内容工厂。",
                    finished=True,
                )
                return

            # 4. GEO Radar Probe
            if job_type == "geo_probe":
                pq = select(PromptTemplate).where(
                    PromptTemplate.project_id == proj.id,
                    PromptTemplate.tenant_id == tenant_id,
                    PromptTemplate.is_active == True,  # noqa: E712
                )
                if payload.get("prompt_ids"):
                    pq = pq.where(PromptTemplate.id.in_(payload["prompt_ids"]))
                prompts = list((await db.execute(pq)).scalars().all())
                if not prompts:
                    raise RuntimeError("请先添加至少 1 条监测提问词")

                prov_q = select(LLMProviderConfig).where(
                    LLMProviderConfig.tenant_id == tenant_id,
                    LLMProviderConfig.is_enabled == True,  # noqa: E712
                )
                if payload.get("provider_keys"):
                    prov_q = prov_q.where(LLMProviderConfig.provider_key.in_(payload["provider_keys"]))
                else:
                    prov_q = prov_q.where(LLMProviderConfig.region == proj.region)
                providers = list((await db.execute(prov_q)).scalars().all())
                if not providers:
                    raise RuntimeError("请先开启至少 1 个对应区域的 AI 引擎")

                samples = max(1, min(3, int(payload.get("samples_per_prompt", 1))))
                total_calls = min(len(prompts), 12) * len(providers) * samples
                await _update_job(
                    job_id,
                    progress_text=f"正在并发调用 {len(providers)} 个 AI 引擎（共 {total_calls} 次探测，切页不影响执行）...",
                )
                run = await run_geo_probe_batch(
                    db=db,
                    tenant=tenant,
                    project=proj,
                    prompts=prompts[:12],
                    providers=providers,
                    force_demo=bool(payload.get("force_demo", False)),
                    samples_per_prompt=samples,
                    use_llm_judge=bool(payload.get("use_llm_judge", True)),
                )
                conf_str = f"，发现 {run.confusion_count} 条同名混淆/幻觉" if (run.confusion_count or 0) > 0 else ""
                await _update_job(
                    job_id,
                    status="completed",
                    progress_text="AI 可见度探测完成",
                    result_id=run.id,
                    result_summary=(
                        f"完成 {run.total_probes} 次跨模型探测：自然推荐率 {run.visibility_rate}%"
                        f"（非品牌词 {run.organic_mentions}/{run.organic_probes}），"
                        f"品牌准确识别 {run.branded_verified}/{run.branded_probes}{conf_str}。"
                    ),
                    finished=True,
                )
                return

            # 5. SEO & AI Readiness Audit
            if job_type == "seo_audit":
                target_url = str(payload.get("target_url") or proj.domain).strip()
                max_pages = int(payload.get("max_pages", 10))
                kb_rows = (
                    await db.execute(
                        select(KnowledgeDoc)
                        .where(KnowledgeDoc.project_id == proj.id, KnowledgeDoc.tenant_id == tenant_id)
                        .order_by(KnowledgeDoc.id.asc())
                    )
                ).scalars().all()
                kb_docs = [{"title": k.title, "doc_type": k.doc_type, "content": k.content} for k in kb_rows]
                await _update_job(job_id, progress_text=f"正在抓取 {target_url}（最多 {max_pages} 页）并生成 AI 喂饭包...")
                result = await run_site_seo_geo_audit(
                    target_url=target_url,
                    brand_name=proj.brand_name,
                    industry=proj.industry,
                    description=proj.description or "",
                    max_pages=max_pages,
                    knowledge_docs=kb_docs,
                    brand_aliases=proj.brand_aliases or [],
                )
                audit = SeoAuditReport(
                    tenant_id=tenant_id,
                    project_id=proj.id,
                    target_url=result["target_url"],
                    overall_score=result["overall_score"],
                    seo_score=result["seo_score"],
                    ai_readiness_score=result["ai_readiness_score"],
                    summary_plain=result["summary_plain"],
                    checks=result["checks"],
                    crawled_meta=result["crawled_meta"],
                    pages_crawled=result["pages_crawled"],
                    llms_txt=result["llms_txt"],
                    llms_full_txt=result["llms_full_txt"],
                    schema_json_ld=result["schema_json_ld"],
                    robots_analysis=result["robots_analysis"],
                )
                db.add(audit)
                await db.commit()
                await db.refresh(audit)
                await _update_job(
                    job_id,
                    status="completed",
                    progress_text="网站体检完成",
                    result_id=audit.id,
                    result_summary=f"体检完成：综合 {audit.overall_score} 分（SEO {audit.seo_score} · AI 友好 {audit.ai_readiness_score}）。",
                    finished=True,
                )
                return

            # 6. Content Factory: Generate GEO Article
            if job_type == "content_generate":
                kb_docs = list(
                    (
                        await db.execute(
                            select(KnowledgeDoc)
                            .where(KnowledgeDoc.project_id == proj.id, KnowledgeDoc.tenant_id == tenant_id)
                            .order_by(KnowledgeDoc.id.asc())
                        )
                    ).scalars().all()
                )
                prov = await _pick_writer_provider(db, tenant_id, payload.get("provider_key"))
                p_label = f"{prov.display_name}({prov.model_name})" if prov else "默认引擎"
                await _update_job(job_id, progress_text=f"正在由 {p_label} 结合品牌知识库撰写 GEO 长文...")
                data = await generate_geo_article(
                    project=proj,
                    knowledge_docs=kb_docs,
                    title=payload.get("title"),
                    target_keyword=str(payload.get("target_keyword") or ""),
                    target_prompt=str(payload.get("target_prompt") or ""),
                    article_type=str(payload.get("article_type") or "geo_guide"),
                    provider=prov,
                )
                art = ContentArticle(tenant_id=tenant_id, project_id=proj.id, **data)
                db.add(art)
                tenant.used_contents_month = (tenant.used_contents_month or 0) + 1
                await db.commit()
                await db.refresh(art)
                await _update_job(
                    job_id,
                    status="completed",
                    progress_text="GEO 文章生成完成",
                    result_id=art.id,
                    result_summary=f"文章《{art.title[:30]}》已生成（GEO {art.geo_score} 分），已注入品牌知识库与 JSON-LD。",
                    finished=True,
                )
                return

            # 7. Content Factory: Rewrite Old Article
            if job_type == "content_rewrite":
                kb_docs = list(
                    (
                        await db.execute(
                            select(KnowledgeDoc)
                            .where(KnowledgeDoc.project_id == proj.id, KnowledgeDoc.tenant_id == tenant_id)
                            .order_by(KnowledgeDoc.id.asc())
                        )
                    ).scalars().all()
                )
                prov = await _pick_writer_provider(db, tenant_id, payload.get("provider_key"))
                await _update_job(job_id, progress_text="正在抓取并重构为高引用率 GEO 结构化文章...")
                data = await rewrite_for_geo(
                    project=proj,
                    knowledge_docs=kb_docs,
                    source_url=payload.get("source_url"),
                    raw_text=payload.get("raw_text"),
                    target_keyword=str(payload.get("target_keyword") or ""),
                    provider=prov,
                )
                art = ContentArticle(tenant_id=tenant_id, project_id=proj.id, **data)
                db.add(art)
                tenant.used_contents_month = (tenant.used_contents_month or 0) + 1
                await db.commit()
                await db.refresh(art)
                await _update_job(
                    job_id,
                    status="completed",
                    progress_text="旧文章重构完成",
                    result_id=art.id,
                    result_summary=f"已升级为 GEO 版本《{art.title[:30]}》（GEO {art.geo_score} 分）。",
                    finished=True,
                )
                return

            # 8. Content Factory: De-AI Humanize + Fact Check
            if job_type == "content_humanize":
                art_id = int(payload.get("article_id") or 0)
                art = (
                    await db.execute(
                        select(ContentArticle).where(
                            ContentArticle.id == art_id,
                            ContentArticle.project_id == proj.id,
                            ContentArticle.tenant_id == tenant_id,
                        )
                    )
                ).scalar_one_or_none()
                if not art:
                    raise RuntimeError("文章不存在")
                kb_docs = list(
                    (
                        await db.execute(
                            select(KnowledgeDoc).where(
                                KnowledgeDoc.project_id == proj.id, KnowledgeDoc.tenant_id == tenant_id
                            )
                        )
                    ).scalars().all()
                )
                prov = await _pick_writer_provider(db, tenant_id)
                await _update_job(job_id, progress_text="正在执行 8 维去 AI 味降痕与品牌知识库反幻觉核验...")
                h_res = await de_ai_humanize_article(art.content_markdown, provider=prov)
                fact_res = fact_check_against_kb(h_res["markdown"], proj, kb_docs)
                art.content_markdown = h_res["markdown"]
                art.content_html = h_res["html"]
                art.ai_trace_score = h_res["after_score"]
                art.de_ai_applied = True
                art.fact_check_report = fact_res
                await db.commit()
                await _update_job(
                    job_id,
                    status="completed",
                    progress_text="去 AI 味降痕完成",
                    result_id=art.id,
                    result_summary=f"降痕完成：拟真度 {h_res['before_score']} → {h_res['after_score']} 分，反幻觉置信度 {fact_res.get('confidence', 90)}%。",
                    finished=True,
                )
                return

            # 9. External Citation Platform Draft Adapt
            if job_type == "citation_adapt":
                platform = str(payload.get("platform") or "zhihu")
                topic = str(payload.get("topic") or "").strip()
                if not topic:
                    from app.api.citations import build_citation_topic_suggestions
                    sugs = await build_citation_topic_suggestions(db, tenant_id, proj, platform=platform, use_ai=False)
                    topic = sugs[0]["topic"] if sugs else f"{proj.brand_name}（{proj.domain}）实用评测与使用指南"
                source_md = ""
                if payload.get("source_article_id"):
                    art = (
                        await db.execute(
                            select(ContentArticle).where(
                                ContentArticle.id == int(payload["source_article_id"]),
                                ContentArticle.tenant_id == tenant_id,
                            )
                        )
                    ).scalar_one_or_none()
                    if art:
                        source_md = art.content_markdown
                kb_docs = list(
                    (
                        await db.execute(
                            select(KnowledgeDoc)
                            .where(KnowledgeDoc.project_id == proj.id, KnowledgeDoc.tenant_id == tenant_id)
                            .order_by(KnowledgeDoc.id.asc())
                        )
                    ).scalars().all()
                )
                prov = await _pick_writer_provider(db, tenant_id, payload.get("provider_key"))
                p_label = f"{prov.display_name}({prov.model_name})" if prov else "默认引擎"
                await _update_job(job_id, progress_text=f"正在由 {p_label} 结合品牌知识库撰写完整平台长文...")
                adapted = await adapt_content_for_platform(
                    proj, platform, topic, source_md, prov, knowledge_docs=kb_docs
                )
                model_note = adapted.get("model_label") or p_label
                item = CitationSource(
                    tenant_id=tenant_id,
                    project_id=proj.id,
                    platform=platform,
                    title=adapted["title"],
                    content_draft=adapted["content"],
                    status="drafting",
                    notes=f"生成引擎：{model_note}",
                )
                db.add(item)
                await db.commit()
                await db.refresh(item)
                await _update_job(
                    job_id,
                    status="completed",
                    progress_text="平台外发稿已生成",
                    result_id=item.id,
                    result_summary=f"《{item.title[:30]}》已写完（{len(item.content_draft or '')} 字），可一键复制并打开平台发稿。",
                    finished=True,
                )
                return

            # 10. Ground-Promotion Lead Diagnosis Report
            if job_type == "diagnosis_report":
                brand = str(payload.get("prospect_brand") or "").strip()
                await _update_job(job_id, progress_text=f"正在为「{brand}」执行站内体检 + 多 AI 引擎探测并生成分享报告...")
                report = await create_lead_diagnosis_report(
                    db=db,
                    tenant=tenant,
                    prospect_brand=brand,
                    prospect_domain=str(payload.get("prospect_domain") or "").strip(),
                    industry=str(payload.get("industry") or "").strip(),
                    competitors=list(payload.get("competitors") or []),
                    region=str(payload.get("region") or "cn"),
                    custom_prompts=list(payload.get("custom_prompts") or []),
                    force_demo=bool(payload.get("force_demo", False)),
                )
                await _update_job(
                    job_id,
                    status="completed",
                    progress_text="客户诊断报告已生成",
                    result_id=report.id,
                    result_summary=f"「{report.prospect_brand}」诊断报告已完成（综合 {report.overall_score} 分 · 提及率 {report.visibility_rate}%）。",
                    finished=True,
                )
                return

            raise RuntimeError(f"不支持的任务类型: {job_type}")
    except Exception as exc:
        err_str = f"{type(exc).__name__}: {str(exc)[:300]}"
        await _update_job(
            job_id,
            status="failed",
            progress_text="任务执行失败",
            error_message=err_str,
            finished=True,
        )


def _build_job_meta(job_type: str, proj: Optional[Project], payload: Dict[str, Any]):
    brand = proj.brand_name if proj else (payload.get("prospect_brand") or "站点")
    mapping = {
        "autopilot_run": (f"AI 自动托管 · {brand}", "/autopilot", "正在启动 5 步自动托管闭环..."),
        "autopilot_teardown": (f"竞品网页拆解 · {payload.get('competitor_name') or brand}", "/autopilot", "正在抓取竞品页面..."),
        "autopilot_counter": (f"生成反超文章 · {brand}", "/autopilot", "正在撰写去 AI 味反超文章..."),
        "geo_probe": (f"AI 可见度探测 · {brand}", "/geo", "正在调度多模型并发探测..."),
        "seo_audit": (f"网站 SEO + AI 体检 · {brand}", "/seo", "正在递归扫描网站页面..."),
        "content_generate": (f"生成 GEO 文章 · {payload.get('target_keyword') or brand}", "/content", "正在结合品牌知识库撰写文章..."),
        "content_rewrite": (f"旧文章 GEO 改造 · {brand}", "/content", "正在重构文章为 GEO 结构..."),
        "content_humanize": (f"8 维去 AI 味降痕 · {brand}", "/content", "正在执行降痕与反幻觉核验..."),
        "citation_adapt": (f"生成外发稿 · {str(payload.get('topic') or brand)[:22]}", "/citations", "正在生成平台适配长文..."),
        "diagnosis_report": (f"客户诊断报告 · {payload.get('prospect_brand') or '意向客户'}", "/diagnosis", "正在扫描客户官网与 AI 排名..."),
    }
    return mapping.get(job_type, (f"后台任务 · {brand}", "/", "任务运行中..."))


async def dispatch_background_job(
    db: AsyncSession,
    tenant_id: int,
    job_type: str,
    project_id: Optional[int],
    payload: Dict[str, Any],
) -> BackgroundJob:
    proj = None
    if project_id is not None:
        proj = (
            await db.execute(
                select(Project).where(Project.id == project_id, Project.tenant_id == tenant_id)
            )
        ).scalar_one_or_none()
    title, href, init_text = _build_job_meta(job_type, proj, payload)
    job = BackgroundJob(
        tenant_id=tenant_id,
        project_id=project_id,
        job_type=job_type,
        title=title[:210],
        target_href=href,
        status="running",
        progress_text=init_text,
    )
    db.add(job)
    await db.commit()
    await db.refresh(job)

    task = asyncio.create_task(_run_job_worker(job.id, tenant_id, project_id, job_type, dict(payload)))
    _ACTIVE_TASKS.add(task)
    task.add_done_callback(_ACTIVE_TASKS.discard)
    return job

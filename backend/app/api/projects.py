from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user, get_project_or_404
from app.core.database import get_db
from app.models.models import (
    CitationSource,
    ContentArticle,
    GeoProbeRun,
    IndexingChannelConfig,
    KnowledgeDoc,
    LeadDiagnosisReport,
    Project,
    PromptTemplate,
    SeoAuditReport,
    User,
)
from app.schemas.schemas import KnowledgeDocCreate, ProjectCreate, ProjectUpdate
from app.services.geo_engine import compute_geo_overview, generate_default_prompts

router = APIRouter(prefix="/projects", tags=["网站与品牌项目管理"])


def _serialize_project(p: Project):
    return {
        "id": p.id,
        "name": p.name,
        "brand_name": p.brand_name,
        "domain": p.domain,
        "industry": p.industry,
        "region": p.region,
        "description": p.description,
        "target_audience": p.target_audience,
        "competitors": p.competitors or [],
        "brand_keywords": p.brand_keywords or [],
        "brand_aliases": p.brand_aliases or [],
        "auto_probe_enabled": p.auto_probe_enabled,
        "autopilot_enabled": bool(p.autopilot_enabled),
        "autopilot_interval_days": p.autopilot_interval_days or 7,
        "autopilot_auto_publish": bool(p.autopilot_auto_publish),
        "created_at": p.created_at.isoformat() if p.created_at else None,
    }


@router.get("")
async def list_projects(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    rows = (
        await db.execute(
            select(Project).where(Project.tenant_id == user.tenant_id).order_by(Project.id.asc())
        )
    ).scalars().all()
    return [_serialize_project(r) for r in rows]


@router.post("")
async def create_project(
    body: ProjectCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    cnt = (
        await db.execute(select(func.count(Project.id)).where(Project.tenant_id == user.tenant_id))
    ).scalar() or 0
    max_proj = user.tenant.plan.max_projects if user.tenant.plan else 50
    if cnt >= max_proj:
        raise HTTPException(status_code=403, detail=f"当前套餐最多支持 {max_proj} 个项目，请升级套餐")

    proj = Project(tenant_id=user.tenant_id, **body.model_dump())
    db.add(proj)
    await db.flush()

    # Auto-create 6 starter GEO monitoring prompts so new project works out of the box
    defaults = generate_default_prompts(
        brand_name=proj.brand_name,
        industry=proj.industry,
        competitors=proj.competitors or [],
        keywords=proj.brand_keywords or [],
        region=proj.region,
        count=6,
    )
    for d in defaults:
        db.add(PromptTemplate(tenant_id=user.tenant_id, project_id=proj.id, question=d["question"], intent_type=d["intent_type"]))

    await db.commit()
    await db.refresh(proj)
    return _serialize_project(proj)


@router.put("/{project_id}")
async def update_project(
    project_id: int,
    body: ProjectUpdate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(proj, k, v)
    await db.commit()
    await db.refresh(proj)
    return _serialize_project(proj)


@router.delete("/{project_id}")
async def delete_project(
    project_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    await db.delete(proj)
    await db.commit()
    return {"ok": True}


@router.get("/{project_id}/dashboard")
async def get_project_dashboard(
    project_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    geo = await compute_geo_overview(db, user.tenant_id, proj)

    latest_audit = (
        await db.execute(
            select(SeoAuditReport)
            .where(SeoAuditReport.tenant_id == user.tenant_id, SeoAuditReport.project_id == proj.id)
            .order_by(SeoAuditReport.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    article_cnt = (
        await db.execute(select(func.count(ContentArticle.id)).where(ContentArticle.project_id == proj.id))
    ).scalar() or 0
    published_article_cnt = (
        await db.execute(
            select(func.count(ContentArticle.id)).where(
                ContentArticle.project_id == proj.id, ContentArticle.status == "published"
            )
        )
    ).scalar() or 0
    citation_cnt = (
        await db.execute(select(func.count(CitationSource.id)).where(CitationSource.project_id == proj.id))
    ).scalar() or 0
    cited_ai_cnt = (
        await db.execute(
            select(func.count(CitationSource.id)).where(
                CitationSource.project_id == proj.id, CitationSource.is_cited_by_ai == True  # noqa: E712
            )
        )
    ).scalar() or 0
    report_cnt = (
        await db.execute(select(func.count(LeadDiagnosisReport.id)).where(LeadDiagnosisReport.tenant_id == user.tenant_id))
    ).scalar() or 0
    idx_cfg = (
        await db.execute(
            select(IndexingChannelConfig).where(
                IndexingChannelConfig.tenant_id == user.tenant_id,
                IndexingChannelConfig.project_id == proj.id,
            )
        )
    ).scalar_one_or_none()
    indexing_ready = bool(
        idx_cfg and ((idx_cfg.baidu_push_token or "").strip() or idx_cfg.indexnow_key_verified or (idx_cfg.bing_api_key or "").strip())
    )

    # Actionable beginner-friendly todo items
    todos = []
    if not latest_audit:
        todos.append({"level": "high", "title": "给当前网站做一次 SEO + AI 体检", "desc": "检查是否缺少 llms.txt 和 JSON-LD，30 秒拿到修复代码", "href": "/seo"})
    elif latest_audit.ai_readiness_score < 80:
        todos.append({"level": "high", "title": f"修复站内 AI 友好度（当前 {latest_audit.ai_readiness_score} 分）", "desc": "一键复制系统生成的 llms.txt 与 JSON-LD 贴进你的网站", "href": "/seo"})
    if not indexing_ready:
        todos.append({"level": "high", "title": "接入百度 / Bing (IndexNow) 搜索引擎秒推", "desc": "站长通道已内置系统，配置 Token 或验证文件即可一键加速官网与新文收录", "href": "/seo?tab=indexing"})
    if not geo["latest_run"]:
        todos.append({"level": "high", "title": "运行首次 GEO 可见度探测", "desc": "看看 DeepSeek、豆包、通义等 AI 到底会不会自然推荐你的网站", "href": "/geo"})
    else:
        lr = geo["latest_run"]
        if (lr.get("confusion_count") or 0) > 0:
            todos.append({
                "level": "high",
                "title": f"检测到 {lr['confusion_count']} 条 AI 同名混淆或幻觉，优先纠偏",
                "desc": f"AI 目前会把你认成其他产品或编造信息，建议铺设带官方域名 {proj.domain} 的知乎/公众号/官网实测文章",
                "href": "/citations",
            })
        if (lr.get("visibility_rate") or 0) < 50:
            todos.append({
                "level": "high",
                "title": f"自然推荐率偏低（{lr['visibility_rate']}%），切入细分场景词",
                "desc": "避开大厂垄断大泛词，围绕你的差异化卖点在内容工厂生成高命中场景指南并发布到官网",
                "href": "/content",
            })
    if citation_cnt < 3:
        todos.append({"level": "medium", "title": "补齐知乎 / 公众号高权重信源", "desc": "国内大模型高度信任知乎和公众号评测，去外部信源一键生成并直达发布后台", "href": "/citations"})
    todos.append({"level": "info", "title": "去体验「地推 3 分钟一键诊断报告」", "desc": "输入意向客户官网和品牌名，当场生成可视化分享链接与 PDF 谈单", "href": "/diagnosis"})

    return {
        "project": _serialize_project(proj),
        "geo": geo,
        "seo_summary": {
            "overall_score": latest_audit.overall_score,
            "seo_score": latest_audit.seo_score,
            "ai_readiness_score": latest_audit.ai_readiness_score,
            "summary_plain": latest_audit.summary_plain,
            "created_at": latest_audit.created_at.isoformat() if latest_audit.created_at else None,
        }
        if latest_audit
        else None,
        "counts": {
            "articles": article_cnt,
            "published_articles": published_article_cnt,
            "citations": citation_cnt,
            "cited_by_ai": cited_ai_cnt,
            "lead_reports": report_cnt,
        },
        "todos": todos,
    }


# ---------- Brand Knowledge Docs (RAG) ----------
@router.get("/{project_id}/knowledge")
async def list_knowledge(
    project_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await get_project_or_404(db, user.tenant_id, project_id)
    rows = (
        await db.execute(
            select(KnowledgeDoc)
            .where(KnowledgeDoc.project_id == project_id, KnowledgeDoc.tenant_id == user.tenant_id)
            .order_by(KnowledgeDoc.id.desc())
        )
    ).scalars().all()
    return [
        {
            "id": r.id,
            "title": r.title,
            "doc_type": r.doc_type,
            "content": r.content,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in rows
    ]


@router.post("/{project_id}/knowledge")
async def add_knowledge(
    project_id: int,
    body: KnowledgeDocCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await get_project_or_404(db, user.tenant_id, project_id)
    doc = KnowledgeDoc(tenant_id=user.tenant_id, project_id=project_id, **body.model_dump())
    db.add(doc)
    await db.commit()
    await db.refresh(doc)
    return {"id": doc.id, "title": doc.title, "doc_type": doc.doc_type, "content": doc.content}


@router.put("/{project_id}/knowledge/{doc_id}")
async def update_knowledge(
    project_id: int,
    doc_id: int,
    body: KnowledgeDocCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    doc = (
        await db.execute(
            select(KnowledgeDoc).where(
                KnowledgeDoc.id == doc_id,
                KnowledgeDoc.project_id == project_id,
                KnowledgeDoc.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=404, detail="资料不存在")
    doc.title = body.title
    doc.doc_type = body.doc_type
    doc.content = body.content
    await db.commit()
    await db.refresh(doc)
    return {"id": doc.id, "title": doc.title, "doc_type": doc.doc_type, "content": doc.content}


@router.delete("/{project_id}/knowledge/{doc_id}")
async def delete_knowledge(
    project_id: int,
    doc_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    doc = (
        await db.execute(
            select(KnowledgeDoc).where(
                KnowledgeDoc.id == doc_id,
                KnowledgeDoc.project_id == project_id,
                KnowledgeDoc.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=404, detail="资料不存在")
    await db.delete(doc)
    await db.commit()
    return {"ok": True}

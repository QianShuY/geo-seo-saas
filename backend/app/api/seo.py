from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user, get_project_or_404
from app.core.database import get_db
from app.models.models import KnowledgeDoc, SeoAuditReport, User
from app.schemas.schemas import SeoAuditTriggerRequest
from app.services.seo_auditor import run_site_seo_geo_audit

router = APIRouter(prefix="/projects/{project_id}/seo", tags=["SEO与AI友好度体检"])


def _serialize_audit(a: SeoAuditReport):
    return {
        "id": a.id,
        "target_url": a.target_url,
        "overall_score": a.overall_score,
        "seo_score": a.seo_score,
        "ai_readiness_score": a.ai_readiness_score,
        "summary_plain": a.summary_plain,
        "checks": a.checks or [],
        "crawled_meta": a.crawled_meta or {},
        "pages_crawled": a.pages_crawled or [],
        "llms_txt": a.llms_txt,
        "llms_full_txt": a.llms_full_txt or "",
        "schema_json_ld": a.schema_json_ld,
        "robots_analysis": a.robots_analysis or {},
        "created_at": a.created_at.isoformat() if a.created_at else None,
    }


@router.get("/audits")
async def list_audits(
    project_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await get_project_or_404(db, user.tenant_id, project_id)
    rows = (
        await db.execute(
            select(SeoAuditReport)
            .where(SeoAuditReport.project_id == project_id, SeoAuditReport.tenant_id == user.tenant_id)
            .order_by(SeoAuditReport.created_at.desc())
            .limit(15)
        )
    ).scalars().all()
    return [_serialize_audit(r) for r in rows]


@router.post("/audit")
async def trigger_seo_audit(
    project_id: int,
    body: SeoAuditTriggerRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    kb_rows = (
        await db.execute(
            select(KnowledgeDoc)
            .where(KnowledgeDoc.project_id == proj.id, KnowledgeDoc.tenant_id == user.tenant_id)
            .order_by(KnowledgeDoc.id.asc())
        )
    ).scalars().all()
    kb_docs = [{"title": k.title, "doc_type": k.doc_type, "content": k.content} for k in kb_rows]
    url = (body.target_url or proj.domain).strip()
    result = await run_site_seo_geo_audit(
        target_url=url,
        brand_name=proj.brand_name,
        industry=proj.industry,
        description=proj.description or "",
        max_pages=body.max_pages,
        knowledge_docs=kb_docs,
        brand_aliases=proj.brand_aliases or [],
    )
    audit = SeoAuditReport(
        tenant_id=user.tenant_id,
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
    return _serialize_audit(audit)

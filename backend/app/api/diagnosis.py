from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.models import LeadDiagnosisReport, Tenant, User
from app.schemas.schemas import LeadDiagnosisCreate
from app.services.report_service import create_lead_diagnosis_report

router = APIRouter(prefix="/diagnosis", tags=["地推一键客户诊断报告"])


def _serialize_report(r: LeadDiagnosisReport, tenant: Tenant = None):
    data = {
        "id": r.id,
        "share_token": r.share_token,
        "prospect_brand": r.prospect_brand,
        "prospect_domain": r.prospect_domain,
        "industry": r.industry,
        "competitors": r.competitors or [],
        "region": r.region,
        "overall_score": r.overall_score,
        "seo_score": r.seo_score,
        "geo_score": r.geo_score,
        "visibility_rate": r.visibility_rate,
        "top1_rate": r.top1_rate,
        "status": r.status,
        "is_demo_template": r.is_demo_template,
        "view_count": r.view_count,
        "report_data": r.report_data or {},
        "created_at": r.created_at.isoformat() if r.created_at else None,
    }
    if tenant:
        data["white_label"] = {
            "brand_name": tenant.wl_brand_name,
            "slogan": tenant.wl_slogan,
            "logo_url": tenant.wl_logo_url,
            "contact_name": tenant.wl_contact_name,
            "contact_phone": tenant.wl_contact_phone,
            "contact_wechat": tenant.wl_contact_wechat,
            "footer_note": tenant.wl_footer_note,
        }
    return data


@router.get("/reports")
async def list_lead_reports(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    rows = (
        await db.execute(
            select(LeadDiagnosisReport)
            .where(LeadDiagnosisReport.tenant_id == user.tenant_id)
            .order_by(LeadDiagnosisReport.created_at.desc())
        )
    ).scalars().all()
    return [_serialize_report(r, user.tenant) for r in rows]


@router.post("/reports")
async def generate_lead_report(
    body: LeadDiagnosisCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    report = await create_lead_diagnosis_report(
        db=db,
        tenant=user.tenant,
        prospect_brand=body.prospect_brand.strip(),
        prospect_domain=body.prospect_domain.strip(),
        industry=body.industry.strip(),
        competitors=body.competitors,
        region=body.region,
        custom_prompts=body.custom_prompts,
        force_demo=body.force_demo,
    )
    return _serialize_report(report, user.tenant)


@router.delete("/reports/{report_id}")
async def delete_lead_report(
    report_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    rep = (
        await db.execute(
            select(LeadDiagnosisReport).where(
                LeadDiagnosisReport.id == report_id,
                LeadDiagnosisReport.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not rep:
        raise HTTPException(status_code=404, detail="诊断报告不存在")
    await db.delete(rep)
    await db.commit()
    return {"ok": True}


@router.get("/public/{share_token}")
async def get_public_report(share_token: str, db: AsyncSession = Depends(get_db)):
    """Public unauthenticated endpoint for ground-promotion H5 / PDF sharing."""
    rep = (
        await db.execute(select(LeadDiagnosisReport).where(LeadDiagnosisReport.share_token == share_token))
    ).scalar_one_or_none()
    if not rep:
        raise HTTPException(status_code=404, detail="报告链接不存在或已失效")

    tenant = (await db.execute(select(Tenant).where(Tenant.id == rep.tenant_id))).scalar_one_or_none()
    rep.view_count = (rep.view_count or 0) + 1
    await db.commit()
    return _serialize_report(rep, tenant)

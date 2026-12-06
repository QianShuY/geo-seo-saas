from typing import Any, Dict, Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user, get_project_or_404
from app.core.database import get_db
from app.models.models import BackgroundJob, User
from app.services.job_runner import dispatch_background_job, serialize_job

router = APIRouter(prefix="/jobs", tags=["全局后台持久化任务中心"])

ALLOWED_JOB_TYPES = {
    "autopilot_run",
    "autopilot_teardown",
    "autopilot_counter",
    "geo_probe",
    "seo_audit",
    "content_generate",
    "content_rewrite",
    "content_humanize",
    "citation_adapt",
    "diagnosis_report",
}


class JobDispatchRequest(BaseModel):
    job_type: str
    project_id: Optional[int] = None
    payload: Dict[str, Any] = Field(default_factory=dict)


@router.get("")
async def list_jobs(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(BackgroundJob)
            .where(BackgroundJob.tenant_id == user.tenant_id)
            .order_by(BackgroundJob.id.desc())
            .limit(15)
        )
    ).scalars().all()
    serialized = [serialize_job(r) for r in rows]
    running = [j for j in serialized if j["status"] == "running"]
    return {"running": running, "jobs": serialized}


@router.post("/dispatch")
async def dispatch_job(
    body: JobDispatchRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if body.job_type not in ALLOWED_JOB_TYPES:
        raise HTTPException(status_code=400, detail=f"不支持的后台任务类型：{body.job_type}")
    if body.job_type != "diagnosis_report":
        if not body.project_id:
            raise HTTPException(status_code=400, detail="缺少 project_id")
        await get_project_or_404(db, user.tenant_id, body.project_id)

    job = await dispatch_background_job(
        db=db,
        tenant_id=user.tenant_id,
        job_type=body.job_type,
        project_id=body.project_id,
        payload=body.payload,
    )
    return serialize_job(job)


@router.delete("/{job_id}")
async def delete_job(
    job_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    job = (
        await db.execute(
            select(BackgroundJob).where(
                BackgroundJob.id == job_id,
                BackgroundJob.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not job:
        raise HTTPException(status_code=404, detail="任务记录不存在")
    await db.delete(job)
    await db.commit()
    return {"ok": True}

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user, get_project_or_404
from app.core.database import get_db
from app.models.models import AutopilotRunLog, CompetitorTeardown, User
from app.schemas.schemas import (
    AutopilotConfigUpdate,
    AutopilotRunRequest,
    CompetitorTeardownRequest,
)
from app.services.autogeo_agent import (
    generate_counter_article_from_teardown,
    resolve_autopilot_engines,
    run_autopilot_agent_cycle,
    teardown_competitor_page,
)

router = APIRouter(prefix="/projects/{project_id}/autopilot", tags=["AutoGEO竞品拆解与AI自动托管"])


def _serialize_teardown(t: CompetitorTeardown):
    return {
        "id": t.id,
        "competitor_name": t.competitor_name,
        "source_url": t.source_url,
        "target_prompt": t.target_prompt,
        "page_title": t.page_title,
        "signals": t.signals or {},
        "extracted_rules": t.extracted_rules or [],
        "attack_gaps": t.attack_gaps or [],
        "counter_article_id": t.counter_article_id,
        "created_at": t.created_at.isoformat() if t.created_at else None,
    }


def _serialize_log(l: AutopilotRunLog):
    return {
        "id": l.id,
        "trigger_type": l.trigger_type,
        "status": l.status,
        "summary": l.summary,
        "steps_trace": l.steps_trace or [],
        "weak_prompts_found": l.weak_prompts_found,
        "articles_created": l.articles_created,
        "auto_published": l.auto_published,
        "created_article_ids": l.created_article_ids or [],
        "created_at": l.created_at.isoformat() if l.created_at else None,
    }


@router.get("/status")
async def get_autopilot_status(
    project_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    logs = (
        await db.execute(
            select(AutopilotRunLog)
            .where(AutopilotRunLog.project_id == project_id, AutopilotRunLog.tenant_id == user.tenant_id)
            .order_by(AutopilotRunLog.id.desc())
            .limit(15)
        )
    ).scalars().all()
    teardowns = (
        await db.execute(
            select(CompetitorTeardown)
            .where(CompetitorTeardown.project_id == project_id, CompetitorTeardown.tenant_id == user.tenant_id)
            .order_by(CompetitorTeardown.id.desc())
            .limit(20)
        )
    ).scalars().all()

    resolved = await resolve_autopilot_engines(db, user.tenant_id, proj)
    probe_engines = [
        {
            "provider_key": p.provider_key,
            "display_name": p.display_name,
            "model_name": p.model_name,
            "has_api_key": bool((p.api_key or "").strip()),
        }
        for p in resolved["probe_providers"]
    ]
    w = resolved["writer_provider"]
    writer_engine = (
        {
            "provider_key": w.provider_key,
            "display_name": w.display_name,
            "model_name": w.model_name,
            "has_api_key": bool((w.api_key or "").strip()),
        }
        if w
        else None
    )
    ch = resolved["publish_channel"]
    publish_channel = {"id": ch.id, "name": ch.name, "endpoint_url": ch.endpoint_url} if ch else None

    return {
        "config": {
            "autopilot_enabled": bool(proj.autopilot_enabled),
            "autopilot_interval_days": proj.autopilot_interval_days or 7,
            "autopilot_auto_publish": bool(proj.autopilot_auto_publish),
        },
        "active_engines": {
            "probe_engines": probe_engines,
            "writer_engine": writer_engine,
            "publish_channel": publish_channel,
        },
        "logs": [_serialize_log(x) for x in logs],
        "teardowns": [_serialize_teardown(x) for x in teardowns],
    }


@router.put("/config")
async def update_autopilot_config(
    project_id: int,
    body: AutopilotConfigUpdate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    proj.autopilot_enabled = body.autopilot_enabled
    proj.autopilot_interval_days = body.autopilot_interval_days
    proj.autopilot_auto_publish = body.autopilot_auto_publish
    await db.commit()
    return {
        "ok": True,
        "message": "AI 自动托管策略已保存！" + ("后台定时调度器已接管巡检任务。" if body.autopilot_enabled else "已暂停定时托管。"),
    }


@router.post("/run-now")
async def run_autopilot_now(
    project_id: int,
    body: AutopilotRunRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    log = await run_autopilot_agent_cycle(
        db=db,
        tenant=user.tenant,
        project=proj,
        trigger_type="manual",
        force_demo=body.force_demo,
        max_counter_articles=body.max_counter_articles,
    )
    return _serialize_log(log)


@router.post("/teardown")
async def create_competitor_teardown(
    project_id: int,
    body: CompetitorTeardownRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    res = await teardown_competitor_page(
        db=db,
        tenant=user.tenant,
        project=proj,
        source_url=body.source_url,
        competitor_name=body.competitor_name,
        target_prompt=body.target_prompt,
        auto_generate_counter=body.auto_generate_counter,
    )
    return {
        "teardown": _serialize_teardown(res["teardown"]),
        "counter_article_id": res["counter_article"].id if res["counter_article"] else None,
    }


@router.post("/teardowns/{teardown_id}/counter")
async def generate_counter_for_teardown(
    project_id: int,
    teardown_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    td = (
        await db.execute(
            select(CompetitorTeardown).where(
                CompetitorTeardown.id == teardown_id,
                CompetitorTeardown.project_id == project_id,
                CompetitorTeardown.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not td:
        raise HTTPException(status_code=404, detail="拆解记录不存在")

    art = await generate_counter_article_from_teardown(
        db=db,
        tenant=user.tenant,
        project=proj,
        comp=td.competitor_name or "竞品",
        prompt_q=td.target_prompt or f"{proj.industry}推荐",
        attack_gaps=td.attack_gaps or [],
        source_url=td.source_url,
    )
    td.counter_article_id = art.id
    await db.commit()
    return {"ok": True, "article_id": art.id, "title": art.title, "ai_trace_score": art.ai_trace_score}


@router.delete("/teardowns/{teardown_id}")
async def delete_teardown(
    project_id: int,
    teardown_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    td = (
        await db.execute(
            select(CompetitorTeardown).where(
                CompetitorTeardown.id == teardown_id,
                CompetitorTeardown.project_id == project_id,
                CompetitorTeardown.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not td:
        raise HTTPException(status_code=404, detail="拆解记录不存在")
    await db.delete(td)
    await db.commit()
    return {"ok": True}

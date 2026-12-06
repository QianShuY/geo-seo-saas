from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user, get_project_or_404
from app.core.database import get_db
from app.models.models import KnowledgeDoc, LLMProviderConfig, PromptTemplate, User
from app.schemas.schemas import (
    GeoProbeTriggerRequest,
    PromptBatchGenerateRequest,
    PromptBatchImportRequest,
    PromptCreate,
    RealDemandMineRequest,
)
from app.services.demand_miner import mine_real_search_demand, run_web_presence_crosscheck
from app.services.geo_engine import compute_geo_overview, generate_smart_prompts, run_geo_probe_batch

router = APIRouter(prefix="/projects/{project_id}/geo", tags=["GEO品牌可见度监测"])


@router.get("/overview")
async def get_geo_overview(
    project_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    return await compute_geo_overview(db, user.tenant_id, proj)


@router.get("/prompts")
async def list_prompts(
    project_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await get_project_or_404(db, user.tenant_id, project_id)
    rows = (
        await db.execute(
            select(PromptTemplate)
            .where(PromptTemplate.project_id == project_id, PromptTemplate.tenant_id == user.tenant_id)
            .order_by(PromptTemplate.id.desc())
        )
    ).scalars().all()
    return [
        {"id": r.id, "question": r.question, "intent_type": r.intent_type, "is_active": r.is_active}
        for r in rows
    ]


@router.post("/prompts")
async def add_prompt(
    project_id: int,
    body: PromptCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await get_project_or_404(db, user.tenant_id, project_id)
    pt = PromptTemplate(
        tenant_id=user.tenant_id,
        project_id=project_id,
        question=body.question.strip(),
        intent_type=body.intent_type,
    )
    db.add(pt)
    await db.commit()
    await db.refresh(pt)
    return {"id": pt.id, "question": pt.question, "intent_type": pt.intent_type, "is_active": pt.is_active}


@router.post("/prompts/generate")
async def batch_generate_prompts(
    project_id: int,
    body: PromptBatchGenerateRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    existing = (
        await db.execute(select(PromptTemplate.question).where(PromptTemplate.project_id == project_id))
    ).scalars().all()
    existing_set = set(existing)

    kb_docs = list(
        (
            await db.execute(
                select(KnowledgeDoc).where(
                    KnowledgeDoc.project_id == project_id,
                    KnowledgeDoc.tenant_id == user.tenant_id,
                )
            )
        ).scalars().all()
    )
    prov_rows = list(
        (
            await db.execute(
                select(LLMProviderConfig).where(
                    LLMProviderConfig.tenant_id == user.tenant_id,
                    LLMProviderConfig.is_enabled == True,  # noqa: E712
                )
            )
        ).scalars().all()
    )
    provider = None
    for pref in ["deepseek", "qwen", "hunyuan", "doubao", "zhipu"]:
        provider = next((p for p in prov_rows if p.provider_key == pref and (p.api_key or "").strip()), None)
        if provider:
            break

    generated = await generate_smart_prompts(
        project=proj,
        knowledge_docs=kb_docs,
        provider=provider,
        count=body.count,
        existing_questions=list(existing),
    )
    created = []
    for item in generated:
        if item["question"] not in existing_set:
            pt = PromptTemplate(
                tenant_id=user.tenant_id,
                project_id=project_id,
                question=item["question"],
                intent_type=item["intent_type"],
            )
            db.add(pt)
            created.append(pt)
    await db.commit()
    return {"added": len(created)}


@router.delete("/prompts/{prompt_id}")
async def delete_prompt(
    project_id: int,
    prompt_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    pt = (
        await db.execute(
            select(PromptTemplate).where(
                PromptTemplate.id == prompt_id,
                PromptTemplate.project_id == project_id,
                PromptTemplate.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not pt:
        raise HTTPException(status_code=404, detail="提问词不存在")
    await db.delete(pt)
    await db.commit()
    return {"ok": True}


@router.post("/probe")
async def trigger_geo_probe(
    project_id: int,
    body: GeoProbeTriggerRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)

    # Fetch active prompts
    pq = select(PromptTemplate).where(
        PromptTemplate.project_id == project_id,
        PromptTemplate.tenant_id == user.tenant_id,
        PromptTemplate.is_active == True,  # noqa: E712
    )
    if body.prompt_ids:
        pq = pq.where(PromptTemplate.id.in_(body.prompt_ids))
    prompts = list((await db.execute(pq)).scalars().all())
    if not prompts:
        raise HTTPException(status_code=400, detail="请先添加至少 1 条监测提问词")

    # Fetch selected providers
    prov_q = select(LLMProviderConfig).where(
        LLMProviderConfig.tenant_id == user.tenant_id,
        LLMProviderConfig.is_enabled == True,  # noqa: E712
    )
    if body.provider_keys:
        prov_q = prov_q.where(LLMProviderConfig.provider_key.in_(body.provider_keys))
    else:
        prov_q = prov_q.where(LLMProviderConfig.region == proj.region)
    providers = list((await db.execute(prov_q)).scalars().all())
    if not providers:
        raise HTTPException(status_code=400, detail="请先在系统设置中开启至少 1 个对应区域的 AI 引擎")

    run = await run_geo_probe_batch(
        db=db,
        tenant=user.tenant,
        project=proj,
        prompts=prompts[:12],
        providers=providers,
        force_demo=body.force_demo,
        samples_per_prompt=body.samples_per_prompt,
        use_llm_judge=body.use_llm_judge,
    )
    return {
        "run_id": run.id,
        "total_probes": run.total_probes,
        "mention_count": run.mention_count,
        "visibility_rate": run.visibility_rate,
        "top1_rate": run.top1_rate,
        "samples_per_prompt": run.samples_per_prompt,
        "is_demo": run.is_demo,
    }


@router.post("/mine-demand")
async def mine_project_real_demand(
    project_id: int,
    body: RealDemandMineRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Mine real search autocomplete queries from Baidu, Bing, and 360 Search."""
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    existing = list(
        (
            await db.execute(select(PromptTemplate.question).where(PromptTemplate.project_id == project_id))
        ).scalars().all()
    )
    provider = None
    if body.refine_with_ai:
        prov_rows = list(
            (
                await db.execute(
                    select(LLMProviderConfig).where(
                        LLMProviderConfig.tenant_id == user.tenant_id,
                        LLMProviderConfig.is_enabled == True,  # noqa: E712
                    )
                )
            ).scalars().all()
        )
        for pref in ["deepseek", "qwen", "hunyuan", "doubao", "zhipu"]:
            provider = next((p for p in prov_rows if p.provider_key == pref and (p.api_key or "").strip()), None)
            if provider:
                break

    return await mine_real_search_demand(
        project=proj,
        existing_questions=existing,
        custom_seed=body.seed,
        refine_with_ai=body.refine_with_ai,
        provider=provider,
        limit=body.limit,
    )


@router.post("/prompts/batch")
async def batch_import_prompts(
    project_id: int,
    body: PromptBatchImportRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Batch-import selected real-demand questions into the project prompt library (deduplicated)."""
    await get_project_or_404(db, user.tenant_id, project_id)
    existing = set(
        q.strip().lower()
        for q in (
            await db.execute(select(PromptTemplate.question).where(PromptTemplate.project_id == project_id))
        ).scalars().all()
        if q
    )
    added = 0
    for item in body.items[:30]:
        q = (item.question or "").strip()
        if not q or q.lower() in existing:
            continue
        existing.add(q.lower())
        db.add(
            PromptTemplate(
                tenant_id=user.tenant_id,
                project_id=project_id,
                question=q,
                intent_type=item.intent_type or "recommendation",
            )
        )
        added += 1
    await db.commit()
    return {"added": added}


@router.post("/web-presence-check")
async def check_web_presence(
    project_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Cross-check live open-web third-party source density and official asset reachability."""
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    kb_docs = list(
        (
            await db.execute(
                select(KnowledgeDoc).where(
                    KnowledgeDoc.project_id == project_id,
                    KnowledgeDoc.tenant_id == user.tenant_id,
                )
            )
        ).scalars().all()
    )
    prov_rows = list(
        (
            await db.execute(
                select(LLMProviderConfig).where(
                    LLMProviderConfig.tenant_id == user.tenant_id,
                    LLMProviderConfig.is_enabled == True,  # noqa: E712
                )
            )
        ).scalars().all()
    )
    # Prefer native web-search enabled domestic providers (Qwen / Doubao / Hunyuan) for live web grounding
    web_provider = None
    for pref in ["qwen", "doubao", "hunyuan", "deepseek", "zhipu"]:
        web_provider = next(
            (p for p in prov_rows if p.provider_key == pref and (p.api_key or "").strip()),
            None,
        )
        if web_provider:
            break

    return await run_web_presence_crosscheck(
        project=proj,
        knowledge_docs=kb_docs,
        web_provider=web_provider,
    )

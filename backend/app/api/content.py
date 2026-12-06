from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user, get_project_or_404
from app.core.database import get_db
from app.models.models import (
    ContentArticle,
    KnowledgeDoc,
    LLMProviderConfig,
    PublishChannel,
    PublishLog,
    User,
)
from app.schemas.schemas import (
    ContentGenerateRequest,
    ContentRewriteRequest,
    ContentUpdateRequest,
    PublishChannelCreate,
    PublishTriggerRequest,
    TopicMineRequest,
)
from app.services.content_engine import (
    de_ai_humanize_article,
    fact_check_against_kb,
    generate_geo_article,
    mine_seo_geo_topics,
    rewrite_for_geo,
    simple_markdown_to_html,
)
from app.services.indexing_pusher import auto_push_published_url
from app.services.publisher import (
    WEBHOOK_RECEIVER_EXAMPLES,
    publish_article_to_channel,
    test_publish_channel,
)

router = APIRouter(prefix="/projects/{project_id}/content", tags=["内容工厂与自动发布"])


async def _pick_writer_provider(db: AsyncSession, tenant_id: int, preferred_key: str = None):
    q = select(LLMProviderConfig).where(
        LLMProviderConfig.tenant_id == tenant_id,
        LLMProviderConfig.is_enabled == True,  # noqa: E712
    )
    rows = list((await db.execute(q)).scalars().all())
    if preferred_key:
        exact = next((r for r in rows if r.provider_key == preferred_key and (r.api_key or "").strip()), None)
        if exact:
            return exact
    for pk in ["deepseek", "hunyuan", "qwen", "doubao", "zhipu"]:
        match = next((r for r in rows if r.provider_key == pk and (r.api_key or "").strip()), None)
        if match:
            return match
    for r in rows:
        if (r.api_key or "").strip():
            return r
    return rows[0] if rows else None


def _serialize_article(a: ContentArticle):
    return {
        "id": a.id,
        "title": a.title,
        "slug": a.slug,
        "target_keyword": a.target_keyword,
        "target_prompt": a.target_prompt,
        "article_type": a.article_type,
        "content_markdown": a.content_markdown,
        "content_html": a.content_html,
        "meta_title": a.meta_title,
        "meta_description": a.meta_description,
        "faq_items": a.faq_items or [],
        "schema_json_ld": a.schema_json_ld,
        "geo_score": a.geo_score,
        "ai_trace_score": a.ai_trace_score if a.ai_trace_score is not None else 82,
        "de_ai_applied": bool(a.de_ai_applied),
        "fact_check_report": a.fact_check_report or {},
        "status": a.status,
        "source_url": a.source_url,
        "created_at": a.created_at.isoformat() if a.created_at else None,
        "updated_at": a.updated_at.isoformat() if a.updated_at else None,
    }


def _serialize_channel(c: PublishChannel):
    return {
        "id": c.id,
        "name": c.name,
        "channel_type": c.channel_type,
        "endpoint_url": c.endpoint_url,
        "http_method": c.http_method,
        "auth_type": c.auth_type,
        "auth_header_name": c.auth_header_name,
        "has_token": bool((c.auth_token or "").strip()),
        "custom_headers": c.custom_headers or {},
        "field_mapping": c.field_mapping or {},
        "is_active": c.is_active,
        "last_test_status": c.last_test_status,
        "last_test_message": c.last_test_message,
    }


@router.post("/topics/mine")
async def mine_topics(
    project_id: int,
    body: TopicMineRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    prov = await _pick_writer_provider(db, user.tenant_id)
    topics = await mine_seo_geo_topics(proj, body.seed_topic, body.count, prov)
    return {"topics": topics}


@router.get("/articles")
async def list_articles(
    project_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await get_project_or_404(db, user.tenant_id, project_id)
    rows = (
        await db.execute(
            select(ContentArticle)
            .where(ContentArticle.project_id == project_id, ContentArticle.tenant_id == user.tenant_id)
            .order_by(ContentArticle.id.desc())
        )
    ).scalars().all()
    return [_serialize_article(r) for r in rows]


@router.post("/articles/generate")
async def generate_article(
    project_id: int,
    body: ContentGenerateRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    kb_docs = list(
        (
            await db.execute(
                select(KnowledgeDoc).where(KnowledgeDoc.project_id == project_id, KnowledgeDoc.tenant_id == user.tenant_id)
            )
        ).scalars().all()
    )
    prov = await _pick_writer_provider(db, user.tenant_id, body.provider_key)
    data = await generate_geo_article(
        project=proj,
        knowledge_docs=kb_docs,
        title=body.title,
        target_keyword=body.target_keyword,
        target_prompt=body.target_prompt,
        article_type=body.article_type,
        provider=prov,
    )
    art = ContentArticle(tenant_id=user.tenant_id, project_id=project_id, **data)
    db.add(art)
    user.tenant.used_contents_month = (user.tenant.used_contents_month or 0) + 1
    await db.commit()
    await db.refresh(art)
    return _serialize_article(art)


@router.post("/articles/rewrite")
async def rewrite_article(
    project_id: int,
    body: ContentRewriteRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    kb_docs = list(
        (
            await db.execute(
                select(KnowledgeDoc).where(KnowledgeDoc.project_id == project_id, KnowledgeDoc.tenant_id == user.tenant_id)
            )
        ).scalars().all()
    )
    prov = await _pick_writer_provider(db, user.tenant_id, body.provider_key)
    data = await rewrite_for_geo(
        project=proj,
        knowledge_docs=kb_docs,
        source_url=body.source_url,
        raw_text=body.raw_text,
        target_keyword=body.target_keyword,
        provider=prov,
    )
    art = ContentArticle(tenant_id=user.tenant_id, project_id=project_id, **data)
    db.add(art)
    user.tenant.used_contents_month = (user.tenant.used_contents_month or 0) + 1
    await db.commit()
    await db.refresh(art)
    return _serialize_article(art)


@router.put("/articles/{article_id}")
async def update_article(
    project_id: int,
    article_id: int,
    body: ContentUpdateRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    art = (
        await db.execute(
            select(ContentArticle).where(
                ContentArticle.id == article_id,
                ContentArticle.project_id == project_id,
                ContentArticle.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not art:
        raise HTTPException(status_code=404, detail="文章不存在")
    updates = body.model_dump(exclude_none=True)
    for k, v in updates.items():
        setattr(art, k, v)
    if "content_markdown" in updates and "content_html" not in updates:
        art.content_html = simple_markdown_to_html(art.content_markdown)
    await db.commit()
    await db.refresh(art)
    return _serialize_article(art)


@router.delete("/articles/{article_id}")
async def delete_article(
    project_id: int,
    article_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    art = (
        await db.execute(
            select(ContentArticle).where(
                ContentArticle.id == article_id,
                ContentArticle.project_id == project_id,
                ContentArticle.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not art:
        raise HTTPException(status_code=404, detail="文章不存在")
    await db.delete(art)
    await db.commit()
    return {"ok": True}


@router.post("/articles/{article_id}/humanize")
async def humanize_and_fact_check_article(
    project_id: int,
    article_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Borrowed from geo-content-optimizer: 8-dimension De-AI-trace humanizer + KB anti-hallucination gate."""
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    art = (
        await db.execute(
            select(ContentArticle).where(
                ContentArticle.id == article_id,
                ContentArticle.project_id == project_id,
                ContentArticle.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not art:
        raise HTTPException(status_code=404, detail="文章不存在")

    kb_docs = list(
        (
            await db.execute(
                select(KnowledgeDoc).where(KnowledgeDoc.project_id == project_id, KnowledgeDoc.tenant_id == user.tenant_id)
            )
        ).scalars().all()
    )
    prov = await _pick_writer_provider(db, user.tenant_id)
    h_res = await de_ai_humanize_article(art.content_markdown, provider=prov)
    fact_res = fact_check_against_kb(h_res["markdown"], proj, kb_docs)

    art.content_markdown = h_res["markdown"]
    art.content_html = h_res["html"]
    art.ai_trace_score = h_res["after_score"]
    art.de_ai_applied = True
    art.fact_check_report = fact_res
    await db.commit()
    await db.refresh(art)
    return {
        "article": _serialize_article(art),
        "before_score": h_res["before_score"],
        "after_score": h_res["after_score"],
        "cliches_cleaned": h_res["cliches_cleaned"],
        "fact_check_report": fact_res,
    }


# ---------- Auto-Publish Channels (Custom Webhook + WordPress) ----------
@router.get("/channels")
async def list_channels(
    project_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await get_project_or_404(db, user.tenant_id, project_id)
    rows = (
        await db.execute(
            select(PublishChannel)
            .where(PublishChannel.project_id == project_id, PublishChannel.tenant_id == user.tenant_id)
            .order_by(PublishChannel.id.desc())
        )
    ).scalars().all()
    return {"channels": [_serialize_channel(r) for r in rows], "receiver_examples": WEBHOOK_RECEIVER_EXAMPLES}


@router.post("/channels")
async def create_channel(
    project_id: int,
    body: PublishChannelCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await get_project_or_404(db, user.tenant_id, project_id)
    ch = PublishChannel(tenant_id=user.tenant_id, project_id=project_id, **body.model_dump())
    db.add(ch)
    await db.commit()
    await db.refresh(ch)
    return _serialize_channel(ch)


@router.delete("/channels/{channel_id}")
async def delete_channel(
    project_id: int,
    channel_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    ch = (
        await db.execute(
            select(PublishChannel).where(
                PublishChannel.id == channel_id,
                PublishChannel.project_id == project_id,
                PublishChannel.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not ch:
        raise HTTPException(status_code=404, detail="发布通道不存在")
    await db.delete(ch)
    await db.commit()
    return {"ok": True}


@router.post("/channels/{channel_id}/test")
async def test_channel(
    project_id: int,
    channel_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    ch = (
        await db.execute(
            select(PublishChannel).where(
                PublishChannel.id == channel_id,
                PublishChannel.project_id == project_id,
                PublishChannel.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not ch:
        raise HTTPException(status_code=404, detail="发布通道不存在")
    res = await test_publish_channel(ch)
    ch.last_test_status = res["status"]
    ch.last_test_message = res["message"]
    await db.commit()
    return res


@router.post("/articles/{article_id}/publish")
async def publish_article(
    project_id: int,
    article_id: int,
    body: PublishTriggerRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    art = (
        await db.execute(
            select(ContentArticle).where(
                ContentArticle.id == article_id,
                ContentArticle.project_id == project_id,
                ContentArticle.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not art:
        raise HTTPException(status_code=404, detail="文章不存在")
    ch = (
        await db.execute(
            select(PublishChannel).where(
                PublishChannel.id == body.channel_id,
                PublishChannel.project_id == project_id,
                PublishChannel.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not ch:
        raise HTTPException(status_code=404, detail="发布通道不存在")

    proj = await get_project_or_404(db, user.tenant_id, project_id)
    res = await publish_article_to_channel(art, ch, body.publish_status)
    log = PublishLog(
        tenant_id=user.tenant_id,
        article_id=art.id,
        channel_id=ch.id,
        status="success" if res["ok"] else "failed",
        http_status=res["http_status"],
        response_body=res["response_body"],
        remote_url=res["remote_url"],
    )
    db.add(log)
    if res["ok"]:
        art.status = "published"
    await db.commit()

    indexing_results = []
    if res["ok"] and res.get("remote_url"):
        indexing_results = await auto_push_published_url(
            db=db,
            tenant_id=user.tenant_id,
            project=proj,
            remote_url=res["remote_url"],
            trigger_source="publish_hook",
        )
    res["indexing_push"] = indexing_results
    return res

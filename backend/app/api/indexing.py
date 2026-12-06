import secrets
from datetime import datetime, timezone
from urllib.parse import parse_qs, urlparse
from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user, get_project_or_404
from app.core.database import get_db
from app.models.models import IndexingChannelConfig, IndexingPushLog, User
from app.schemas.schemas import (
    IndexingConfigUpdate,
    IndexingPushRequest,
    SitemapDiscoverRequest,
)
from app.services.indexing_pusher import (
    discover_sitemap_urls,
    ensure_indexing_config,
    normalize_site_origin,
    push_urls_for_project,
    verify_indexnow_key_file,
)

router = APIRouter(prefix="/projects/{project_id}/indexing", tags=["搜索引擎收录直推"])


SEARCH_PORTALS = [
    {
        "key": "baidu",
        "name": "百度搜索资源平台",
        "url": "https://ziyuan.baidu.com/",
        "token_url": "https://ziyuan.baidu.com/linksubmit/index",
        "role": "国内传统搜索权重基石 + 百度文心检索池",
        "guide": "免费验证域名 → 左侧「普通收录」→「API提交」→ 复制接口地址中 token= 后面的字符串填入系统，即可一键直推并查看每日配额。",
    },
    {
        "key": "bing",
        "name": "Bing 必应站长工具",
        "url": "https://www.bing.com/webmasters",
        "token_url": "https://www.bing.com/webmasters/about",
        "role": "收录远快于百度，更是众多国内外 AI 联网搜索的底层核心索引",
        "guide": "强烈推荐！将下方 IndexNow 验证文件放到官网根目录即可免 API Key 秒级直推必应；也可在此导入 Sitemap 追踪索引表现。",
    },
]


def _mask_secret(val: str) -> str:
    s = (val or "").strip()
    if not s:
        return ""
    if len(s) <= 6:
        return "*" * len(s)
    return f"{s[:3]}***{s[-3:]}"


def _serialize_config(cfg: IndexingChannelConfig, domain: str):
    origin = normalize_site_origin(cfg.baidu_site_url or domain)
    key = cfg.indexnow_key or ""
    return {
        "id": cfg.id,
        "project_id": cfg.project_id,
        "site_origin": origin,
        "baidu_site_url": cfg.baidu_site_url or origin,
        "has_baidu_token": bool((cfg.baidu_push_token or "").strip()),
        "baidu_token_masked": _mask_secret(cfg.baidu_push_token),
        "baidu_last_remain": cfg.baidu_last_remain,
        "indexnow_enabled": bool(cfg.indexnow_enabled),
        "indexnow_key": key,
        "indexnow_key_filename": f"{key}.txt" if key else "",
        "indexnow_key_url": f"{origin}/{key}.txt" if (origin and key) else "",
        "indexnow_key_verified": bool(cfg.indexnow_key_verified),
        "indexnow_last_checked_at": cfg.indexnow_last_checked_at.isoformat() if cfg.indexnow_last_checked_at else None,
        "has_bing_api_key": bool((cfg.bing_api_key or "").strip()),
        "bing_api_key_masked": _mask_secret(cfg.bing_api_key),
        "sitemap_url": cfg.sitemap_url or (f"{origin}/sitemap.xml" if origin else ""),
        "auto_push_on_publish": bool(cfg.auto_push_on_publish),
    }


def _serialize_log(log: IndexingPushLog):
    return {
        "id": log.id,
        "engine": log.engine,
        "trigger_source": log.trigger_source,
        "urls": log.urls or [],
        "url_count": log.url_count,
        "status": log.status,
        "http_status": log.http_status,
        "remain_quota": log.remain_quota,
        "message": log.message,
        "created_at": log.created_at.isoformat() if log.created_at else None,
    }


@router.get("")
async def get_indexing_center(
    project_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    cfg = await ensure_indexing_config(db, user.tenant_id, proj)
    logs = (
        await db.execute(
            select(IndexingPushLog)
            .where(IndexingPushLog.project_id == proj.id, IndexingPushLog.tenant_id == user.tenant_id)
            .order_by(IndexingPushLog.id.desc())
            .limit(30)
        )
    ).scalars().all()
    return {
        "config": _serialize_config(cfg, proj.domain),
        "portals": SEARCH_PORTALS,
        "logs": [_serialize_log(l) for l in logs],
    }


@router.put("/config")
async def update_indexing_config(
    project_id: int,
    body: IndexingConfigUpdate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    cfg = await ensure_indexing_config(db, user.tenant_id, proj)
    updates = body.model_dump(exclude_none=True)

    if "baidu_site_url" in updates and updates["baidu_site_url"].strip():
        cfg.baidu_site_url = normalize_site_origin(updates["baidu_site_url"])
    if "baidu_push_token" in updates:
        tok = updates["baidu_push_token"].strip()
        if tok and "***" not in tok:
            # Support pasting either raw token or full Baidu API URL (http://data.zz.baidu.com/urls?site=...&token=...)
            if "token=" in tok:
                qs = parse_qs(urlparse(tok).query or tok)
                if qs.get("site") and not (updates.get("baidu_site_url") or "").strip():
                    cfg.baidu_site_url = normalize_site_origin(qs["site"][0])
                if qs.get("token"):
                    tok = qs["token"][0].strip()
            cfg.baidu_push_token = tok
        elif tok == "":
            cfg.baidu_push_token = ""
    if "indexnow_enabled" in updates:
        cfg.indexnow_enabled = bool(updates["indexnow_enabled"])
    if "indexnow_key" in updates and updates["indexnow_key"].strip():
        new_key = updates["indexnow_key"].strip()
        if new_key != cfg.indexnow_key:
            cfg.indexnow_key = new_key
            cfg.indexnow_key_verified = False
    if "bing_api_key" in updates:
        bk = updates["bing_api_key"].strip()
        if bk and "***" not in bk:
            cfg.bing_api_key = bk
        elif bk == "":
            cfg.bing_api_key = ""
    if "sitemap_url" in updates:
        cfg.sitemap_url = updates["sitemap_url"].strip()
    if "auto_push_on_publish" in updates:
        cfg.auto_push_on_publish = bool(updates["auto_push_on_publish"])

    await db.commit()
    await db.refresh(cfg)
    return {"config": _serialize_config(cfg, proj.domain)}


@router.post("/regenerate-key")
async def regenerate_indexnow_key(
    project_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    cfg = await ensure_indexing_config(db, user.tenant_id, proj)
    cfg.indexnow_key = secrets.token_hex(16)
    cfg.indexnow_key_verified = False
    cfg.indexnow_last_checked_at = None
    await db.commit()
    await db.refresh(cfg)
    return {"config": _serialize_config(cfg, proj.domain)}


@router.post("/verify-key")
async def verify_indexnow_key(
    project_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    cfg = await ensure_indexing_config(db, user.tenant_id, proj)
    origin = normalize_site_origin(cfg.baidu_site_url or proj.domain)
    res = await verify_indexnow_key_file(origin, cfg.indexnow_key)
    cfg.indexnow_key_verified = bool(res["verified"])
    cfg.indexnow_last_checked_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(cfg)
    return {**res, "config": _serialize_config(cfg, proj.domain)}


@router.post("/discover-sitemap")
async def discover_sitemap(
    project_id: int,
    body: SitemapDiscoverRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    cfg = await ensure_indexing_config(db, user.tenant_id, proj)
    origin = normalize_site_origin(cfg.baidu_site_url or proj.domain)
    target = (body.sitemap_url or "").strip() or cfg.sitemap_url or f"{origin}/sitemap.xml"
    return await discover_sitemap_urls(target, origin, max_urls=body.max_urls)


@router.post("/push")
async def trigger_indexing_push(
    project_id: int,
    body: IndexingPushRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    results = await push_urls_for_project(
        db=db,
        tenant_id=user.tenant_id,
        project=proj,
        urls=body.urls,
        engines=body.engines,
        trigger_source="manual",
    )
    cfg = await ensure_indexing_config(db, user.tenant_id, proj)
    logs = (
        await db.execute(
            select(IndexingPushLog)
            .where(IndexingPushLog.project_id == proj.id, IndexingPushLog.tenant_id == user.tenant_id)
            .order_by(IndexingPushLog.id.desc())
            .limit(30)
        )
    ).scalars().all()
    return {
        "results": results,
        "config": _serialize_config(cfg, proj.domain),
        "logs": [_serialize_log(l) for l in logs],
    }

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.models import LLMProviderConfig, User
from app.schemas.schemas import ProviderUpdateRequest
from app.services.llm_adapters import test_provider_connection

router = APIRouter(prefix="/providers", tags=["AI引擎配置"])


def _mask_key(key: str) -> str:
    k = (key or "").strip()
    if not k:
        return ""
    if len(k) <= 8:
        return "*" * len(k)
    return k[:4] + "****" + k[-4:]


def _serialize_provider(p: LLMProviderConfig):
    return {
        "id": p.id,
        "provider_key": p.provider_key,
        "display_name": p.display_name,
        "region": p.region,
        "api_base": p.api_base,
        "has_api_key": bool((p.api_key or "").strip()),
        "api_key_masked": _mask_key(p.api_key or ""),
        "model_name": p.model_name,
        "supports_web_search": p.supports_web_search,
        "is_enabled": p.is_enabled,
        "cost_tier": p.cost_tier,
        "apply_url": p.apply_url,
        "notes": p.notes,
        "last_test_status": p.last_test_status,
        "last_test_message": p.last_test_message,
    }


@router.get("")
async def list_providers(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    rows = (
        await db.execute(
            select(LLMProviderConfig)
            .where(LLMProviderConfig.tenant_id == user.tenant_id)
            .order_by(LLMProviderConfig.region.asc(), LLMProviderConfig.id.asc())
        )
    ).scalars().all()
    return [_serialize_provider(r) for r in rows]


@router.put("/{provider_id}")
async def update_provider(
    provider_id: int,
    body: ProviderUpdateRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    prov = (
        await db.execute(
            select(LLMProviderConfig).where(
                LLMProviderConfig.id == provider_id,
                LLMProviderConfig.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not prov:
        raise HTTPException(status_code=404, detail="未找到该 AI 引擎配置")

    data = body.model_dump(exclude_none=True)
    # If api_key is sent as masked placeholder, don't overwrite real key
    if "api_key" in data and "****" in data["api_key"]:
        data.pop("api_key")

    for k, v in data.items():
        setattr(prov, k, v)
    await db.commit()
    await db.refresh(prov)
    return _serialize_provider(prov)


@router.post("/{provider_id}/test")
async def test_provider(
    provider_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    prov = (
        await db.execute(
            select(LLMProviderConfig).where(
                LLMProviderConfig.id == provider_id,
                LLMProviderConfig.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not prov:
        raise HTTPException(status_code=404, detail="未找到该 AI 引擎配置")

    res = await test_provider_connection(prov)
    prov.last_test_status = res["status"]
    prov.last_test_message = res["message"]
    await db.commit()
    return res

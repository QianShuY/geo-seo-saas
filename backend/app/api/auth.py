from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user
from app.core.database import get_db
from app.core.security import create_access_token, get_password_hash, verify_password
from app.models.models import LLMProviderConfig, Project, SubscriptionPlan, Tenant, User
from app.schemas.schemas import LoginRequest, PlanUpgradeRequest, RegisterRequest, WhiteLabelUpdate
from app.services.llm_adapters import DEFAULT_PROVIDERS

router = APIRouter(prefix="/auth", tags=["认证与SaaS底座"])


def _serialize_me(user: User, project_count: int):
    t = user.tenant
    plan = t.plan
    return {
        "user": {
            "id": user.id,
            "email": user.email,
            "name": user.name,
            "role": user.role,
        },
        "tenant": {
            "id": t.id,
            "name": t.name,
            "plan_code": t.plan_code,
            "plan_name": plan.name if plan else t.plan_code,
            "quotas": {
                "max_projects": plan.max_projects if plan else 5,
                "used_projects": project_count,
                "monthly_probe_quota": plan.monthly_probe_quota if plan else 500,
                "used_probes_month": t.used_probes_month or 0,
                "monthly_content_quota": plan.monthly_content_quota if plan else 50,
                "used_contents_month": t.used_contents_month or 0,
                "monthly_report_quota": plan.monthly_report_quota if plan else 30,
                "used_reports_month": t.used_reports_month or 0,
                "allow_white_label": plan.allow_white_label if plan else True,
                "allow_auto_publish": plan.allow_auto_publish if plan else True,
            },
            "white_label": {
                "wl_brand_name": t.wl_brand_name,
                "wl_slogan": t.wl_slogan,
                "wl_logo_url": t.wl_logo_url,
                "wl_contact_name": t.wl_contact_name,
                "wl_contact_phone": t.wl_contact_phone,
                "wl_contact_wechat": t.wl_contact_wechat,
                "wl_footer_note": t.wl_footer_note,
            },
        },
    }


@router.post("/register")
async def register(body: RegisterRequest, db: AsyncSession = Depends(get_db)):
    exists = (await db.execute(select(User).where(User.email == body.email.strip().lower()))).scalar_one_or_none()
    if exists:
        raise HTTPException(status_code=400, detail="该邮箱已被注册")

    tenant = Tenant(name=body.company_name.strip(), plan_code="pro")
    db.add(tenant)
    await db.flush()

    user = User(
        tenant_id=tenant.id,
        email=body.email.strip().lower(),
        name=body.name.strip(),
        hashed_password=get_password_hash(body.password),
        role="owner",
    )
    db.add(user)

    for cfg in DEFAULT_PROVIDERS:
        db.add(LLMProviderConfig(tenant_id=tenant.id, **cfg))

    await db.commit()
    token = create_access_token({"sub": str(user.id), "tenant_id": tenant.id})
    return {"access_token": token, "token_type": "bearer"}


@router.post("/login")
async def login(body: LoginRequest, db: AsyncSession = Depends(get_db)):
    user = (
        await db.execute(select(User).where(User.email == body.email.strip().lower()))
    ).scalar_one_or_none()
    if not user or not verify_password(body.password, user.hashed_password):
        raise HTTPException(status_code=400, detail="邮箱或密码错误")

    token = create_access_token({"sub": str(user.id), "tenant_id": user.tenant_id})
    return {"access_token": token, "token_type": "bearer"}


@router.get("/me")
async def get_me(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    cnt = (
        await db.execute(select(func.count(Project.id)).where(Project.tenant_id == user.tenant_id))
    ).scalar() or 0
    return _serialize_me(user, cnt)


@router.put("/white-label")
async def update_white_label(
    body: WhiteLabelUpdate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    t = user.tenant
    for field, val in body.model_dump(exclude_none=True).items():
        setattr(t, field, val)
    await db.commit()
    return {"ok": True, "message": "地推白标配置已保存"}


@router.get("/plans")
async def list_plans(db: AsyncSession = Depends(get_db)):
    plans = (await db.execute(select(SubscriptionPlan).order_by(SubscriptionPlan.price_monthly.asc()))).scalars().all()
    return [
        {
            "code": p.code,
            "name": p.name,
            "price_monthly": p.price_monthly,
            "max_projects": p.max_projects,
            "monthly_probe_quota": p.monthly_probe_quota,
            "monthly_content_quota": p.monthly_content_quota,
            "monthly_report_quota": p.monthly_report_quota,
            "allow_white_label": p.allow_white_label,
            "allow_auto_publish": p.allow_auto_publish,
            "description": p.description,
        }
        for p in plans
    ]


@router.post("/plans/switch")
async def switch_plan(
    body: PlanUpgradeRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    plan = (await db.execute(select(SubscriptionPlan).where(SubscriptionPlan.code == body.plan_code))).scalar_one_or_none()
    if not plan:
        raise HTTPException(status_code=404, detail="套餐不存在")
    user.tenant.plan_code = plan.code
    await db.commit()
    return {"ok": True, "message": f"已切换至「{plan.name}」"}

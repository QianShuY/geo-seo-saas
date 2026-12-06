"""
星枢 GEO 后端服务主入口（FastAPI 启动文件）

你可以把这个文件理解成“总控室”，负责 4 件事：
1. 启动时初始化数据库表结构、清理上次异常中断的后台任务、写入初始演示数据；
2. 注册定时调度器（APScheduler），每 6 小时自动巡检：托管项目 GEO 循环 + 外发文章收录核验；
3. 把各个业务模块的接口路由（/api/v1/geo、/api/v1/citations 等）统一挂载到 FastAPI 应用上；
4. 提供健康检查 /health 和 Chrome 一键同步插件的动态打包下载接口。
"""

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
import io
from pathlib import Path
import zipfile
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from app.api import auth, autopilot, citations, content, diagnosis, geo, indexing, jobs, projects, providers, seo
from app.core.config import settings
from app.core.database import AsyncSessionLocal, init_db
from app.models.models import AutopilotRunLog, CitationSource, Project
from app.services.attribution_service import verify_citation_record
from app.services.autogeo_agent import run_autopilot_agent_cycle
from app.services.job_runner import mark_stale_running_jobs
from app.services.seed import ensure_seed_data

# 全局异步定时任务调度器（后台悄悄跑定时巡检，不阻塞前端访问）
scheduler = AsyncIOScheduler()


async def scheduled_autopilot_sweep():
    """定时任务 1：每 6 小时扫描开启了「AI 自动托管」的项目，到期的自动跑一轮 GEO 探测与反击闭环。"""
    # 定时任务不在网页请求里，需要自己手动开一个数据库会话（AsyncSessionLocal）
    async with AsyncSessionLocal() as db:
        rows = (
            await db.execute(
                select(Project)
                .options(selectinload(Project.tenant))  # 顺便把项目所属租户一起查出来
                .where(Project.autopilot_enabled == True)  # noqa: E712
            )
        ).scalars().all()
        now = datetime.now(timezone.utc)
        for proj in rows:
            # 查一下该项目最近一次托管运行记录，判断是否已经达到间隔天数（默认 7 天）
            last_log = (
                await db.execute(
                    select(AutopilotRunLog)
                    .where(AutopilotRunLog.project_id == proj.id)
                    .order_by(AutopilotRunLog.created_at.desc())
                    .limit(1)
                )
            ).scalar_one_or_none()
            interval = max(1, proj.autopilot_interval_days or 7)
            due = (
                last_log is None
                or not last_log.created_at
                or (now - last_log.created_at.replace(tzinfo=timezone.utc)) >= timedelta(days=interval)
            )
            if due and proj.tenant:
                try:
                    await run_autopilot_agent_cycle(
                        db=db,
                        tenant=proj.tenant,
                        project=proj,
                        trigger_type="scheduled",
                        force_demo=False,
                        max_counter_articles=1,
                    )
                except Exception:
                    # 单个项目失败不影响其他项目继续巡检
                    pass


async def scheduled_citation_index_sweep():
    """定时任务 2：每 6 小时巡检填了外发 URL 的外部信源，自动复查百度/Bing 收录与 AI 引用。
    - 尚未收录的链接：每 24 小时自动复查一次；
    - 已经收录的链接：每 72 小时复查一次；
    - 每次巡检最多查 20 条，且每条间隔 1.5 秒，礼貌限频防触发搜索引擎风控。
    """
    async with AsyncSessionLocal() as db:
        rows = (
            await db.execute(
                select(CitationSource).where(CitationSource.url != "")
            )
        ).scalars().all()
        now = datetime.now(timezone.utc)
        proj_cache = {}  # 小缓存：同一个项目的多个链接不用重复查 Project 表
        checked_in_sweep = 0
        for item in rows:
            if not (item.url or "").strip():
                continue
            last_chk = item.last_checked_at
            if last_chk and last_chk.tzinfo is None:
                last_chk = last_chk.replace(tzinfo=timezone.utc)
            # 冷却时间：已收录 72h，未收录 24h
            cooldown_hours = 72 if item.is_indexed_search else 24
            due = last_chk is None or (now - last_chk) >= timedelta(hours=cooldown_hours)
            if not due:
                continue
            proj = proj_cache.get(item.project_id)
            if proj is None:
                proj = (await db.execute(select(Project).where(Project.id == item.project_id))).scalar_one_or_none()
                if proj:
                    proj_cache[item.project_id] = proj
            if not proj:
                continue
            try:
                await verify_citation_record(db, proj, item)
                checked_in_sweep += 1
                await asyncio.sleep(1.5)  # 礼貌间隔 1.5 秒
            except Exception:
                pass
            if checked_in_sweep >= 20:
                break


@asynccontextmanager
async def lifespan(app: FastAPI):
    """FastAPI 生命周期钩子：yield 之前在服务启动时跑一次，yield 之后在服务关闭时跑一次。"""
    await init_db()                 # 1. 自动建表 + 无损补齐新增字段
    await mark_stale_running_jobs() # 2. 把上次重启时卡在 running 的后台任务标为失败
    async with AsyncSessionLocal() as db:
        await ensure_seed_data(db)  # 3. 首次启动写入默认套餐与演示账号（已有数据不会覆盖）
    if not scheduler.running:
        # 4. 启动两大定时巡检任务
        scheduler.add_job(scheduled_autopilot_sweep, "interval", hours=6, id="geo_autopilot_sweep", replace_existing=True)
        scheduler.add_job(scheduled_citation_index_sweep, "interval", hours=6, id="citation_index_sweep", replace_existing=True)
        scheduler.start()
    yield
    # 服务退出时优雅关闭调度器
    if scheduler.running:
        scheduler.shutdown(wait=False)


app = FastAPI(
    title=settings.APP_NAME,
    version="2.0.0",
    description="多租户商业化 SEO + GEO 智能增长 SaaS 后端服务（v2.0 融合 AutoGEO、LLM裁判、去AI味降痕与AI自动托管）",
    lifespan=lifespan,
)

# 允许跨域请求（CORS），让前端 :3000 可以顺畅调用后端 :8000 的接口
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 统一挂载 11 个业务模块的路由（所有业务 API 都以 /api/v1 开头）
API_PREFIX = "/api/v1"
app.include_router(auth.router, prefix=API_PREFIX)       # 登录、注册、当前用户信息
app.include_router(providers.router, prefix=API_PREFIX)  # 大模型厂商 API Key 配置
app.include_router(projects.router, prefix=API_PREFIX)   # 项目与品牌知识库管理
app.include_router(geo.router, prefix=API_PREFIX)        # GEO 探测、词库、热词挖掘、信源盘点
app.include_router(seo.router, prefix=API_PREFIX)        # 官网 SEO 与 AI 就绪度体检
app.include_router(diagnosis.router, prefix=API_PREFIX)  # 获客诊断与可分享白皮书报告
app.include_router(content.router, prefix=API_PREFIX)    # 官网内容工坊、发布渠道
app.include_router(citations.router, prefix=API_PREFIX)  # 外部信源矩阵、自动核验、效果归因
app.include_router(autopilot.router, prefix=API_PREFIX)  # AI 自动托管与竞品拆解
app.include_router(indexing.router, prefix=API_PREFIX)   # 百度普通收录 / IndexNow 推送
app.include_router(jobs.router, prefix=API_PREFIX)       # 全局异步长任务进度查询


@app.get("/health")
async def health():
    """健康检查接口：用于确认后端服务是否正常存活。"""
    return {"status": "ok", "version": "2.0.0", "app": settings.APP_NAME, "env": settings.APP_ENV}


@app.get(f"{API_PREFIX}/extension/xingshu-sync.zip")
async def download_chrome_extension_zip():
    """在内存里把 chrome-extension 目录实时打成 zip 包返回给浏览器下载（不产生临时文件）。"""
    ext_dir = Path(__file__).resolve().parents[2] / "chrome-extension"
    if not ext_dir.exists() or not (ext_dir / "manifest.json").exists():
        raise HTTPException(status_code=404, detail="同步插件目录不存在")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for file_path in sorted(ext_dir.rglob("*")):
            if file_path.is_file():
                arcname = Path("xingshu-sync-extension") / file_path.relative_to(ext_dir)
                zf.write(file_path, arcname.as_posix())
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="xingshu-sync-extension.zip"'},
    )

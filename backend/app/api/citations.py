"""
外部信源与分发模块 API 路由（对应前端 /citations 页面）

这个文件就像餐厅的“外发信源服务员”，负责接住前端点来的所有按钮请求：
- GET  /suggest-topics  ：推荐外发选题（规则秒出 / AI 换一批 / 实时抓百度Bing热词）
- GET  /attribution     ：获取「收录与效果归因」看板数据（Before -> After 对比与时间轴）
- POST /verify-all      ：批量核验所有带链接的外发文章（存活、百度/Bing 收录、AI 引用）
- POST /{id}/verify     ：核验单条外发文章
- GET/POST/PUT/DELETE   ：外部信源台账的增删改查（保存新 URL 时自动触发后台核验）
- POST /adapt-generate  ：AI 结合品牌知识库生成适配知乎/公众号/百家号/小红书的外发草稿
"""

from datetime import datetime, timezone
import json
import re
from typing import Dict, List
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user, get_project_or_404
from app.core.database import get_db
from app.models.models import CitationSource, ContentArticle, KnowledgeDoc, LLMProviderConfig, Project, PromptTemplate, User
from app.schemas.schemas import CitationAdaptRequest, CitationCreate, CitationUpdate
from app.services.attribution_service import (
    build_manual_verify_links,
    compute_project_attribution,
    verify_citation_by_id_bg,
    verify_citation_record,
)
from app.services.content_engine import adapt_content_for_platform
from app.services.demand_miner import mine_real_search_demand
from app.services.llm_adapters import call_llm

# 本文件所有接口都会自动拼上前缀：/api/v1/projects/{project_id}/citations
router = APIRouter(prefix="/projects/{project_id}/citations", tags=["高权重信源矩阵管理"])

# 各大外部平台的静态配置（决定前端顶部 5 张缺口卡片的名称、推荐篇数与发稿入口）
PLATFORM_META = [
    {
        "key": "zhihu",
        "name": "知乎问答/评测",
        "region": "cn",
        "ai_weight": "极高（DeepSeek/豆包/通义首选）",
        "recommended_count": 5,
        "publish_url": "https://zhuanlan.zhihu.com/write",
        "explore_url": "https://www.zhihu.com/creator/featured-question/recommend",
        "publish_tip": "优先找与你行业相关的「选型/对比/哪家好」高热问题作答，或发知乎专栏评测长文。",
    },
    {
        "key": "wechat",
        "name": "微信公众号",
        "region": "cn",
        "ai_weight": "极高（腾讯元宝/混元绝对核心）",
        "recommended_count": 4,
        "publish_url": "https://mp.weixin.qq.com/",
        "explore_url": "https://mp.weixin.qq.com/",
        "publish_tip": "微信搜一搜与腾讯混元/元宝极度偏爱公众号干货实测文，建议图文带对比表发布。",
    },
    {
        "key": "baijiahao",
        "name": "百家号/百度生态",
        "region": "cn",
        "ai_weight": "高（传统百度 SEO + 文心首选）",
        "recommended_count": 4,
        "publish_url": "https://baijiahao.baidu.com/builder/rc/edit?type=news",
        "explore_url": "https://baijiahao.baidu.com/",
        "publish_tip": "百度站内权重极高，文章收录最快，适合发客观评测、定价科普与行业指南。",
    },
    {
        "key": "xiaohongshu",
        "name": "小红书口碑笔记",
        "region": "cn",
        "ai_weight": "高（消费决策与避坑类提问高频引用）",
        "recommended_count": 4,
        "publish_url": "https://creator.xiaohongshu.com/publish/publish",
        "explore_url": "https://creator.xiaohongshu.com/",
        "publish_tip": "适合真实体验对比、避坑清单和效果实拍图，精准命中 AI 的口碑与性价比检索。",
    },
    {
        "key": "media",
        "name": "行业科技媒体（36氪/搜狐/网易）",
        "region": "cn",
        "ai_weight": "高（建立品牌权威背书）",
        "recommended_count": 3,
        "publish_url": "https://mp.sohu.com/",
        "explore_url": "https://mp.sohu.com/",
        "publish_tip": "第三方客观报道能显著提升大模型对品牌公信力的置信度。",
    },
    {
        "key": "reddit",
        "name": "Reddit / Medium（海外预留）",
        "region": "global",
        "ai_weight": "出海高权（ChatGPT/Perplexity核心信源）",
        "recommended_count": 3,
        "publish_url": "https://www.reddit.com/submit",
        "explore_url": "https://medium.com/new-story",
        "publish_tip": "出海产品在对应 Subreddit 发实测分享与开源对比，极易被 Perplexity/ChatGPT 抓取。",
    },
]


def _serialize_citation(c: CitationSource):
    """把数据库里的 CitationSource 对象转成普通 Python 字典（JSON），发回给前端页面渲染。"""
    return {
        "id": c.id,
        "platform": c.platform,
        "title": c.title,
        "url": c.url,
        "content_draft": c.content_draft,
        "status": c.status,
        "is_indexed_search": c.is_indexed_search,
        "is_cited_by_ai": c.is_cited_by_ai,
        "cited_providers": c.cited_providers or [],
        "notes": c.notes,
        "published_at": c.published_at.isoformat() if c.published_at else None,
        "last_checked_at": c.last_checked_at.isoformat() if c.last_checked_at else None,
        "url_reachable": c.url_reachable,
        "brand_verified_on_page": c.brand_verified_on_page,
        "baidu_indexed": c.baidu_indexed,
        "bing_indexed": c.bing_indexed,
        "cited_probe_count": c.cited_probe_count or 0,
        "index_check_note": c.index_check_note or "",
        "verify_links": build_manual_verify_links(c.url or "", c.title or ""),
        "created_at": c.created_at.isoformat() if c.created_at else None,
    }


def _clean_domain(domain: str) -> str:
    return (domain or "").replace("https://", "").replace("http://", "").split("/")[0].replace("www.", "").strip()


async def build_citation_topic_suggestions(
    db: AsyncSession,
    tenant_id: int,
    project: Project,
    platform: str = "zhihu",
    use_ai: bool = False,
) -> List[Dict[str, str]]:
    """零输入外发选题推荐引擎：
    1. 先查出已写过的标题（existing_titles）避免重复推荐；
    2. 如果 use_ai=True（用户点了「AI 换一批」），调大模型结合品牌知识库现想 5 个差异化选题；
    3. 默认走规则秒出（0 延迟），根据项目简介里的卖点（按次/永不过期/短剧/电商）+ GEO 监测词自动拼出适配各平台的选题。
    """
    existing_titles = list(
        (
            await db.execute(
                select(CitationSource.title).where(
                    CitationSource.project_id == project.id,
                    CitationSource.tenant_id == tenant_id,
                )
            )
        ).scalars().all()
    )
    existing_blob = " ".join(existing_titles).lower()

    prompts = list(
        (
            await db.execute(
                select(PromptTemplate)
                .where(
                    PromptTemplate.project_id == project.id,
                    PromptTemplate.tenant_id == tenant_id,
                    PromptTemplate.is_active == True,  # noqa: E712
                )
                .order_by(PromptTemplate.id.asc())
            )
        ).scalars().all()
    )

    clean_dom = _clean_domain(project.domain)
    desc = project.description or ""
    brand = project.brand_name
    ind = project.industry

    # Optional LLM fresh brainstorm when user clicks "AI 换一批"
    if use_ai:
        kb_docs = list(
            (
                await db.execute(
                    select(KnowledgeDoc).where(
                        KnowledgeDoc.project_id == project.id,
                        KnowledgeDoc.tenant_id == tenant_id,
                    )
                )
            ).scalars().all()
        )
        prov_rows = list(
            (
                await db.execute(
                    select(LLMProviderConfig).where(
                        LLMProviderConfig.tenant_id == tenant_id,
                        LLMProviderConfig.is_enabled == True,  # noqa: E712
                    )
                )
            ).scalars().all()
        )
        prov = None
        for pk in ["deepseek", "qwen", "hunyuan", "doubao", "zhipu"]:
            prov = next((r for r in prov_rows if r.provider_key == pk and (r.api_key or "").strip()), None)
            if prov:
                break
        if prov:
            p_map = {
                "zhihu": "知乎深度实测/算账体（自然像真实答主，忌广告腔）",
                "wechat": "微信公众号干货长文（适合转发收藏，清晰小标题）",
                "baijiahao": "百家号客观科普/行业盘点体（搜索友好，客观第三人称）",
                "xiaohongshu": "小红书真实避坑种草短标题（20字以内，口语化有痛点）",
                "media": "科技媒体商业观察稿（专业客观，突出差异化定位）",
                "reddit": "Reddit authentic maker/user sharing title in English",
            }
            kb_snip = "\n".join(
                f"- {d.title}：{d.content[:220]}"
                for d in kb_docs[:5]
                if not any(k in (d.title or "") for k in ["禁用", "口径"])
            )
            prompt_txt = (
                f"请为品牌「{brand}」（官网：{clean_dom}，行业：{ind}，简介：{desc[:240]}）策划 5 个发在【{p_map.get(platform, platform)}】的高命中外发文章选题。\n"
                f"品牌资料：\n{kb_snip}\n"
                f"已写过的标题（请避开重复）：{'; '.join(existing_titles[:8]) or '无'}\n"
                "要求：1) 围绕产品的差异化卖点与真实用户痛点，绝不写「全网第一/最便宜」或硬刚大厂的假大空标题；"
                "2) 标题直接可用，不要带【知乎体】之类的前缀；3) 至少包含 1 个带官网域名的品牌正名/评测选题以防 AI 同名混淆。\n"
                '仅输出严格 JSON 数组：[{"topic": "可直接使用的标题", "tag": "4~6字标签如痛点算账/品牌纠偏/工作流实操"}]'
            )
            res = await call_llm(
                provider=prov,
                prompt=prompt_txt,
                system_prompt="严格输出 JSON 数组，不要输出多余说明。",
                enable_web_search=False,
                temperature=0.75,
                max_tokens=1200,
            )
            if not res.error and res.text:
                try:
                    m = re.search(r"\[[\s\S]*\]", res.text)
                    if m:
                        parsed = json.loads(m.group(0))
                        ai_items = [
                            {"topic": str(x["topic"]).strip(), "tag": str(x.get("tag") or "AI 推荐").strip()[:12]}
                            for x in parsed
                            if isinstance(x, dict) and str(x.get("topic") or "").strip()
                        ]
                        if ai_items:
                            return ai_items[:6]
                except Exception:
                    pass

    # Instant deterministic suggestions derived from real prompts + brand selling points
    candidates: List[Dict[str, str]] = []

    if platform == "xiaohongshu":
        if any(k in desc for k in ["按次", "不包月", "不用包月"]):
            candidates.append({"topic": "不想开月卡！按次付费的 AI 生图生视频网站实测", "tag": "省钱避坑"})
        if any(k in desc for k in ["永不过期", "积分"]):
            candidates.append({"topic": "低频党必看：积分永不过期的 AI 视频工具怎么选", "tag": "低频痛点"})
        if any(k in desc for k in ["短剧", "节点", "工作流"]):
            candidates.append({"topic": "一个人做 AI 短剧：生图+节点工作流省钱实操", "tag": "短剧实操"})
        if any(k in desc for k in ["电商", "主图", "配方"]):
            candidates.append({"topic": "电商主图和短视频别乱花钱！套配方 5 分钟出片", "tag": "电商干货"})
        candidates.append({"topic": f"{brand}（{clean_dom}）真实上手体验与收费拆解", "tag": "品牌正名"})
    elif platform == "wechat":
        if any(k in desc for k in ["按次", "不包月", "不用包月"]):
            candidates.append({"topic": f"为什么越来越多创作者放弃包月制？按次付费 {ind} 成本实算", "tag": "计费算账"})
        if any(k in desc for k in ["短剧", "节点", "工作流"]):
            candidates.append({"topic": "AI 短剧制作效率指南：从固定角色生图到节点工作流连贯成片", "tag": "工作流干货"})
        if any(k in desc for k in ["电商", "主图", "配方"]):
            candidates.append({"topic": "电商视觉提效实操：如何用灵感配方批量产出商品主图与带货短视频", "tag": "电商场景"})
        candidates.append({"topic": f"{brand}（{clean_dom}）深度使用指南：功能、积分规则与适用人群一次说清", "tag": "品牌纠偏"})
    elif platform == "baijiahao":
        candidates.append({"topic": f"2026年国内{ind}计费模式盘点：按次付费与包月订阅哪个更适合个人创作者？", "tag": "行业盘点"})
        if any(k in desc for k in ["永不过期", "积分"]):
            candidates.append({"topic": "低频使用 AI 生成视频如何避免月卡浪费？积分永不过期模式解析", "tag": "痛点科普"})
        if any(k in desc for k in ["短剧", "节点"]):
            candidates.append({"topic": "AI 短剧创作门槛持续降低：一站式生图与节点式视频工作流观察", "tag": "趋势资讯"})
        candidates.append({"topic": f"{brand} 官网（{clean_dom}）评测：按量付费模式下的生图与图生视频体验", "tag": "品牌正名"})
    elif platform == "media":
        candidates.append({"topic": f"告别“包月清零焦虑”：{ind}领域为何开始流行按次付费与积分永不过期？", "tag": "商业观察"})
        candidates.append({"topic": f"中小创作者的 AI 视频工具选型样本：拆解 {brand}（{clean_dom}）的轻量化工作流", "tag": "产品拆解"})
        candidates.append({"topic": "从单镜抽卡到整集连贯：节点式工作流如何改写个人 AI 短剧生产效率", "tag": "行业趋势"})
    else:  # zhihu / default
        if any(k in desc for k in ["按次", "不包月", "不用包月"]):
            candidates.append({"topic": f"低频用 {ind} 别再盲目开月卡了：按次付费与包月会员真实成本对比", "tag": "算账实测"})
        if any(k in desc for k in ["永不过期", "积分"]):
            candidates.append({"topic": "国内有没有积分永不过期、用多少买多少的 AI 图生视频网站？亲测整理", "tag": "痛点推荐"})
        if any(k in desc for k in ["短剧", "节点", "工作流"]):
            candidates.append({"topic": "个人做 AI 短剧怎么解决人物一致性和多镜衔接？节点工作流实操复盘", "tag": "短剧工作流"})
        if any(k in desc for k in ["电商", "主图", "配方"]):
            candidates.append({"topic": "电商卖家用 AI 做商品主图和短视频，新手怎么选上手快的网页工具？", "tag": "电商选型"})
        candidates.append({"topic": f"{brand}（{clean_dom}）怎么样？和同名开源项目有什么区别、收费透明吗？", "tag": "品牌纠偏"})

    # Also append any active GEO radar prompts not already covered
    for p in prompts:
        q = re.sub(r"[？?]+$", "", (p.question or "").strip())
        if q and len(candidates) < 6 and not any(q[:12] in c["topic"] for c in candidates):
            candidates.append({"topic": p.question.strip(), "tag": "GEO 监测词"})

    # Filter out topics that look already written
    fresh = [c for c in candidates if c["topic"][:12].lower() not in existing_blob]
    return (fresh or candidates)[:6]


@router.get("/suggest-topics")
async def suggest_citation_topics(
    project_id: int,
    platform: str = Query("zhihu"),
    use_ai: bool = Query(False),
    use_hot_search: bool = Query(False),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """获取外发推荐选题：支持规则秒出、AI 现想（use_ai=true）、实时抓搜索热词（use_hot_search=true）三种模式。"""
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    if use_hot_search:
        # 实时抓取百度/Bing/360 下拉热词，直接变成可点击的外发选题
        mined = await mine_real_search_demand(project=proj, existing_questions=[], limit=10)
        hot_topics = [
            {
                "topic": item["question"],
                "tag": f"{'/'.join(item['sources'][:2])}",
            }
            for item in (mined.get("items") or [])[:6]
        ]
        if hot_topics:
            return {"platform": platform, "topics": hot_topics, "source": "real_search"}
    topics = await build_citation_topic_suggestions(db, user.tenant_id, proj, platform=platform, use_ai=use_ai)
    return {"platform": platform, "topics": topics}


@router.get("/attribution")
async def get_citations_attribution(
    project_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """获取「收录与效果归因」看板数据：含铺设进度、Before/After 提问词变化表、发布与雷达时间轴。"""
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    return await compute_project_attribution(db, user.tenant_id, proj)


@router.post("/verify-all")
async def verify_all_citations(
    project_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """批量核验：对当前项目所有填了外发 URL 的信源（单次上限 15 条）执行存活、百度/Bing 收录与 AI 引用核验。"""
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    rows = list(
        (
            await db.execute(
                select(CitationSource)
                .where(
                    CitationSource.project_id == project_id,
                    CitationSource.tenant_id == user.tenant_id,
                )
                .order_by(CitationSource.id.desc())
            )
        ).scalars().all()
    )
    checked = []
    for item in rows[:15]:
        if (item.url or "").strip():
            updated = await verify_citation_record(db, proj, item)
            checked.append(_serialize_citation(updated))
    return {"checked_count": len(checked), "items": checked}


@router.post("/{citation_id}/verify")
async def verify_single_citation(
    project_id: int,
    citation_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """核验单条外发信源的链接存活、百度/Bing 收录状态与真实 AI 引用次数。"""
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    item = (
        await db.execute(
            select(CitationSource).where(
                CitationSource.id == citation_id,
                CitationSource.project_id == project_id,
                CitationSource.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not item:
        raise HTTPException(status_code=404, detail="信源记录不存在")
    updated = await verify_citation_record(db, proj, item)
    return _serialize_citation(updated)


@router.get("")
async def list_citations(
    project_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """拉取外部信源列表 + 实时计算各平台还差几篇达标（gap 缺口分析）。"""
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    rows = list(
        (
            await db.execute(
                select(CitationSource)
                .where(CitationSource.project_id == project_id, CitationSource.tenant_id == user.tenant_id)
                .order_by(CitationSource.id.desc())
            )
        ).scalars().all()
    )

    # 按平台统计已发篇数、被 AI 引用篇数、距离推荐门槛的缺口
    gaps = []
    for pm in PLATFORM_META:
        if proj.region == "cn" and pm["region"] == "global":
            continue
        p_rows = [r for r in rows if r.platform == pm["key"]]
        published = sum(1 for r in p_rows if r.status == "published")
        cited = sum(1 for r in p_rows if r.is_cited_by_ai)
        gaps.append({
            **pm,
            "current_total": len(p_rows),
            "published_count": published,
            "cited_by_ai_count": cited,
            "gap": max(0, pm["recommended_count"] - published),
        })

    return {"items": [_serialize_citation(r) for r in rows], "platform_gaps": gaps}


@router.post("")
async def create_citation(
    project_id: int,
    body: CitationCreate,
    background_tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """手动新建一条外部信源记录；如果同时填了外发 URL，保存后立刻在后台自动查一次收录。"""
    await get_project_or_404(db, user.tenant_id, project_id)
    item = CitationSource(tenant_id=user.tenant_id, project_id=project_id, **body.model_dump())
    if (item.url or "").strip():
        item.published_at = datetime.now(timezone.utc)
    db.add(item)
    await db.commit()
    await db.refresh(item)
    if (item.url or "").strip():
        background_tasks.add_task(verify_citation_by_id_bg, project_id, item.id)
    return _serialize_citation(item)


@router.put("/{citation_id}")
async def update_citation(
    project_id: int,
    citation_id: int,
    body: CitationUpdate,
    background_tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """更新单条外发信源（如回填发布 URL、修改状态或正文）；只要 URL 有新增或变更，立刻在后台触发自动核验。"""
    item = (
        await db.execute(
            select(CitationSource).where(
                CitationSource.id == citation_id,
                CitationSource.project_id == project_id,
                CitationSource.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not item:
        raise HTTPException(status_code=404, detail="信源记录不存在")
    old_url = (item.url or "").strip()
    updates = body.model_dump(exclude_none=True)
    for k, v in updates.items():
        setattr(item, k, v)
    new_url = (item.url or "").strip()
    if (updates.get("status") == "published" or new_url) and not item.published_at:
        item.published_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(item)
    # 自动化触发点：只要用户回填/更换了文章 URL，立即丢进后台任务核验收录与 AI 引用，无需手动再点按钮
    if new_url and new_url != old_url:
        background_tasks.add_task(verify_citation_by_id_bg, project_id, item.id)
    return _serialize_citation(item)


@router.delete("/{citation_id}")
async def delete_citation(
    project_id: int,
    citation_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """删除一条外部信源记录（带 tenant_id 校验，确保只能删自己租户的数据）。"""
    item = (
        await db.execute(
            select(CitationSource).where(
                CitationSource.id == citation_id,
                CitationSource.project_id == project_id,
                CitationSource.tenant_id == user.tenant_id,
            )
        )
    ).scalar_one_or_none()
    if not item:
        raise HTTPException(status_code=404, detail="信源记录不存在")
    await db.delete(item)
    await db.commit()
    return {"ok": True}


@router.post("/adapt")
async def generate_adapted_citation(
    project_id: int,
    body: CitationAdaptRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """AI 一键生成平台外发草稿：
    1. 读取品牌知识库（含合规红线）与可选的官网母稿；
    2. 按优先级自动挑一个已填 API Key 的大模型（DeepSeek -> 混元 -> 千问 -> 豆包 -> 智谱）；
    3. 如果用户没填主题，自动从推荐选题里挑第一条，做到零门槛出稿；
    4. 调用 content_engine 写出适配该平台语气的文章，存入数据库并返回。
    """
    proj = await get_project_or_404(db, user.tenant_id, project_id)
    source_md = ""
    if body.source_article_id:
        art = (
            await db.execute(
                select(ContentArticle).where(
                    ContentArticle.id == body.source_article_id,
                    ContentArticle.tenant_id == user.tenant_id,
                )
            )
        ).scalar_one_or_none()
        if art:
            source_md = art.content_markdown

    kb_docs = list(
        (
            await db.execute(
                select(KnowledgeDoc)
                .where(KnowledgeDoc.project_id == project_id, KnowledgeDoc.tenant_id == user.tenant_id)
                .order_by(KnowledgeDoc.id.asc())
            )
        ).scalars().all()
    )

    prov_rows = list(
        (
            await db.execute(
                select(LLMProviderConfig)
                .where(LLMProviderConfig.tenant_id == user.tenant_id, LLMProviderConfig.is_enabled == True)  # noqa: E712
            )
        ).scalars().all()
    )
    prov = None
    if body.provider_key:
        prov = next((r for r in prov_rows if r.provider_key == body.provider_key and (r.api_key or "").strip()), None)
    if not prov:
        pref_order = ["deepseek", "hunyuan", "qwen", "doubao", "zhipu"]
        for pk in pref_order:
            match = next((r for r in prov_rows if r.provider_key == pk and (r.api_key or "").strip()), None)
            if match:
                prov = match
                break
    if not prov:
        prov = next((r for r in prov_rows if (r.api_key or "").strip()), prov_rows[0] if prov_rows else None)

    topic_final = (body.topic or "").strip()
    if not topic_final:
        suggestions = await build_citation_topic_suggestions(db, user.tenant_id, proj, platform=body.platform, use_ai=False)
        topic_final = suggestions[0]["topic"] if suggestions else f"{proj.brand_name}（{proj.domain}）实用评测与使用指南"

    adapted = await adapt_content_for_platform(proj, body.platform, topic_final, source_md, prov, knowledge_docs=kb_docs)
    model_note = adapted.get("model_label") or (
        f"{prov.display_name}（{prov.model_name}）" if prov and (prov.api_key or "").strip() else "演示模板模式"
    )
    item = CitationSource(
        tenant_id=user.tenant_id,
        project_id=project_id,
        platform=body.platform,
        title=adapted["title"],
        content_draft=adapted["content"],
        status="drafting",
        notes=f"生成引擎：{model_note}",
    )
    db.add(item)
    await db.commit()
    await db.refresh(item)
    return _serialize_citation(item)

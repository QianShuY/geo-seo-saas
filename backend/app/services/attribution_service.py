"""
自动收录核验 & GEO 效果归因引擎

这个文件负责“结果闭环”——回答用户最关心的两个问题：
1. “我发出去的知乎/公众号/百家号文章，到底有没有被百度/Bing 收录、有没有被 AI 真正引用？”
   -> `verify_citation_record`（直连验存活 + 查 Bing/百度收录 + 扫描历史 AI 雷达引用链接）
   -> `sync_project_ai_citations`（每次 GEO 探测结束后自动交叉比对，零额外网络耗时）
   -> `verify_citation_by_id_bg`（用户保存新 URL 后由后台任务立即调用）
2. “我发了这么多内容，AI 推荐率到底有没有涨？”
   -> `compute_project_attribution`（统计铺设进度、每个提问词的首测 vs 最新对比、发布与探测时间轴）
"""

import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote, urlparse
import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.models import (
    CitationSource,
    ContentArticle,
    GeoProbeResult,
    GeoProbeRun,
    Project,
    PromptTemplate,
    PublishLog,
)
from app.services.geo_engine import _clean_domain_root

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
}

# 诚实风控识别词：如果搜索引擎返回了人机验证/安全验证页，绝不强行绕过也不造假，而是如实返回“待人工直达核验”
CAPTCHA_MARKERS = [
    "wappass.baidu.com",
    "百度安全验证",
    "verify.bing.com",
    "captcha",
    "人机验证",
    "安全验证",
    "请完成验证",
    "challenge-platform",
    "cf-browser-verification",
]


def _normalize_url(url: str) -> str:
    """把 URL 归一化成“域名+路径”（去掉 http/https、www. 和末尾斜杠），方便精确比对同一个网页。"""
    raw = (url or "").strip()
    if not raw:
        return ""
    if not raw.startswith("http://") and not raw.startswith("https://"):
        raw = f"https://{raw}"
    try:
        p = urlparse(raw)
        host = (p.netloc or "").lower().replace("www.", "")
        path = (p.path or "").rstrip("/")
        return f"{host}{path}"
    except Exception:
        return raw.lower().rstrip("/")


def _extract_host_and_slug(url: str) -> Tuple[str, str]:
    """把归一化后的 URL 拆成 (主机域名, 路径部分)，例如 ('zhuanlan.zhihu.com', 'p/12345')。"""
    norm = _normalize_url(url)
    if not norm:
        return "", ""
    parts = norm.split("/", 1)
    host = parts[0]
    path = parts[1] if len(parts) > 1 else ""
    return host, path


def build_manual_verify_links(url: str, title: str = "") -> Dict[str, str]:
    """生成百度和 Bing 的一键直达查询链接，方便用户在搜索引擎触发验证码时点一下人工复核。"""
    clean_u = (url or "").strip()
    if not clean_u:
        return {"baidu": "", "bing": ""}
    host, path = _extract_host_and_slug(clean_u)
    q_url = f"{host}/{path}" if path else host
    return {
        "baidu": f"https://www.baidu.com/s?wd={quote(clean_u)}",
        "bing": f"https://cn.bing.com/search?q={quote(f'site:{q_url}')}",
    }


async def _check_url_direct(
    client: httpx.AsyncClient,
    url: str,
    brand_tokens: List[str],
) -> Tuple[Optional[bool], Optional[bool], str]:
    """第 1 项核验：直接访问外发文章链接，检查是否存活（200）以及正文里是否真的带上了品牌名或官网域名。
    返回值三元组：(链接是否存活, 正文是否含品牌/域名, 中文诊断说明)。遇防爬/登录墙时如实返回 None。
    """
    try:
        r = await client.get(url)
        text = r.text or ""
        low = text.lower()
        if r.status_code in (401, 403, 412, 429) or any(m in low for m in CAPTCHA_MARKERS):
            return True, None, f"链接可访问（HTTP {r.status_code}，平台防爬限制未直读正文）"
        if r.status_code >= 400:
            return False, False, f"链接访问失败（HTTP {r.status_code}）"
        if len(text.strip()) < 200:
            return True, None, "链接返回 HTTP 200，但页面为前端动态渲染，未直读到正文"
        matched = any(tok and tok in low for tok in brand_tokens)
        return True, matched, ("链接存活且正文已核实包含品牌/域名" if matched else "链接存活，但正文暂未检出品牌名或官网域名")
    except Exception as e:
        return False, False, f"链接请求异常：{str(e)[:80]}"


async def _check_bing_index(client: httpx.AsyncClient, url: str) -> Tuple[Optional[bool], str]:
    """第 2 项核验：用 `site:链接` 查询 Bing 中文收录状态。严格检查 <li class="b_algo"> 搜索结果块，防误判。"""
    host, path = _extract_host_and_slug(url)
    if not host:
        return None, ""
    query = f"site:{host}/{path}" if path else f"site:{host}"
    try:
        r = await client.get(f"https://cn.bing.com/search?q={quote(query)}")
        body = r.text or ""
        low = body.lower()
        if r.status_code != 200 or any(m in low for m in CAPTCHA_MARKERS):
            return None, "Bing 触发验证（可点直达链接核验）"
        if "没有找到" in body or "there are no results for" in low or "no results found" in low:
            return False, "Bing 暂未收录"
        # 只在真正的搜索结果条目 <li class="b_algo"> 里匹配目标域名和路径，避免把搜索框回显当成已收录
        algo_blocks = re.findall(r'<li class="b_algo"[\s\S]*?</li>', body, re.IGNORECASE)
        if not algo_blocks:
            return False, "Bing 暂未收录"
        target_sig = f"{host}/{path}".lower() if path else host.lower()
        for blk in algo_blocks:
            blk_low = blk.lower()
            if target_sig in blk_low or (host in blk_low and (not path or path.split("/")[-1].lower() in blk_low)):
                return True, "Bing 已确认收录"
        return False, "Bing 暂未收录该具体链接"
    except Exception:
        return None, "Bing 查询超时"


async def _check_baidu_index(client: httpx.AsyncClient, url: str) -> Tuple[Optional[bool], str]:
    """第 3 项核验：查询百度是否已收录该精准 URL。若触发百度安全验证则如实返回 None，绝不绕过验证码。"""
    clean_u = (url or "").strip()
    host, path = _extract_host_and_slug(clean_u)
    if not host:
        return None, ""
    try:
        r = await client.get(f"https://www.baidu.com/s?wd={quote(clean_u)}")
        body = r.text or ""
        low = body.lower()
        if r.status_code != 200 or any(m in low for m in CAPTCHA_MARKERS) or "wappass" in str(r.url).lower():
            return None, "百度触发安全验证（可点直达链接核验）"
        if "没有找到该url" in low or "抱歉没有找到" in body or "很抱歉，没有找到与" in body:
            return False, "百度暂未收录"
        if host in low and (not path or path.split("/")[-1].lower() in low):
            return True, "百度已确认收录"
        return False, "百度暂未检出该链接"
    except Exception:
        return None, "百度查询超时"


async def _match_ai_citations(
    db: AsyncSession,
    tenant_id: int,
    project_id: int,
    target_url: str,
) -> Tuple[int, List[str]]:
    """第 4 项核验：扫描数据库里所有真实的 AI 雷达探测记录（GeoProbeResult.citations），
    统计这篇文章的 URL 实际被 DeepSeek/豆包/千问/混元/智谱 直接引用了多少次、分别被哪些引擎引用。
    """
    target_norm = _normalize_url(target_url)
    if not target_norm:
        return 0, []
    host, path = _extract_host_and_slug(target_url)

    rows = (
        await db.execute(
            select(GeoProbeResult.provider_name, GeoProbeResult.citations).where(
                GeoProbeResult.tenant_id == tenant_id,
                GeoProbeResult.project_id == project_id,
            )
        )
    ).all()

    hit_count = 0
    providers_hit = set()
    for prov_name, cites in rows:
        if not cites:
            continue
        matched_this_row = False
        for c in cites:
            c_url = (c.get("url") or "").strip()
            if not c_url:
                continue
            c_norm = _normalize_url(c_url)
            if c_norm == target_norm:
                matched_this_row = True
                break
            # Also match if same host and exact last path segment (for platforms with minor query/prefix variations)
            c_host, c_path = _extract_host_and_slug(c_url)
            if host and c_host == host and path and c_path:
                last_seg = path.split("/")[-1]
                if len(last_seg) >= 6 and last_seg in c_path:
                    matched_this_row = True
                    break
        if matched_this_row:
            hit_count += 1
            if prov_name:
                providers_hit.add(str(prov_name).split("（")[0].split("·")[0].strip())
    return hit_count, sorted(providers_hit)


async def verify_citation_record(
    db: AsyncSession,
    project: Project,
    citation: CitationSource,
) -> CitationSource:
    """对单条外部信源执行完整的四维自动核验，并把结果写回数据库：
    1) 链接存活与正文品牌/域名核验；
    2) Bing 中文收录查询；
    3) 百度收录查询；
    4) 匹配历史真实 GEO 雷达探测结果，自动点亮「已收录」或「AI 引用」徽章。
    """
    now = datetime.now(timezone.utc)
    url = (citation.url or "").strip()
    if not url:
        citation.last_checked_at = now
        citation.index_check_note = "尚未回填外发后的文章链接（请先保存发布链接后再自动核验）"
        await db.commit()
        await db.refresh(citation)
        return citation

    if not url.startswith("http://") and not url.startswith("https://"):
        url = f"https://{url}"

    brand_tokens = [
        t.strip().lower()
        for t in [project.brand_name, *(project.brand_aliases or []), _clean_domain_root(project.domain or "")]
        if t and len(t.strip()) >= 2
    ]

    async with httpx.AsyncClient(timeout=8.0, follow_redirects=True, headers=HEADERS) as client:
        reachable, brand_ok, direct_note = await _check_url_direct(client, url, brand_tokens)
        bing_ok, bing_note = await _check_bing_index(client, url)
        baidu_ok, baidu_note = await _check_baidu_index(client, url)

    cited_cnt, cited_provs = await _match_ai_citations(db, project.tenant_id, project.id, url)

    citation.last_checked_at = now
    citation.url_reachable = reachable
    citation.brand_verified_on_page = brand_ok
    citation.bing_indexed = bing_ok
    citation.baidu_indexed = baidu_ok
    citation.cited_probe_count = cited_cnt

    if cited_cnt > 0:
        citation.is_cited_by_ai = True
        citation.cited_providers = cited_provs
    if bing_ok is True or baidu_ok is True:
        citation.is_indexed_search = True
    if citation.status != "published" and reachable:
        citation.status = "published"
        if not citation.published_at:
            citation.published_at = now

    notes_parts = [p for p in [direct_note, bing_note, baidu_note] if p]
    if cited_cnt > 0:
        notes_parts.append(f"AI 雷达实测引用 {cited_cnt} 次（{'/'.join(cited_provs)}）")
    else:
        notes_parts.append("AI 雷达暂未检出直接引用该链接")
    citation.index_check_note = "；".join(notes_parts)[:390]

    await db.commit()
    await db.refresh(citation)
    return citation


async def sync_project_ai_citations(
    db: AsyncSession,
    tenant_id: int,
    project_id: int,
) -> int:
    """探测后极速同步（纯查数据库，零外部 HTTP 请求）：
    每次跑完一轮真实 GEO 探测后自动调用，一旦大模型在回答里引用了我们某篇外发链接，
    立刻自动把那条记录标为 `is_cited_by_ai = True` 并更新引用次数和引擎名单。
    """
    rows = list(
        (
            await db.execute(
                select(CitationSource).where(
                    CitationSource.tenant_id == tenant_id,
                    CitationSource.project_id == project_id,
                )
            )
        ).scalars().all()
    )
    updated_count = 0
    for item in rows:
        url = (item.url or "").strip()
        if not url:
            continue
        cited_cnt, cited_provs = await _match_ai_citations(db, tenant_id, project_id, url)
        changed = False
        if cited_cnt != (item.cited_probe_count or 0):
            item.cited_probe_count = cited_cnt
            changed = True
        if cited_cnt > 0:
            if not item.is_cited_by_ai:
                item.is_cited_by_ai = True
                changed = True
            if cited_provs != (item.cited_providers or []):
                item.cited_providers = cited_provs
                changed = True
        if changed:
            updated_count += 1
    if updated_count > 0:
        await db.commit()
    return updated_count


async def verify_citation_by_id_bg(project_id: int, citation_id: int) -> None:
    """后台异步核验入口：用户刚保存完文章 URL 时由 FastAPI BackgroundTasks 触发，
    这里独立开启一个数据库会话去跑核验，避免拖慢用户的保存响应速度。
    """
    from app.core.database import AsyncSessionLocal

    try:
        async with AsyncSessionLocal() as db:
            proj = (await db.execute(select(Project).where(Project.id == project_id))).scalar_one_or_none()
            cit = (
                await db.execute(
                    select(CitationSource).where(
                        CitationSource.id == citation_id,
                        CitationSource.project_id == project_id,
                    )
                )
            ).scalar_one_or_none()
            if proj and cit and (cit.url or "").strip():
                await verify_citation_record(db, proj, cit)
    except Exception:
        pass


async def compute_project_attribution(
    db: AsyncSession,
    tenant_id: int,
    project: Project,
) -> Dict[str, Any]:
    """生成「收录与效果归因」看板所需的全部数据：
    1. summary：外发铺设进度（目标 12 篇）、官网发文数、已收录/已被 AI 引用数、自然可见率 Before -> After；
    2. prompt_lift：逐条提问词对比“首次实测”和“最新实测”的命中率变化，以及两轮之间新发了多少篇文章；
    3. timeline：把官网发文、外部信源上线、AI 雷达实测三条线合并成一根按时间倒序排列的复盘时间轴。
    """
    citations = list(
        (
            await db.execute(
                select(CitationSource)
                .where(CitationSource.project_id == project.id, CitationSource.tenant_id == tenant_id)
                .order_by(CitationSource.created_at.desc())
            )
        ).scalars().all()
    )

    articles = list(
        (
            await db.execute(
                select(ContentArticle)
                .where(ContentArticle.project_id == project.id, ContentArticle.tenant_id == tenant_id)
                .order_by(ContentArticle.created_at.desc())
            )
        ).scalars().all()
    )

    pub_logs = list(
        (
            await db.execute(
                select(PublishLog)
                .where(PublishLog.tenant_id == tenant_id, PublishLog.status == "success")
                .order_by(PublishLog.created_at.desc())
            )
        ).scalars().all()
    )
    article_remote_url: Dict[int, str] = {}
    for pl in pub_logs:
        if pl.article_id not in article_remote_url and pl.remote_url:
            article_remote_url[pl.article_id] = pl.remote_url

    runs = list(
        (
            await db.execute(
                select(GeoProbeRun)
                .where(
                    GeoProbeRun.project_id == project.id,
                    GeoProbeRun.tenant_id == tenant_id,
                    GeoProbeRun.is_demo == False,  # noqa: E712
                )
                .order_by(GeoProbeRun.created_at.asc())
            )
        ).scalars().all()
    )

    prompts = list(
        (
            await db.execute(
                select(PromptTemplate)
                .where(PromptTemplate.project_id == project.id, PromptTemplate.tenant_id == tenant_id)
                .order_by(PromptTemplate.id.asc())
            )
        ).scalars().all()
    )

    run_ids = [r.id for r in runs]
    all_results: List[GeoProbeResult] = []
    if run_ids:
        all_results = list(
            (
                await db.execute(
                    select(GeoProbeResult)
                    .where(GeoProbeResult.run_id.in_(run_ids))
                    .order_by(GeoProbeResult.created_at.asc())
                )
            ).scalars().all()
        )

    # Summary KPIs
    published_citations = [c for c in citations if c.status == "published"]
    published_articles = [a for a in articles if a.status == "published" or a.id in article_remote_url]
    indexed_citations = [c for c in citations if c.is_indexed_search or c.baidu_indexed or c.bing_indexed]
    ai_cited_citations = [c for c in citations if c.is_cited_by_ai or (c.cited_probe_count or 0) > 0]

    baseline_run = runs[0] if runs else None
    latest_run = runs[-1] if runs else None

    baseline_organic = round(float(baseline_run.visibility_rate or 0), 1) if baseline_run else None
    latest_organic = round(float(latest_run.visibility_rate or 0), 1) if latest_run else None
    organic_delta = (
        round(latest_organic - baseline_organic, 1)
        if baseline_organic is not None and latest_organic is not None and len(runs) >= 2
        else None
    )

    def _run_brand_rate(r: Optional[GeoProbeRun]) -> Optional[float]:
        if not r or not (r.branded_probes or 0):
            return None
        return round((r.branded_verified or 0) / r.branded_probes * 100, 1)

    baseline_brand = _run_brand_rate(baseline_run)
    latest_brand = _run_brand_rate(latest_run)
    brand_delta = (
        round(latest_brand - baseline_brand, 1)
        if baseline_brand is not None and latest_brand is not None and len(runs) >= 2
        else None
    )

    # Per-Prompt Before / After Lift
    # Group probe results by question text -> run_id -> list of results
    q_run_map: Dict[str, Dict[int, List[GeoProbeResult]]] = {}
    for res in all_results:
        q = (res.question or "").strip()
        if not q:
            continue
        q_run_map.setdefault(q, {}).setdefault(res.run_id, []).append(res)

    run_time_map = {r.id: r.created_at for r in runs}

    def _summarize_q_run(rows: List[GeoProbeResult]) -> Dict[str, Any]:
        total_r = len(rows) or 1
        verified_r = sum(1 for x in rows if x.verification_status == "verified_match")
        conf_r = sum(1 for x in rows if x.verification_status in ("entity_confusion", "hallucinated"))
        unk_r = sum(1 for x in rows if x.verification_status == "brand_unknown")
        rate = round((verified_r / total_r) * 100, 1)
        if verified_r > 0:
            status = "verified_match"
        elif conf_r > 0:
            status = "entity_confusion"
        elif unk_r > 0:
            status = "brand_unknown"
        else:
            status = "not_mentioned"
        return {"rate": rate, "verified": verified_r, "total": total_r, "status": status}

    prompt_lift: List[Dict[str, Any]] = []
    seen_qs = set()
    ordered_questions = [p.question.strip() for p in prompts if (p.question or "").strip()] + [
        q for q in q_run_map.keys()
    ]
    for q in ordered_questions:
        if q in seen_qs:
            continue
        seen_qs.add(q)
        per_run = q_run_map.get(q)
        if not per_run:
            prompt_lift.append({
                "question": q,
                "runs_tested": 0,
                "before_rate": None,
                "after_rate": None,
                "delta": None,
                "before_status": "untested",
                "after_status": "untested",
                "trend": "untested",
                "published_between": 0,
            })
            continue
        sorted_rids = sorted(per_run.keys(), key=lambda rid: run_time_map.get(rid) or datetime.min.replace(tzinfo=timezone.utc))
        first_rid = sorted_rids[0]
        last_rid = sorted_rids[-1]
        first_s = _summarize_q_run(per_run[first_rid])
        last_s = _summarize_q_run(per_run[last_rid])

        t_start = run_time_map.get(first_rid)
        t_end = run_time_map.get(last_rid)
        pub_between = 0
        if t_start and t_end and first_rid != last_rid:
            pub_between = sum(
                1
                for c in published_citations
                if (c.published_at or c.created_at) and t_start <= (c.published_at or c.created_at) <= t_end
            ) + sum(
                1
                for a in published_articles
                if a.created_at and t_start <= a.created_at <= t_end
            )

        if len(sorted_rids) < 2:
            trend = "single_run"
            delta = None
        elif last_s["rate"] > first_s["rate"]:
            trend = "improved"
            delta = round(last_s["rate"] - first_s["rate"], 1)
        elif last_s["rate"] < first_s["rate"]:
            trend = "regressed"
            delta = round(last_s["rate"] - first_s["rate"], 1)
        else:
            trend = "unchanged"
            delta = 0.0

        prompt_lift.append({
            "question": q,
            "is_branded": any(x.is_branded_query for x in per_run[last_rid]),
            "runs_tested": len(sorted_rids),
            "before_rate": first_s["rate"],
            "after_rate": last_s["rate"],
            "before_verified": first_s["verified"],
            "before_total": first_s["total"],
            "after_verified": last_s["verified"],
            "after_total": last_s["total"],
            "delta": delta,
            "before_status": first_s["status"],
            "after_status": last_s["status"],
            "trend": trend,
            "published_between": pub_between,
        })

    # Unified chronological timeline (newest first, up to 20 milestones)
    timeline: List[Dict[str, Any]] = []
    for r in runs:
        timeline.append({
            "type": "geo_run",
            "date": r.created_at.isoformat() if r.created_at else "",
            "title": f"AI 雷达实测 Run #{r.id}",
            "detail": (
                f"自然推荐率 {r.visibility_rate}%（{r.organic_mentions or 0}/{r.organic_probes or r.total_probes}）"
                + (f" · 品牌认知核验 {r.branded_verified or 0}/{r.branded_probes}" if (r.branded_probes or 0) > 0 else "")
                + (f" · 混淆/幻觉 {r.confusion_count} 条" if (r.confusion_count or 0) > 0 else "")
            ),
            "metric": f"{r.visibility_rate}%",
        })
    for a in published_articles:
        timeline.append({
            "type": "site_article",
            "date": a.created_at.isoformat() if a.created_at else "",
            "title": f"官网发布专栏：《{a.title}》",
            "detail": article_remote_url.get(a.id) or f"状态：{a.status}",
            "url": article_remote_url.get(a.id) or "",
        })
    for c in published_citations:
        dt = c.published_at or c.created_at
        timeline.append({
            "type": "external_citation",
            "date": dt.isoformat() if dt else "",
            "title": f"外部信源上线（{c.platform}）：《{c.title}》",
            "detail": c.index_check_note or (c.url if c.url else "已标记外发（待回填链接）"),
            "url": c.url or "",
            "is_indexed": bool(c.is_indexed_search or c.baidu_indexed or c.bing_indexed),
            "is_cited": bool(c.is_cited_by_ai or (c.cited_probe_count or 0) > 0),
        })

    timeline.sort(key=lambda x: x["date"], reverse=True)

    return {
        "summary": {
            "published_external_count": len(published_citations),
            "total_external_count": len(citations),
            "density_target": 12,
            "published_site_articles": len(published_articles),
            "indexed_external_count": len(indexed_citations),
            "ai_cited_external_count": len(ai_cited_citations),
            "total_real_runs": len(runs),
            "baseline_organic_rate": baseline_organic,
            "latest_organic_rate": latest_organic,
            "organic_delta": organic_delta,
            "baseline_brand_rate": baseline_brand,
            "latest_brand_rate": latest_brand,
            "brand_delta": brand_delta,
        },
        "prompt_lift": prompt_lift,
        "timeline": timeline[:24],
    }

import re
import secrets
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import parse_qs, quote, urlencode, urlparse
import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.models import IndexingChannelConfig, IndexingPushLog, Project


def normalize_site_origin(domain: str) -> str:
    raw = (domain or "").strip()
    if not raw:
        return ""
    if not raw.startswith(("http://", "https://")):
        raw = "https://" + raw
    parsed = urlparse(raw)
    scheme = parsed.scheme or "https"
    netloc = parsed.netloc or parsed.path.split("/")[0]
    return f"{scheme}://{netloc}".rstrip("/")


def extract_host(site_origin: str) -> str:
    parsed = urlparse(normalize_site_origin(site_origin))
    return parsed.netloc


def _clean_urls(urls: List[str], fallback_origin: str = "") -> List[str]:
    cleaned: List[str] = []
    seen = set()
    for u in urls:
        s = (u or "").strip()
        if not s:
            continue
        if not s.startswith(("http://", "https://")):
            if fallback_origin:
                s = f"{fallback_origin.rstrip('/')}/{s.lstrip('/')}"
            else:
                s = "https://" + s
        if s not in seen:
            seen.add(s)
            cleaned.append(s)
    return cleaned


async def ensure_indexing_config(
    db: AsyncSession,
    tenant_id: int,
    project: Project,
) -> IndexingChannelConfig:
    cfg = (
        await db.execute(
            select(IndexingChannelConfig).where(
                IndexingChannelConfig.tenant_id == tenant_id,
                IndexingChannelConfig.project_id == project.id,
            )
        )
    ).scalar_one_or_none()
    if cfg:
        changed = False
        origin = normalize_site_origin(project.domain)
        if not cfg.baidu_site_url and origin:
            cfg.baidu_site_url = origin
            changed = True
        if not cfg.indexnow_key:
            cfg.indexnow_key = secrets.token_hex(16)
            changed = True
        if not cfg.sitemap_url and origin:
            cfg.sitemap_url = f"{origin}/sitemap.xml"
            changed = True
        if changed:
            await db.commit()
            await db.refresh(cfg)
        return cfg

    origin = normalize_site_origin(project.domain)
    cfg = IndexingChannelConfig(
        tenant_id=tenant_id,
        project_id=project.id,
        baidu_site_url=origin,
        baidu_push_token="",
        indexnow_enabled=True,
        indexnow_key=secrets.token_hex(16),
        indexnow_key_verified=False,
        bing_api_key="",
        sitemap_url=f"{origin}/sitemap.xml" if origin else "",
        auto_push_on_publish=True,
    )
    db.add(cfg)
    await db.commit()
    await db.refresh(cfg)
    return cfg


async def verify_indexnow_key_file(site_origin: str, key: str) -> Dict[str, Any]:
    origin = normalize_site_origin(site_origin)
    key = (key or "").strip()
    if not origin or not key:
        return {
            "verified": False,
            "http_status": None,
            "key_url": "",
            "message": "站点域名或 IndexNow 密钥为空，无法校验。",
        }
    key_url = f"{origin}/{key}.txt"
    try:
        headers = {"User-Agent": "Mozilla/5.0 (compatible; XingShuGEO-IndexNow/1.0)"}
        async with httpx.AsyncClient(timeout=12.0, headers=headers, verify=False, follow_redirects=True) as client:
            resp = await client.get(key_url)
            body = (resp.text or "").strip()
            # Guard against SPA catch-all returning index.html with 200 OK
            if resp.status_code == 200 and body == key:
                return {
                    "verified": True,
                    "http_status": 200,
                    "key_url": key_url,
                    "message": "验证通过！IndexNow 密钥文件已在官网根目录生效，现在可向 Bing / AI 搜索秒级推送 URL。",
                }
            if resp.status_code == 200 and ("<html" in body.lower() or "<!doctype" in body.lower()):
                return {
                    "verified": False,
                    "http_status": 200,
                    "key_url": key_url,
                    "message": f"访问 {key_url} 返回了网页 HTML（你的站点可能是前端单页路由兜底），请把 {key}.txt 放入静态公共目录（如 public/ 或 dist/ 根目录）并确保直接返回纯文本密钥。",
                }
            return {
                "verified": False,
                "http_status": resp.status_code,
                "key_url": key_url,
                "message": f"校验未通过（HTTP {resp.status_code}）。请下载下方 {key}.txt 文件上传到官网根目录，确保访问 {key_url} 直接返回密钥文本。",
            }
    except Exception as exc:
        return {
            "verified": False,
            "http_status": None,
            "key_url": key_url,
            "message": f"无法连接到 {key_url}（{type(exc).__name__}: {str(exc)[:120]}）。",
        }


async def discover_sitemap_urls(
    sitemap_url: str,
    site_origin: str,
    max_urls: int = 50,
) -> Dict[str, Any]:
    origin = normalize_site_origin(site_origin)
    target = (sitemap_url or "").strip() or (f"{origin}/sitemap.xml" if origin else "")
    if not target:
        return {"found": False, "sitemap_url": "", "urls": [], "message": "未配置站点域名或 Sitemap 地址。"}

    found_urls: List[str] = []
    seen = set()

    def _add_locs(xml_text: str) -> List[str]:
        return [m.strip() for m in re.findall(r"<loc>\s*(https?://[^<\s]+)\s*</loc>", xml_text, flags=re.IGNORECASE)]

    try:
        headers = {"User-Agent": "Mozilla/5.0 (compatible; XingShuGEO-Sitemap/1.0)"}
        async with httpx.AsyncClient(timeout=15.0, headers=headers, verify=False, follow_redirects=True) as client:
            resp = await client.get(target)
            if resp.status_code >= 400:
                fallback = [f"{origin}/"] if origin else []
                return {
                    "found": False,
                    "sitemap_url": target,
                    "http_status": resp.status_code,
                    "urls": fallback,
                    "message": f"未检测到 {target}（HTTP {resp.status_code}），已为你自动填入官网首页链接，可先推送首页。",
                }

            text = resp.text or ""
            if "<sitemapindex" in text.lower():
                child_sitemaps = _add_locs(text)[:5]
                for child in child_sitemaps:
                    if len(found_urls) >= max_urls:
                        break
                    try:
                        c_resp = await client.get(child)
                        if c_resp.status_code < 400:
                            for loc in _add_locs(c_resp.text or ""):
                                if loc not in seen:
                                    seen.add(loc)
                                    found_urls.append(loc)
                                    if len(found_urls) >= max_urls:
                                        break
                    except Exception:
                        continue
            else:
                for loc in _add_locs(text):
                    if loc not in seen:
                        seen.add(loc)
                        found_urls.append(loc)
                        if len(found_urls) >= max_urls:
                            break

            if not found_urls:
                fallback = [f"{origin}/"] if origin else []
                return {
                    "found": False,
                    "sitemap_url": target,
                    "http_status": resp.status_code,
                    "urls": fallback,
                    "message": f"访问 {target} 未解析到 <loc> 网址节点（可能返回了 HTML 页面或为空），已默认填入官网首页链接。",
                }

            return {
                "found": True,
                "sitemap_url": target,
                "http_status": resp.status_code,
                "urls": found_urls,
                "message": f"成功从 Sitemap 读取到 {len(found_urls)} 条网站链接，可直接一键全量推送！",
            }
    except Exception as exc:
        fallback = [f"{origin}/"] if origin else []
        return {
            "found": False,
            "sitemap_url": target,
            "http_status": None,
            "urls": fallback,
            "message": f"读取 Sitemap 失败（{type(exc).__name__}），已默认填入官网首页链接。",
        }


async def push_to_baidu(site_url: str, token: str, urls: List[str]) -> Dict[str, Any]:
    site = normalize_site_origin(site_url)
    tok = (token or "").strip()
    if not tok:
        return {
            "engine": "baidu",
            "status": "skipped",
            "http_status": None,
            "remain_quota": None,
            "message": "尚未填写百度普通收录 Token（前往 ziyuan.baidu.com → 普通收录 → API提交 获取）。",
            "raw_response": "",
        }
    if not site or not urls:
        return {
            "engine": "baidu",
            "status": "failed",
            "http_status": None,
            "remain_quota": None,
            "message": "缺少站点域名或待推送 URL 列表。",
            "raw_response": "",
        }

    # Baidu API rejects percent-encoded `https%3A%2F%2F` in `site=` with 400 "site init fail".
    # Keep `site` unencoded exactly as shown in ziyuan.baidu.com.
    if "token=" in tok:
        parsed_q = parse_qs(urlparse(tok).query or tok)
        if parsed_q.get("token"):
            tok = parsed_q["token"][0].strip()
    endpoint = f"http://data.zz.baidu.com/urls?site={site}&token={quote(tok, safe='')}"
    payload = "\n".join(urls)
    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(
                endpoint,
                content=payload.encode("utf-8"),
                headers={"Content-Type": "text/plain"},
            )
            raw = (resp.text or "")[:1000]
            data: Dict[str, Any] = {}
            try:
                data = resp.json()
            except Exception:
                pass

            if resp.status_code == 200 and "success" in data:
                succ = data.get("success", 0)
                remain = data.get("remain")
                not_same = data.get("not_same_site") or []
                not_valid = data.get("not_valid") or []
                extra = []
                if not_same:
                    extra.append(f"域名不匹配 {len(not_same)} 条")
                if not_valid:
                    extra.append(f"格式无效 {len(not_valid)} 条")
                extra_txt = f"（{'，'.join(extra)}）" if extra else ""
                remain_txt = f"，百度今日剩余配额 {remain} 条" if remain is not None else ""
                return {
                    "engine": "baidu",
                    "status": "success" if succ > 0 else "failed",
                    "http_status": 200,
                    "remain_quota": remain,
                    "message": f"百度 API 接收成功：本次成功推送 {succ} 条{remain_txt}{extra_txt}。",
                    "raw_response": raw,
                }

            err_msg = data.get("message") or raw or f"HTTP {resp.status_code}"
            hint = ""
            if "token is not valid" in err_msg.lower() or resp.status_code == 401:
                hint = "（Token 无效或与当前 site 协议 http/https 不一致，请核对百度站长平台上的站点地址与 Token）"
            elif "site error" in err_msg.lower() or "site init fail" in err_msg.lower():
                hint = "（请确认该域名已在 ziyuan.baidu.com 完成验证，且站点地址的 http/https 与 www 前缀和百度后台完全一致）"
            elif "over quota" in err_msg.lower():
                hint = "（今日免费额度已用完，明天 0 点自动恢复）"
            return {
                "engine": "baidu",
                "status": "failed",
                "http_status": resp.status_code,
                "remain_quota": None,
                "message": f"百度推送失败（HTTP {resp.status_code}）：{err_msg}{hint}",
                "raw_response": raw,
            }
    except Exception as exc:
        return {
            "engine": "baidu",
            "status": "failed",
            "http_status": None,
            "remain_quota": None,
            "message": f"连接百度推送接口失败（{type(exc).__name__}: {str(exc)[:140]}）。",
            "raw_response": "",
        }


async def push_to_indexnow(site_origin: str, key: str, urls: List[str]) -> Dict[str, Any]:
    origin = normalize_site_origin(site_origin)
    host = extract_host(origin)
    k = (key or "").strip()
    if not k or not host:
        return {
            "engine": "indexnow",
            "status": "skipped",
            "http_status": None,
            "remain_quota": None,
            "message": "缺少站点域名或 IndexNow 密钥。",
            "raw_response": "",
        }

    # Filter URLs belonging to host to avoid 422
    same_host_urls = [u for u in urls if urlparse(u).netloc.lower() == host.lower()]
    if not same_host_urls:
        return {
            "engine": "indexnow",
            "status": "failed",
            "http_status": 422,
            "remain_quota": None,
            "message": f"待推送 URL 与当前域名（{host}）不一致，IndexNow 仅接受本域名下的网页链接。",
            "raw_response": "",
        }

    body = {
        "host": host,
        "key": k,
        "keyLocation": f"{origin}/{k}.txt",
        "urlList": same_host_urls[:10000],
    }
    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(
                "https://api.indexnow.org/indexnow",
                json=body,
                headers={"Content-Type": "application/json; charset=utf-8"},
            )
            raw = (resp.text or "")[:800]
            if resp.status_code in (200, 202):
                note = "（已进入必应/IndexNow 实时抓取队列，验证文件就绪后将秒级索引）" if resp.status_code == 202 else "（验证通过并已立即受理！）"
                return {
                    "engine": "indexnow",
                    "status": "success",
                    "http_status": resp.status_code,
                    "remain_quota": None,
                    "message": f"IndexNow (Bing / Yandex / AI搜索) 推送成功：已提交 {len(same_host_urls)} 条 URL {note}",
                    "raw_response": raw or f"HTTP {resp.status_code}",
                }
            if resp.status_code == 403:
                return {
                    "engine": "indexnow",
                    "status": "failed",
                    "http_status": 403,
                    "remain_quota": None,
                    "message": f"IndexNow 校验拒绝（HTTP 403）：请先将 {k}.txt 上传至 {origin}/{k}.txt 并确保可公开访问。",
                    "raw_response": raw,
                }
            if resp.status_code == 422:
                return {
                    "engine": "indexnow",
                    "status": "failed",
                    "http_status": 422,
                    "remain_quota": None,
                    "message": "IndexNow 返回 HTTP 422：URL 与 host 或 keyLocation 不匹配。",
                    "raw_response": raw,
                }
            return {
                "engine": "indexnow",
                "status": "failed",
                "http_status": resp.status_code,
                "remain_quota": None,
                "message": f"IndexNow 返回异常（HTTP {resp.status_code}）：{raw[:180] or '请稍后重试'}",
                "raw_response": raw,
            }
    except Exception as exc:
        return {
            "engine": "indexnow",
            "status": "failed",
            "http_status": None,
            "remain_quota": None,
            "message": f"连接 IndexNow 接口失败（{type(exc).__name__}: {str(exc)[:140]}）。",
            "raw_response": "",
        }


async def push_to_bing_webmaster(site_origin: str, api_key: str, urls: List[str]) -> Dict[str, Any]:
    origin = normalize_site_origin(site_origin)
    k = (api_key or "").strip()
    if not k:
        return {
            "engine": "bing",
            "status": "skipped",
            "http_status": None,
            "remain_quota": None,
            "message": "尚未填写 Bing 站长工具 API Key（可留空，直接使用上方 IndexNow 协议即可推送必应）。",
            "raw_response": "",
        }
    endpoint = f"https://ssl.bing.com/webmaster/api.svc/json/SubmitUrlbatch?{urlencode({'apikey': k})}"
    body = {"siteUrl": origin, "urlList": urls[:500]}
    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(
                endpoint,
                json=body,
                headers={"Content-Type": "application/json; charset=utf-8"},
            )
            raw = (resp.text or "")[:800]
            if resp.status_code == 200:
                return {
                    "engine": "bing",
                    "status": "success",
                    "http_status": 200,
                    "remain_quota": None,
                    "message": f"Bing 站长工具 API 批量提交成功：已提交 {len(urls)} 条 URL。",
                    "raw_response": raw,
                }
            return {
                "engine": "bing",
                "status": "failed",
                "http_status": resp.status_code,
                "remain_quota": None,
                "message": f"Bing 站长 API 提交失败（HTTP {resp.status_code}）：{raw[:180]}",
                "raw_response": raw,
            }
    except Exception as exc:
        return {
            "engine": "bing",
            "status": "failed",
            "http_status": None,
            "remain_quota": None,
            "message": f"连接 Bing 站长 API 失败（{type(exc).__name__}: {str(exc)[:140]}）。",
            "raw_response": "",
        }


async def push_urls_for_project(
    db: AsyncSession,
    tenant_id: int,
    project: Project,
    urls: List[str],
    engines: Optional[List[str]] = None,
    trigger_source: str = "manual",
) -> List[Dict[str, Any]]:
    cfg = await ensure_indexing_config(db, tenant_id, project)
    origin = normalize_site_origin(cfg.baidu_site_url or project.domain)
    clean_list = _clean_urls(urls, fallback_origin=origin)
    if not clean_list and origin:
        clean_list = [f"{origin}/"]

    selected = engines or ["indexnow", "baidu", "bing"]
    results: List[Dict[str, Any]] = []

    # Execute network calls BEFORE writing to SQLite so DB lock is never held during HTTP calls
    for eng in selected:
        if eng == "indexnow":
            if not cfg.indexnow_enabled:
                continue
            res = await push_to_indexnow(origin, cfg.indexnow_key, clean_list)
            results.append(res)
        elif eng == "baidu":
            if trigger_source != "manual" and not (cfg.baidu_push_token or "").strip():
                continue
            res = await push_to_baidu(cfg.baidu_site_url or origin, cfg.baidu_push_token, clean_list)
            results.append(res)
        elif eng == "bing":
            if trigger_source != "manual" and not (cfg.bing_api_key or "").strip():
                continue
            res = await push_to_bing_webmaster(origin, cfg.bing_api_key, clean_list)
            results.append(res)

    # Persist logs quickly in one transaction
    for res in results:
        if res["status"] == "skipped" and trigger_source != "manual":
            continue
        if res["engine"] == "baidu" and res.get("remain_quota") is not None:
            cfg.baidu_last_remain = res["remain_quota"]
        log = IndexingPushLog(
            tenant_id=tenant_id,
            project_id=project.id,
            engine=res["engine"],
            trigger_source=trigger_source,
            urls=clean_list[:50],
            url_count=len(clean_list),
            status=res["status"],
            http_status=res.get("http_status"),
            remain_quota=res.get("remain_quota"),
            message=(res.get("message") or "")[:490],
            raw_response=(res.get("raw_response") or "")[:1000],
        )
        db.add(log)

    await db.commit()
    return results


async def auto_push_published_url(
    db: AsyncSession,
    tenant_id: int,
    project: Project,
    remote_url: str,
    trigger_source: str = "publish_hook",
) -> List[Dict[str, Any]]:
    """Called automatically after publishing an article to a website channel."""
    url = (remote_url or "").strip()
    if not url.startswith(("http://", "https://")):
        return []
    cfg = await ensure_indexing_config(db, tenant_id, project)
    if not cfg.auto_push_on_publish:
        return []

    engines: List[str] = []
    if cfg.indexnow_enabled and cfg.indexnow_key:
        engines.append("indexnow")
    if (cfg.baidu_push_token or "").strip():
        engines.append("baidu")
    if (cfg.bing_api_key or "").strip():
        engines.append("bing")
    if not engines:
        return []

    try:
        return await push_urls_for_project(
            db=db,
            tenant_id=tenant_id,
            project=project,
            urls=[url],
            engines=engines,
            trigger_source=trigger_source,
        )
    except Exception:
        return []

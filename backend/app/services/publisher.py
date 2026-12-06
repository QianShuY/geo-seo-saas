import base64
from typing import Any, Dict
import httpx
from app.models.models import ContentArticle, PublishChannel


WEBHOOK_RECEIVER_EXAMPLES: Dict[str, str] = {
    "nodejs_express": """// Node.js (Express) 接收示例 —— 复制到你自建网站的后端路由即可
app.post('/api/geo-publish', (req, res) => {
  const token = req.headers['authorization'];
  if (token !== 'Bearer YOUR_SECRET_TOKEN') {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const { event, title, slug, content_html, content_markdown, meta_title, meta_description, schema_json_ld, status } = req.body;
  if (event === 'xingshu_geo_ping') {
    return res.json({ ok: true, message: 'Webhook 联通正常！' });
  }
  // TODO: 写入你的文章数据库表
  console.log('收到自动发布文章:', title);
  return res.json({ ok: true, url: `https://your-site.com/blog/${slug}` });
});""",
    "python_fastapi": """# Python (FastAPI) 接收示例 —— 复制到你自建网站的后端即可
from fastapi import APIRouter, Header, HTTPException

router = APIRouter()

@router.post("/api/geo-publish")
async def receive_geo_article(payload: dict, authorization: str = Header(default="")):
    if authorization != "Bearer YOUR_SECRET_TOKEN":
        raise HTTPException(status_code=401, detail="Invalid token")
    if payload.get("event") == "xingshu_geo_ping":
        return {"ok": True, "message": "Webhook 联通正常！"}
    # TODO: 写入你的数据库
    slug = payload.get("slug", "new-post")
    return {"ok": True, "url": f"https://your-site.com/articles/{slug}"}""",
    "php": """<?php
// PHP 接收示例
$headers = getallheaders();
if (($headers['Authorization'] ?? '') !== 'Bearer YOUR_SECRET_TOKEN') {
    http_response_code(401);
    exit(json_encode(['error' => 'Unauthorized']));
}
$data = json_decode(file_get_contents('php://input'), true);
if (($data['event'] ?? '') === 'xingshu_geo_ping') {
    echo json_encode(['ok' => true, 'message' => 'Webhook 联通正常！']);
    exit;
}
// TODO: 保存 $data['title'], $data['content_html'], $data['schema_json_ld'] 到数据库
echo json_encode(['ok' => true, 'url' => 'https://your-site.com/posts/' . ($data['slug'] ?? 'post')]);
""",
}


def _build_auth_headers(channel: PublishChannel) -> Dict[str, str]:
    headers: Dict[str, str] = {"Content-Type": "application/json", "User-Agent": "XingShuGEO-Publisher/1.0"}
    if channel.custom_headers and isinstance(channel.custom_headers, dict):
        for k, v in channel.custom_headers.items():
            if k and v is not None:
                headers[str(k)] = str(v)

    token = (channel.auth_token or "").strip()
    if channel.auth_type == "bearer" and token:
        headers["Authorization"] = f"Bearer {token}"
    elif channel.auth_type == "header" and token:
        headers[channel.auth_header_name or "X-API-Key"] = token
    elif channel.auth_type == "basic" and token:
        encoded = base64.b64encode(token.encode("utf-8")).decode("utf-8")
        headers["Authorization"] = f"Basic {encoded}"
    return headers


def _map_webhook_payload(article: ContentArticle, publish_status: str, field_mapping: Dict[str, str]) -> Dict[str, Any]:
    raw_fields = {
        "event": "article_publish",
        "title": article.title,
        "slug": article.slug,
        "content_markdown": article.content_markdown,
        "content_html": article.content_html,
        "meta_title": article.meta_title,
        "meta_description": article.meta_description,
        "target_keyword": article.target_keyword,
        "schema_json_ld": article.schema_json_ld,
        "faq_items": article.faq_items or [],
        "status": publish_status,
    }
    if not field_mapping:
        return raw_fields
    mapped: Dict[str, Any] = {"event": "article_publish"}
    for src_key, val in raw_fields.items():
        if src_key == "event":
            continue
        target_key = field_mapping.get(src_key) or src_key
        mapped[target_key] = val
    return mapped


async def test_publish_channel(channel: PublishChannel) -> Dict[str, Any]:
    headers = _build_auth_headers(channel)
    try:
        async with httpx.AsyncClient(timeout=12.0, verify=False) as client:
            if channel.channel_type == "wordpress":
                url = channel.endpoint_url.rstrip("/")
                if "/wp-json" not in url:
                    url = f"{url}/wp-json/wp/v2/users/me"
                resp = await client.get(url, headers=headers)
            else:
                payload = {"event": "xingshu_geo_ping", "test": True, "source": "星枢GEO自动发布中心"}
                resp = await client.request(channel.http_method or "POST", channel.endpoint_url, headers=headers, json=payload)

            if resp.status_code < 400:
                return {"ok": True, "status": "ok", "http_status": resp.status_code, "message": f"联通成功 (HTTP {resp.status_code})：{resp.text[:160]}"}
            return {"ok": False, "status": "error", "http_status": resp.status_code, "message": f"目标接口返回错误 (HTTP {resp.status_code})：{resp.text[:160]}"}
    except Exception as exc:
        return {"ok": False, "status": "error", "http_status": 0, "message": f"请求失败：{str(exc)[:180]}"}


async def publish_article_to_channel(
    article: ContentArticle,
    channel: PublishChannel,
    publish_status: str = "publish",
) -> Dict[str, Any]:
    headers = _build_auth_headers(channel)
    try:
        async with httpx.AsyncClient(timeout=20.0, verify=False) as client:
            if channel.channel_type == "wordpress":
                endpoint = channel.endpoint_url.rstrip("/")
                if not endpoint.endswith("/posts"):
                    endpoint = f"{endpoint}/wp-json/wp/v2/posts"
                schema_embed = (
                    f'\n<script type="application/ld+json">\n{article.schema_json_ld}\n</script>'
                    if article.schema_json_ld
                    else ""
                )
                payload = {
                    "title": article.title,
                    "content": (article.content_html or article.content_markdown) + schema_embed,
                    "excerpt": article.meta_description,
                    "slug": article.slug,
                    "status": "publish" if publish_status == "publish" else "draft",
                }
                resp = await client.post(endpoint, headers=headers, json=payload)
            else:
                payload = _map_webhook_payload(article, publish_status, channel.field_mapping or {})
                resp = await client.request(channel.http_method or "POST", channel.endpoint_url, headers=headers, json=payload)

            remote_url = ""
            try:
                body_json = resp.json()
                remote_url = body_json.get("url") or body_json.get("link") or body_json.get("data", {}).get("url", "")
            except Exception:
                pass

            ok = resp.status_code < 400
            return {
                "ok": ok,
                "http_status": resp.status_code,
                "response_body": resp.text[:500],
                "remote_url": str(remote_url),
            }
    except Exception as exc:
        return {
            "ok": False,
            "http_status": 0,
            "response_body": str(exc)[:400],
            "remote_url": "",
        }

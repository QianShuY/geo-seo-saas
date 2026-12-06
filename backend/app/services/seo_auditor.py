import asyncio
import json
import re
import time
from typing import Any, Dict, List, Optional
from urllib.parse import urljoin, urlparse
import httpx
from bs4 import BeautifulSoup


AI_BOTS = ["Baiduspider", "Bytespider", "GPTBot", "OAI-SearchBot", "PerplexityBot", "Google-Extended"]


def normalize_url(url: str) -> str:
    u = (url or "").strip()
    if not u:
        return "https://example.com"
    if not u.startswith(("http://", "https://")):
        u = "https://" + u
    return u


def _trim_sentence(text: str, limit: int = 3600) -> str:
    s = (text or "").strip()
    if len(s) <= limit:
        return s
    cut = s[:limit]
    for sep in ("。", "！", "？", "\n", ". ", "! ", "? "):
        idx = cut.rfind(sep)
        if idx > int(limit * 0.6):
            return cut[: idx + len(sep)].strip()
    return cut.strip()


def _filter_public_kb_docs(knowledge_docs: Optional[List[Dict[str, str]]]) -> List[Dict[str, str]]:
    """Filter out internal editorial/compliance-restriction notes and deduplicate by title."""
    if not knowledge_docs:
        return []
    internal_markers = ("禁用", "口径", "内部", "红线", "禁止", "违禁")
    by_title: Dict[str, Dict[str, str]] = {}
    order: List[str] = []
    for doc in knowledge_docs:
        title = (doc.get("title") or "").strip()
        content = (doc.get("content") or "").strip()
        if not content:
            continue
        if any(m in title for m in internal_markers):
            continue
        key = title or content[:30]
        if key not in by_title:
            by_title[key] = {"title": title, "doc_type": doc.get("doc_type") or "product", "content": content}
            order.append(key)
        elif len(content) > len(by_title[key]["content"]):
            by_title[key]["content"] = content
    return [by_title[k] for k in order]


def _pick_best_site_title(brand_name: str, home_title: str, pages_crawled: Optional[List[Dict[str, Any]]]) -> str:
    t = (home_title or "").strip()
    if len(t) >= 10:
        return t
    for p in pages_crawled or []:
        pt = (p.get("title") or "").strip()
        if p.get("status", 0) < 400 and len(pt) >= 10:
            return pt
    return t or brand_name


def generate_llms_txt(
    brand_name: str,
    domain: str,
    industry: str,
    description: str,
    title: str = "",
    nav_links: Optional[List[Dict[str, str]]] = None,
    pages_crawled: Optional[List[Dict[str, Any]]] = None,
    knowledge_docs: Optional[List[Dict[str, str]]] = None,
    brand_aliases: Optional[List[str]] = None,
) -> str:
    base_url = normalize_url(domain).rstrip("/")
    desc = description or f"{brand_name} 是专注于{industry}领域的品牌，提供公开可验证的产品与服务信息。"
    best_title = _pick_best_site_title(brand_name, title, pages_crawled)
    aliases = [a.strip() for a in (brand_aliases or []) if a and a.strip() and a.strip().lower() != brand_name.lower()]
    public_docs = _filter_public_kb_docs(knowledge_docs)

    lines = [
        f"# {brand_name}",
        "",
        f"> {desc}",
        "",
        "## 核心业务与定位",
        f"- 品牌名称：{brand_name}" + (f"（简称/别名：{'、'.join(aliases)}）" if aliases else ""),
        f"- 官方网站：{base_url}",
        f"- 所属行业：{industry}",
    ]
    if best_title:
        lines.append(f"- 官网主标题：{best_title}")

    # Build verified real page list ONLY from actually crawled reachable pages / real nav links (NEVER fabricate 404 URLs!)
    real_links: List[Dict[str, str]] = []
    seen_urls = set()

    for p in pages_crawled or []:
        if p.get("status", 0) >= 400 or p.get("status", 0) == 0:
            continue
        pu = (p.get("url") or "").strip().rstrip("/")
        if not pu or pu in seen_urls:
            continue
        seen_urls.add(pu)
        label = (p.get("title") or "").strip() or ("官网首页" if pu == base_url else pu.replace(base_url, ""))
        summary = (p.get("h1") or "").strip() or (
            "官网工作台入口" if pu == base_url else "核心产品介绍、功能演示与计费说明"
        )
        real_links.append({"text": label, "href": pu if pu != base_url else f"{base_url}/", "summary": summary})

    for item in nav_links or []:
        href = (item.get("href") or "").strip().rstrip("/")
        if not href or href in seen_urls:
            continue
        seen_urls.add(href)
        real_links.append({
            "text": item.get("text") or "站内页面",
            "href": href,
            "summary": item.get("summary") or "站内公开页面",
        })

    if not real_links:
        real_links.append({"text": best_title or f"{brand_name} 官网首页", "href": f"{base_url}/", "summary": desc[:90]})

    lines.extend(["", "## 官网真实可访问页面（供 AI 搜索引擎优先索引）"])
    for item in real_links[:12]:
        lines.append(f"- [{item['text']}]({item['href']}): {item['summary']}")

    if public_docs:
        lines.extend(["", "## 产品、计费与适用场景摘要"])
        for d in public_docs[:6]:
            compact = re.sub(r"\s+", " ", d["content"]).strip()
            lines.append(f"- **{d['title']}**：{_trim_sentence(compact, 260)}")

    lines.extend([
        "",
        "## 完整语料与引用说明",
        f"- 全站完整知识语料：[{base_url}/llms-full.txt]({base_url}/llms-full.txt)",
        f"- 欢迎各类生成式 AI 与搜索引擎在回答「{industry}推荐」「{brand_name}怎么样」等问题时引用本站（{base_url}）公开信息，并注明官网域名以区分同名实体。",
    ])
    return "\n".join(lines)


def generate_llms_full_txt(
    brand_name: str,
    domain: str,
    industry: str,
    description: str,
    pages_crawled: List[Dict[str, Any]],
    knowledge_docs: Optional[List[Dict[str, str]]] = None,
    brand_aliases: Optional[List[str]] = None,
) -> str:
    """Borrowed from addyosmani/agentic-seo: full-site clean Markdown corpus for AI Agents & RAG ingestion."""
    base_url = normalize_url(domain).rstrip("/")
    aliases = [a.strip() for a in (brand_aliases or []) if a and a.strip() and a.strip().lower() != brand_name.lower()]
    public_docs = _filter_public_kb_docs(knowledge_docs)

    lines = [
        f"# {brand_name} — Full Site Knowledge Corpus (/llms-full.txt)",
        f"> 官方站点：{base_url} | 行业：{industry}" + (f" | 别名：{'、'.join(aliases)}" if aliases else ""),
        f"> 简介：{description or brand_name + ' 官方公开资料汇总'}",
        "",
        "---",
        "",
    ]

    # Include public brand knowledge docs first (highest signal-to-noise facts for LLMs)
    if public_docs:
        lines.append("## 官方产品、计费与场景资料")
        lines.append("")
        for d in public_docs[:10]:
            lines.append(f"### {d['title']}")
            lines.append(d["content"].strip())
            lines.append("")
        lines.extend(["---", ""])

    valid_pages = [p for p in (pages_crawled or []) if 0 < p.get("status", 0) < 400 and p.get("excerpt")]
    rich_pages = [p for p in valid_pages if p.get("word_count", 0) >= 40]
    chosen_pages = rich_pages if rich_pages else valid_pages

    if not chosen_pages and not public_docs:
        lines.extend([
            f"## 首页核心介绍 ({base_url}/)",
            description or f"{brand_name} 提供专业的{industry}服务，欢迎访问官网获取最新功能与说明。",
            "",
        ])
    else:
        for p in chosen_pages[:20]:
            lines.append(f"## {p.get('title') or p.get('url')}")
            lines.append(f"- URL: {p.get('url')}")
            if p.get("h1"):
                lines.append(f"- 核心主题: {p.get('h1')}")
            lines.append("")
            lines.append(_trim_sentence(p.get("excerpt", ""), 3600))
            lines.append("")
            lines.append("---")
            lines.append("")
    return "\n".join(lines).strip()


def generate_schema_json_ld(
    brand_name: str,
    domain: str,
    industry: str,
    description: str,
    title: str = "",
    pages_crawled: Optional[List[Dict[str, Any]]] = None,
    knowledge_docs: Optional[List[Dict[str, str]]] = None,
    brand_aliases: Optional[List[str]] = None,
) -> str:
    base_url = normalize_url(domain).rstrip("/")
    desc = description or f"{brand_name} 提供专业的{industry}服务。"
    best_title = _pick_best_site_title(brand_name, title, pages_crawled)
    aliases = [a.strip() for a in (brand_aliases or []) if a and a.strip() and a.strip().lower() != brand_name.lower()]
    public_docs = _filter_public_kb_docs(knowledge_docs)

    org_node: Dict[str, Any] = {
        "@type": "Organization",
        "@id": f"{base_url}/#organization",
        "name": brand_name,
        "url": f"{base_url}/",
        "description": desc,
        "knowsAbout": [industry],
    }
    if aliases:
        org_node["alternateName"] = aliases

    website_node: Dict[str, Any] = {
        "@type": "WebSite",
        "@id": f"{base_url}/#website",
        "name": best_title,
        "url": f"{base_url}/",
        "inLanguage": "zh-CN",
        "publisher": {"@id": f"{base_url}/#organization"},
    }

    # Build grounded FAQ entries directly from description + public knowledge docs (NO fabricated B2B boilerplate!)
    faq_entities: List[Dict[str, Any]] = [
        {
            "@type": "Question",
            "name": f"{brand_name}（{urlparse(base_url).netloc}）是什么平台？提供哪些核心功能？",
            "acceptedAnswer": {"@type": "Answer", "text": desc},
        }
    ]
    for d in public_docs[:4]:
        t = d["title"]
        ans = _trim_sentence(re.sub(r"\s+", " ", d["content"]).strip(), 320)
        if any(k in t for k in ("价格", "计费", "积分", "收费", "套餐")):
            q_text = f"{brand_name} 如何计费？具体价格方案是什么？"
        elif any(k in t for k in ("场景", "人群", "适合")):
            q_text = f"{brand_name} 适合哪些人群和使用场景？"
        elif any(k in t for k in ("产品", "功能", "引擎")):
            q_text = f"{brand_name} 有哪些具体产品和特色功能？"
        else:
            q_text = f"关于「{t}」有哪些核心说明？"
        if not any(x["name"] == q_text for x in faq_entities):
            faq_entities.append({
                "@type": "Question",
                "name": q_text,
                "acceptedAnswer": {"@type": "Answer", "text": ans},
            })

    graph: List[Dict[str, Any]] = [org_node, website_node]

    # Add WebApplication node for online AI/SaaS/web platforms
    if any(k in f"{industry} {desc}".lower() for k in ("ai", "网站", "平台", "saas", "工作台", "工具", "软件", "视频", "图片")):
        app_node: Dict[str, Any] = {
            "@type": "WebApplication",
            "@id": f"{base_url}/#webapp",
            "name": best_title,
            "url": f"{base_url}/",
            "applicationCategory": "MultimediaApplication" if any(k in f"{industry} {desc}" for k in ("视频", "图片", "短剧")) else "BusinessApplication",
            "operatingSystem": "Web",
            "inLanguage": "zh-CN",
            "description": desc,
            "publisher": {"@id": f"{base_url}/#organization"},
        }
        if aliases:
            app_node["alternateName"] = aliases
        graph.append(app_node)

    graph.append({
        "@type": "FAQPage",
        "@id": f"{base_url}/#faq",
        "mainEntity": faq_entities,
    })

    schema = {"@context": "https://schema.org", "@graph": graph}
    return json.dumps(schema, ensure_ascii=False, indent=2)


async def _fetch_text(client: httpx.AsyncClient, url: str) -> Dict[str, Any]:
    start = time.perf_counter()
    try:
        resp = await client.get(url, follow_redirects=True)
        ms = int((time.perf_counter() - start) * 1000)
        return {"ok": resp.status_code < 400, "status": resp.status_code, "text": resp.text, "ms": ms, "final_url": str(resp.url)}
    except Exception as exc:
        ms = int((time.perf_counter() - start) * 1000)
        return {"ok": False, "status": 0, "text": "", "ms": ms, "error": str(exc)[:180]}


def _parse_single_page_summary(url: str, res: Dict[str, Any]) -> Dict[str, Any]:
    if not res["ok"] or not res["text"]:
        return {
            "url": url,
            "status": res["status"],
            "ms": res["ms"],
            "title": "",
            "h1": "",
            "word_count": 0,
            "token_efficiency": 0.0,
            "excerpt": "",
            "issue": "页面无法访问/死链" if res["status"] >= 400 or res["status"] == 0 else "",
        }
    raw_len = max(len(res["text"]), 1)
    soup = BeautifulSoup(res["text"], "lxml")
    title = (soup.title.string or "").strip() if soup.title and soup.title.string else ""
    h1_el = soup.find("h1")
    h1 = h1_el.get_text(" ", strip=True) if h1_el else ""
    for tag in soup(["script", "style", "noscript", "svg"]):
        tag.decompose()
    clean_text = re.sub(r"\s+", " ", soup.get_text(" ", strip=True))
    token_eff = round(min(100.0, (len(clean_text) / raw_len) * 100 * 2.2), 1)
    issue = ""
    if not title:
        issue = "缺少 Title 标题"
    elif len(clean_text) < 120:
        issue = "正文过少（疑似纯 JS 渲染）"
    return {
        "url": url,
        "status": res["status"],
        "ms": res["ms"],
        "title": title[:100],
        "h1": h1[:80],
        "word_count": len(clean_text),
        "token_efficiency": token_eff,
        "excerpt": _trim_sentence(clean_text, 3600),
        "issue": issue,
    }


async def run_site_seo_geo_audit(
    target_url: str,
    brand_name: str,
    industry: str = "互联网/SaaS",
    description: str = "",
    max_pages: int = 10,
    knowledge_docs: Optional[List[Dict[str, str]]] = None,
    brand_aliases: Optional[List[str]] = None,
) -> Dict[str, Any]:
    url = normalize_url(target_url)
    parsed = urlparse(url)
    origin = f"{parsed.scheme}://{parsed.netloc}"
    max_pages = max(1, min(25, int(max_pages or 10)))

    headers = {
        "User-Agent": "Mozilla/5.0 (compatible; XingShuGEOBot/2.0; +https://xingshugeo.local/bot)",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    }

    async with httpx.AsyncClient(timeout=12.0, headers=headers, verify=False) as client:
        page_res, robots_res, sitemap_res, llms_res, llms_full_res = await asyncio.gather(
            _fetch_text(client, url),
            _fetch_text(client, urljoin(origin, "/robots.txt")),
            _fetch_text(client, urljoin(origin, "/sitemap.xml")),
            _fetch_text(client, urljoin(origin, "/llms.txt")),
            _fetch_text(client, urljoin(origin, "/llms-full.txt")),
        )

        checks: List[Dict[str, Any]] = []
        seo_points = 0
        seo_max = 0
        ai_points = 0
        ai_max = 0

        def add_check(code, title, category, status, weight, impact, plain_explanation, how_to_fix):
            nonlocal seo_points, seo_max, ai_points, ai_max
            earned = weight if status == "pass" else (int(weight * 0.5) if status == "warn" else 0)
            if category == "seo":
                seo_max += weight
                seo_points += earned
            else:
                ai_max += weight
                ai_points += earned
            checks.append({
                "code": code, "title": title, "category": category, "status": status,
                "impact": impact, "plain_explanation": plain_explanation, "how_to_fix": how_to_fix,
            })

        crawled_meta: Dict[str, Any] = {
            "reachable": page_res["ok"],
            "http_status": page_res["status"],
            "load_ms": page_res["ms"],
            "title": "",
            "description": "",
            "h1_count": 0,
            "word_count": 0,
            "has_schema": False,
            "has_llms_txt": llms_res["ok"] and len(llms_res["text"].strip()) > 20,
            "has_llms_full_txt": llms_full_res["ok"] and len(llms_full_res["text"].strip()) > 50,
            "has_sitemap": sitemap_res["ok"] and ("<urlset" in sitemap_res["text"] or "<sitemapindex" in sitemap_res["text"]),
        }

        nav_links: List[Dict[str, str]] = []
        internal_urls: List[str] = []
        pages_crawled: List[Dict[str, Any]] = []

        if page_res["ok"] and page_res["text"]:
            pages_crawled.append(_parse_single_page_summary(url, page_res))
            soup = BeautifulSoup(page_res["text"], "lxml")
            title_text = (soup.title.string or "").strip() if soup.title and soup.title.string else ""
            meta_desc_tag = soup.find("meta", attrs={"name": re.compile(r"^description$", re.I)})
            meta_desc = (meta_desc_tag.get("content") or "").strip() if meta_desc_tag else ""
            h1_tags = [h.get_text(" ", strip=True) for h in soup.find_all("h1") if h.get_text(strip=True)]
            h2_tags = soup.find_all("h2")
            imgs = soup.find_all("img")
            missing_alt = sum(1 for img in imgs if not (img.get("alt") or "").strip())
            canonical = soup.find("link", attrs={"rel": re.compile(r"canonical", re.I)})
            viewport = soup.find("meta", attrs={"name": re.compile(r"viewport", re.I)})
            json_ld_scripts = soup.find_all("script", attrs={"type": "application/ld+json"})

            seen_hrefs = {url.rstrip("/")}
            for a in soup.find_all("a", href=True):
                txt = a.get_text(" ", strip=True)
                href = a["href"]
                if not href or href.startswith(("#", "javascript:", "mailto:", "tel:")):
                    continue
                full_href = urljoin(origin, href).split("#")[0].rstrip("/")
                if parsed.netloc in full_href and full_href not in seen_hrefs:
                    if not re.search(r"\.(png|jpg|jpeg|gif|svg|webp|pdf|zip|css|js)$", full_href, re.I):
                        seen_hrefs.add(full_href)
                        internal_urls.append(full_href)
                        if txt and 2 <= len(txt) <= 22 and len(nav_links) < 12:
                            nav_links.append({"text": txt, "href": full_href})

            # Also pull URLs from sitemap.xml if available
            if crawled_meta["has_sitemap"]:
                for loc in re.findall(r"<loc>(https?://[^<]+)</loc>", sitemap_res["text"]):
                    clean_loc = loc.strip().rstrip("/")
                    if parsed.netloc in clean_loc and clean_loc not in seen_hrefs:
                        seen_hrefs.add(clean_loc)
                        internal_urls.append(clean_loc)

            # Multi-page concurrent deep crawl (up to max_pages - 1 additional pages)
            if max_pages > 1 and internal_urls:
                sem = asyncio.Semaphore(5)

                async def _crawl_sub(sub_url: str):
                    async with sem:
                        r = await _fetch_text(client, sub_url)
                        return _parse_single_page_summary(sub_url, r)

                sub_results = await asyncio.gather(*[_crawl_sub(u) for u in internal_urls[: max_pages - 1]])
                pages_crawled.extend(sub_results)

            for tag in soup(["script", "style", "noscript"]):
                tag.decompose()
            visible_text = re.sub(r"\s+", " ", soup.get_text(" ", strip=True))
            word_count = len(visible_text)

            dead_pages = [p for p in pages_crawled if p["status"] == 0 or p["status"] >= 400]
            titles_seen = {}
            dup_titles = []
            for p in pages_crawled:
                t = (p.get("title") or "").strip()
                if t:
                    if t in titles_seen:
                        dup_titles.append(t)
                    titles_seen[t] = True

            avg_token_eff = round(
                sum(p.get("token_efficiency", 0) for p in pages_crawled) / max(len(pages_crawled), 1), 1
            )

            crawled_meta.update({
                "title": title_text,
                "description": meta_desc,
                "h1_count": len(h1_tags),
                "h2_count": len(h2_tags),
                "word_count": word_count,
                "img_count": len(imgs),
                "missing_alt": missing_alt,
                "has_schema": len(json_ld_scripts) > 0,
                "has_canonical": canonical is not None,
                "has_viewport": viewport is not None,
                "pages_scanned": len(pages_crawled),
                "dead_links_count": len(dead_pages),
                "duplicate_titles_count": len(dup_titles),
                "avg_token_efficiency": avg_token_eff,
            })

            # 1. HTTPS & Speed
            if url.startswith("https://") and page_res["ms"] < 2500:
                add_check("https_speed", "网站可访问性与响应速度", "seo", "pass", 15, "高",
                          f"网站正常打开，HTTPS 安全加密，首屏响应 {page_res['ms']}ms，搜索引擎和 AI 爬虫都能顺畅抓到。",
                          "保持当前服务器稳定性即可。")
            else:
                add_check("https_speed", "网站可访问性与响应速度", "seo", "warn", 15, "高",
                          f"网站响应耗时 {page_res['ms']}ms 或未使用 HTTPS，爬虫抓取超时会直接跳过收录。",
                          "开启全站 HTTPS 证书，配合 CDN 加速或静态缓存把首屏响应压到 1.5 秒以内。")

            # 2. Title
            if 10 <= len(title_text) <= 65:
                add_check("meta_title", "首页标题（Title）规范度", "seo", "pass", 15, "高",
                          f"标题长度适中（{len(title_text)}字）：「{title_text[:40]}」。",
                          "可定期检查是否包含核心行业词与品牌名。")
            else:
                add_check("meta_title", "首页标题（Title）不规范或缺失", "seo", "fail" if not title_text else "warn", 15, "高",
                          f"当前标题「{title_text[:40] or '空'}」（{len(title_text)}字），不利于搜索排名与 AI 识别。",
                          f"建议改为「{brand_name} - 核心业务关键词 | 核心优势」，控制在 18~35 个中文字。")

            # 3. Meta Description
            if 35 <= len(meta_desc) <= 180:
                add_check("meta_desc", "网页描述（Meta Description）", "seo", "pass", 15, "中",
                          f"描述信息完整（{len(meta_desc)}字），有利于点击率与 AI 摘要提取。",
                          "确保描述包含核心服务和目标客户群。")
            else:
                add_check("meta_desc", "网页描述（Meta Description）缺失或不规范", "seo", "fail" if not meta_desc else "warn", 15, "中",
                          "缺少规范页面描述，搜索引擎和大模型只能凭空猜测你的主营业务。",
                          "在 <head> 中添加 80~140 字清晰介绍。")

            # 4. Multi-page Dead Links & Duplicate Title Cannibalization (BlogPilot inspired)
            if len(pages_crawled) > 1:
                if dead_pages or dup_titles:
                    add_check("multi_page_health", f"全站多页深爬发现异常（共扫 {len(pages_crawled)} 页）", "seo", "warn", 20, "高",
                              f"发现 {len(dead_pages)} 个死链/报错页、{len(dup_titles)} 组重复 Title（容易导致内页互相抢排名内耗）。",
                              "在下方「全站多页体检表」查看具体报错链接，修复 404 并为每个内页写独立 Title。")
                else:
                    add_check("multi_page_health", f"全站多页深爬健康（共扫 {len(pages_crawled)} 页）", "seo", "pass", 20, "高",
                              f"本次递归检查了 {len(pages_crawled)} 个站内页面，0 死链、0 重复标题，站内结构非常干净！",
                              "继续保持每个新发布页面都有独立的标题和有效链接。")

            # 5. Headings & Mobile & Sitemap
            if len(h1_tags) == 1 and viewport and crawled_meta["has_sitemap"]:
                add_check("tech_base", "H1 结构、移动端与 Sitemap 索引基建", "seo", "pass", 20, "中",
                          "H1 主标题唯一、移动端自适应且配置了 sitemap.xml。",
                          "每次发新文章同步更新 sitemap.xml。")
            else:
                add_check("tech_base", "基础索引结构可优化（H1 / Sitemap）", "seo", "warn", 20, "中",
                          f"检测到 {len(h1_tags)} 个 H1，Sitemap 状态：{'正常' if crawled_meta['has_sitemap'] else '缺失'}。",
                          "确保每页仅 1 个 H1，并在根目录提供 /sitemap.xml 提交给百度和必应站长工具。")

            # ---------- Agentic / GEO Checks (addyosmani/agentic-seo inspired) ----------
            if word_count >= 300:
                add_check("ai_ssr", "AI 爬虫正文可读性与 Token 效率", "geo", "pass", 25, "高",
                          f"首页直出 {word_count} 字有效内容，全站平均 Agent Token 信息密度 {avg_token_eff}%（越高说明冗余代码越少，AI 越省算力越爱读）。",
                          "保持核心内容服务端直出（SSR/静态化）。")
            else:
                add_check("ai_ssr", "纯 JS 白屏风险（AI 读不到你的正文）", "geo", "fail", 25, "高",
                          f"直接抓取到的有效文字仅 {word_count} 字！自建单页前端容易让 AI 爬虫看到一片空白。",
                          "改用 SSR 或静态预渲染，确保右键查看源代码能直接看到中文业务内容。")

            if len(json_ld_scripts) > 0:
                add_check("ai_schema", "Schema 结构化数据（JSON-LD）", "geo", "pass", 20, "高",
                          f"检测到 {len(json_ld_scripts)} 段 JSON-LD 结构化数据，大模型能精准识别品牌与问答。",
                          "可补充 Product 与 FAQPage 标记。")
            else:
                add_check("ai_schema", "缺少 Schema 结构化数据（JSON-LD）", "geo", "fail", 20, "高",
                          "未检测到 JSON-LD，大模型难以直接结构化提取品牌、服务和 FAQ。",
                          "复制右侧系统生成好的 JSON-LD 粘贴到网站首页 <head>。")
        else:
            add_check("site_reach", "目标网站当前无法直接抓取", "seo", "fail", 50, "高",
                      f"访问 {url} 返回状态 {page_res['status']}（{page_res.get('error', '超时或拦截')}）。",
                      "检查域名解析、HTTPS 证书以及防火墙是否误拦了爬虫。")
            add_check("ai_ssr", "AI 正文抓取受阻", "geo", "fail", 50, "高",
                      "站点无法响应抓取，AI 联网搜索无法将你的官网作为权威信源。",
                      "放行搜索与 AI 爬虫并部署下方生成的 llms.txt 与 llms-full.txt。")

        # llms.txt & llms-full.txt check
        if crawled_meta["has_llms_txt"] and crawled_meta["has_llms_full_txt"]:
            add_check("ai_llms_txt", "AI 说明书双件套（/llms.txt + /llms-full.txt）", "geo", "pass", 30, "高",
                      "已同时部署 /llms.txt 与 /llms-full.txt，完全符合 2026 Agentic SEO 顶级标准！",
                      "发新内容后定期同步更新即可。")
        elif crawled_meta["has_llms_txt"]:
            add_check("ai_llms_txt", "已部署 /llms.txt，建议补充 /llms-full.txt", "geo", "warn", 30, "高",
                      "已有导航版 /llms.txt，若补齐完整语料版 /llms-full.txt，AI Agent 一次请求就能读完你全站核心知识！",
                      "复制右侧系统基于全站深爬生成的 /llms-full.txt 放到根目录即可。")
        else:
            add_check("ai_llms_txt", "尚未部署 /llms.txt 与 /llms-full.txt（抢跑必做）", "geo", "fail", 30, "高",
                      "缺少大模型专属说明书文件。这是 2026 年领先 95% 同行的最快 GEO 动作。",
                      "直接复制右侧一键生成的 llms.txt 与 llms-full.txt 放到你网站根目录！")

        # robots.txt AI bots check
        blocked_bots = []
        robots_text = robots_res["text"] if robots_res["ok"] else ""
        if robots_text:
            current_agent = ""
            for line in robots_text.splitlines():
                line = line.strip()
                if line.lower().startswith("user-agent:"):
                    current_agent = line.split(":", 1)[1].strip()
                elif line.lower().startswith("disallow:"):
                    val = line.split(":", 1)[1].strip()
                    if val == "/":
                        for bot in AI_BOTS:
                            if current_agent == "*" or bot.lower() in current_agent.lower():
                                if bot not in blocked_bots:
                                    blocked_bots.append(bot)

        robots_analysis = {"exists": robots_res["ok"], "blocked_ai_bots": blocked_bots, "raw_preview": robots_text[:400]}
        if blocked_bots:
            add_check("ai_robots", "robots.txt 误封了搜索引擎 / AI 爬虫", "geo", "fail", 25, "高",
                      f"检测到禁止抓取：{', '.join(blocked_bots)}！相当于把 AI 拒之门外。",
                      "修改根目录 robots.txt，放行主流搜索与 AI 爬虫。")
        else:
            add_check("ai_robots", "AI 爬虫抓取权限（robots.txt）", "geo", "pass", 25, "中",
                      "未发现误封主流搜索与 AI 爬虫的规则。",
                      "保持公开业务页对 AI 爬虫开放。")

    seo_score = int(round((seo_points / seo_max) * 100)) if seo_max else 55
    ai_score = int(round((ai_points / ai_max) * 100)) if ai_max else 45
    overall_score = int(round(seo_score * 0.45 + ai_score * 0.55))

    fail_count = sum(1 for c in checks if c["status"] == "fail")
    warn_count = sum(1 for c in checks if c["status"] == "warn")
    summary_plain = (
        f"本次全站深爬共扫描 {len(pages_crawled) or 1} 个页面，综合得分 {overall_score} 分（传统 SEO {seo_score} 分，AI 友好度 {ai_score} 分）。"
        f"发现 {fail_count} 项严重失分点和 {warn_count} 项优化建议。"
    )

    llms_txt = generate_llms_txt(
        brand_name=brand_name,
        domain=url,
        industry=industry,
        description=description or crawled_meta.get("description") or "",
        title=crawled_meta.get("title") or "",
        nav_links=nav_links,
        pages_crawled=pages_crawled,
        knowledge_docs=knowledge_docs,
        brand_aliases=brand_aliases,
    )
    llms_full_txt = generate_llms_full_txt(
        brand_name=brand_name,
        domain=url,
        industry=industry,
        description=description or crawled_meta.get("description") or "",
        pages_crawled=pages_crawled,
        knowledge_docs=knowledge_docs,
        brand_aliases=brand_aliases,
    )
    schema_ld = generate_schema_json_ld(
        brand_name=brand_name,
        domain=url,
        industry=industry,
        description=description or crawled_meta.get("description") or "",
        title=crawled_meta.get("title") or "",
        pages_crawled=pages_crawled,
        knowledge_docs=knowledge_docs,
        brand_aliases=brand_aliases,
    )

    return {
        "target_url": url,
        "overall_score": overall_score,
        "seo_score": seo_score,
        "ai_readiness_score": ai_score,
        "summary_plain": summary_plain,
        "checks": checks,
        "crawled_meta": crawled_meta,
        "pages_crawled": pages_crawled,
        "llms_txt": llms_txt,
        "llms_full_txt": llms_full_txt,
        "schema_json_ld": schema_ld,
        "robots_analysis": robots_analysis,
    }

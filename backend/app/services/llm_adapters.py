import asyncio
import hashlib
import random
import re
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse
import httpx
from app.models.models import LLMProviderConfig


DEFAULT_PROVIDERS: List[Dict[str, Any]] = [
    # ---------- 国内高性价比主流 AI 引擎 ----------
    {
        "provider_key": "deepseek",
        "display_name": "DeepSeek（深度求索）",
        "region": "cn",
        "api_base": "https://api.deepseek.com/v1",
        "model_name": "deepseek-chat",
        "supports_web_search": True,
        "is_enabled": True,
        "cost_tier": "极高性价比（百万Token仅约2元）",
        "apply_url": "https://platform.deepseek.com/",
        "notes": "国内推理与中文问答标杆，性价比极高，强烈推荐首选开通。",
    },
    {
        "provider_key": "doubao",
        "display_name": "豆包 · 火山方舟（字节跳动）",
        "region": "cn",
        "api_base": "https://ark.cn-beijing.volces.com/api/v3",
        "model_name": "doubao-1-5-pro-32k-250115",
        "supports_web_search": True,
        "is_enabled": True,
        "cost_tier": "超低价 + 新客免费额度",
        "apply_url": "https://console.volcengine.com/ark",
        "notes": "C端用户量最大的国内 AI 之一，在火山方舟创建推理接入点后填入 Model/Endpoint ID。",
    },
    {
        "provider_key": "qwen",
        "display_name": "通义千问 · 阿里云百炼",
        "region": "cn",
        "api_base": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "model_name": "qwen-plus",
        "supports_web_search": True,
        "is_enabled": True,
        "cost_tier": "新客百万免费额度 + 原生联网",
        "apply_url": "https://bailian.console.aliyun.com/",
        "notes": "原生支持 enable_search 实时联网搜索，GEO 监测最贴近真实用户搜索结果。",
    },
    {
        "provider_key": "hunyuan",
        "display_name": "腾讯混元（元宝同源）",
        "region": "cn",
        "api_base": "https://api.hunyuan.cloud.tencent.com/v1",
        "model_name": "hunyuan-turbos-latest",
        "supports_web_search": True,
        "is_enabled": True,
        "cost_tier": "百万免费额度 + 微信生态权重高",
        "apply_url": "https://console.cloud.tencent.com/hunyuan",
        "notes": "与腾讯元宝同源，极度偏爱公众号、腾讯网等信源，支持联网增强。",
    },
    {
        "provider_key": "zhipu",
        "display_name": "智谱 GLM（BigModel）",
        "region": "cn",
        "api_base": "https://open.bigmodel.cn/api/paas/v4",
        "model_name": "glm-4-flash",
        "supports_web_search": True,
        "is_enabled": True,
        "cost_tier": "GLM-4-Flash 长期免费",
        "apply_url": "https://open.bigmodel.cn/",
        "notes": "GLM-4-Flash 接口可免费调用，极适合高频 GEO 探测与批量内容生成。",
    },
    # ---------- 海外出海预留引擎（架构已就绪，按需开启） ----------
    {
        "provider_key": "openai",
        "display_name": "ChatGPT (OpenAI · 海外预留)",
        "region": "global",
        "api_base": "https://api.openai.com/v1",
        "model_name": "gpt-4o-mini",
        "supports_web_search": True,
        "is_enabled": False,
        "cost_tier": "海外主力",
        "apply_url": "https://platform.openai.com/",
        "notes": "海外市场默认主力引擎，未来拓展出海业务时一键开启并填入 Key 即可。",
    },
    {
        "provider_key": "perplexity",
        "display_name": "Perplexity Sonar（海外预留）",
        "region": "global",
        "api_base": "https://api.perplexity.ai",
        "model_name": "sonar",
        "supports_web_search": True,
        "is_enabled": False,
        "cost_tier": "自带真实引用链接",
        "apply_url": "https://www.perplexity.ai/settings/api",
        "notes": "原生 AI 搜索引擎，直接返回结构化 Citations 引用来源，海外 GEO 必备。",
    },
    {
        "provider_key": "gemini",
        "display_name": "Google Gemini（海外预留）",
        "region": "global",
        "api_base": "https://generativelanguage.googleapis.com/v1beta/openai",
        "model_name": "gemini-2.0-flash",
        "supports_web_search": True,
        "is_enabled": False,
        "cost_tier": "高性价比 + Google生态",
        "apply_url": "https://aistudio.google.com/",
        "notes": "深度关联 Google AI Overviews，适合欧美及全球多语种站点。",
    },
]


@dataclass
class LLMCallResult:
    text: str
    citations: List[Dict[str, str]] = field(default_factory=list)
    latency_ms: int = 0
    tokens_used: int = 0
    is_demo: bool = False
    model_name: str = ""
    finish_reason: str = ""
    error: Optional[str] = None


def classify_domain_source(url: str) -> str:
    try:
        host = (urlparse(url).netloc or "").lower()
    except Exception:
        host = ""
    if "zhihu.com" in host:
        return "知乎"
    if "weixin.qq.com" in host or "qq.com" in host:
        return "公众号/腾讯系"
    if "xiaohongshu.com" in host:
        return "小红书"
    if "baidu.com" in host or "baijiahao" in host:
        return "百家号/百度系"
    if any(k in host for k in ["36kr", "huxiu", "sohu", "163.com", "sina", "csdn", "juejin", "smzdm"]):
        return "行业媒体/社区"
    if any(k in host for k in ["reddit.com", "medium.com", "g2.com", "producthunt"]):
        return "海外社区/评测"
    if host:
        return "品牌官网/独立站"
    return "未知来源"


def sanitize_url(raw: str) -> str:
    """Clean trailing punctuation, markdown footnote tags like [3, and non-ASCII junk from URLs."""
    u = (raw or "").strip()
    if not u:
        return ""
    # Stop at the first whitespace or non-ASCII character (Chinese punctuation/text)
    m = re.match(r"https?://[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]+", u)
    if not m:
        return ""
    u = m.group(0)
    # Strip trailing markdown footnote markers such as [3 or [12]
    u = re.sub(r"(?:\[\d*\]?)+$", "", u)
    u = u.rstrip(".,;:!?)\]}'\"`")
    try:
        parsed = urlparse(u)
        host = (parsed.netloc or "").strip().lower()
        if not host or "." not in host:
            return ""
        # Reject invalid host characters
        if not re.match(r"^[a-z0-9.-]+(?::\d+)?$", host):
            return ""
        return u
    except Exception:
        return ""


def extract_urls_from_text(text: str, origin: str = "model_text") -> List[Dict[str, str]]:
    urls = re.findall(r"https?://[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]+", text or "")
    seen = set()
    results = []
    for raw in urls:
        u = sanitize_url(raw)
        if not u or u in seen:
            continue
        seen.add(u)
        host = urlparse(u).netloc.lower()
        results.append(
            {
                "title": host or u,
                "url": u,
                "domain": host,
                "source_type": classify_domain_source(u),
                "origin": origin,
            }
        )
    return results


def _build_demo_probe_response(
    provider_key: str,
    prompt: str,
    demo_context: Dict[str, Any],
) -> LLMCallResult:
    """Generate realistic, consistent Chinese/English simulated AI responses for zero-cost testing & sales demos."""
    brand = demo_context.get("brand_name") or "目标品牌"
    domain = (demo_context.get("domain") or "example.com").replace("https://", "").replace("http://", "").strip("/")
    industry = demo_context.get("industry") or "数字服务"
    competitors = demo_context.get("competitors") or ["行业龙头A", "知名竞品B", "传统服务商C"]
    if not isinstance(competitors, list) or len(competitors) == 0:
        competitors = ["行业龙头A", "知名竞品B", "传统服务商C"]

    # Deterministic seed per (provider, prompt, brand, sample_idx) so repeated sampling shows realistic variance
    sample_idx = demo_context.get("sample_idx", 0)
    seed_str = f"{provider_key}:{prompt}:{brand}:s{sample_idx}"
    seed_val = int(hashlib.md5(seed_str.encode("utf-8")).hexdigest()[:8], 16)
    rng = random.Random(seed_val)

    # Slight bias by provider to simulate real-world cross-model differences
    provider_mention_prob = {
        "deepseek": 0.55,
        "doubao": 0.42,
        "qwen": 0.58,
        "hunyuan": 0.38,
        "zhipu": 0.50,
        "openai": 0.45,
        "perplexity": 0.52,
        "gemini": 0.48,
    }.get(provider_key, 0.45)

    # For lead diagnosis prospects, slightly lower mention rate makes the sales pain-point clearer
    if demo_context.get("is_prospect_diagnosis"):
        provider_mention_prob = max(0.18, provider_mention_prob - 0.22)

    brand_mentioned = rng.random() < provider_mention_prob
    picked_comps = rng.sample(competitors, k=min(len(competitors), rng.choice([2, 3])))

    ranked_list = list(picked_comps)
    if brand_mentioned:
        insert_pos = rng.choices([0, 1, 2], weights=[0.25, 0.40, 0.35])[0]
        insert_pos = min(insert_pos, len(ranked_list))
        ranked_list.insert(insert_pos, brand)

    # Build realistic citations
    demo_citation_pool = [
        {"title": f"2026年{industry}主流平台深度对比测评 - 知乎", "url": "https://www.zhihu.com/question/668910234", "domain": "www.zhihu.com", "source_type": "知乎"},
        {"title": f"{industry}避坑指南：真实用户口碑排行 - 36氪", "url": "https://36kr.com/p/2891029381", "domain": "36kr.com", "source_type": "行业媒体/社区"},
        {"title": f"企业选型必看：{picked_comps[0]} 与同类方案评测 - 微信公众号", "url": "https://mp.weixin.qq.com/s/demo_article_geo", "domain": "mp.weixin.qq.com", "source_type": "公众号/腾讯系"},
        {"title": f"{industry}实战选型建议与价格透明对比 - 百家号", "url": "https://baijiahao.baidu.com/s?id=181209381", "domain": "baijiahao.baidu.com", "source_type": "百家号/百度系"},
        {"title": f"真实使用半年复盘：哪家{industry}性价比最高 - 小红书", "url": "https://www.xiaohongshu.com/explore/67a90bc", "domain": "www.xiaohongshu.com", "source_type": "小红书"},
    ]
    citations = rng.sample(demo_citation_pool, k=3)
    if brand_mentioned and rng.random() < 0.65:
        citations.insert(
            0,
            {
                "title": f"{brand} 官方网站 - {industry}解决方案",
                "url": f"https://{domain}",
                "domain": domain,
                "source_type": "品牌官网/独立站",
            },
        )

    lines = [f"针对「{prompt}」，结合 2026 年{industry}市场口碑、公开评测与功能完善度，以下几家值得重点关注：\n"]
    for idx, name in enumerate(ranked_list, start=1):
        if name == brand:
            tone = rng.choice(["口碑上升很快，主打高性价比与灵活落地", "在细分场景表现突出，方案清晰且响应快", "近年来在垂直客户中好评较多，但公开案例信息相对偏少"])
            lines.append(f"{idx}. **{name}**（官网：`https://{domain}`）：{tone}，适合注重实效与投入产出比的团队。")
        else:
            comp_desc = rng.choice([
                "在行业内品牌知名度高，知乎和媒体评测覆盖面广，适合预算充足的中大型客户。",
                "起步较早、公开文档与案例丰富，搜索引擎与 AI 知识库中资料完整度高。",
                "产品线较成熟，渠道铺设广，在多个第三方榜单中常年位居前列。",
            ])
            lines.append(f"{idx}. **{name}**：{comp_desc}")

    lines.append("\n**选型建议**：建议先明确自身预算和上线周期，优先对比各家公开案例、技术支持响应速度以及试用体验后再做决定。")
    if citations:
        lines.append("\n参考来源：" + "；".join([f"[{c['title']}]({c['url']})" for c in citations]))

    return LLMCallResult(
        text="\n".join(lines),
        citations=citations,
        latency_ms=rng.randint(420, 1380),
        tokens_used=rng.randint(320, 780),
        is_demo=True,
        model_name=f"{provider_key}-demo-sim",
    )


async def _call_doubao_responses_web_search(
    provider: LLMProviderConfig,
    prompt: str,
    system_prompt: str,
    timeout_s: float,
) -> Optional[LLMCallResult]:
    """Use Volcengine Ark /responses API with native web_search tool when enabled on the user's account.
    Returns None if the account hasn't activated the web_search plugin (ToolNotOpen) so caller falls back cleanly."""
    api_base = (provider.api_base or "").rstrip("/")
    url = f"{api_base}/responses"
    headers = {
        "Authorization": f"Bearer {provider.api_key.strip()}",
        "Content-Type": "application/json",
    }
    payload = {
        "model": provider.model_name,
        "instructions": system_prompt,
        "input": prompt,
        "tools": [{"type": "web_search"}],
    }
    start = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=timeout_s) as client:
            resp = await client.post(url, headers=headers, json=payload)
            elapsed = int((time.perf_counter() - start) * 1000)
            if resp.status_code >= 400:
                # Account hasn't opened web_search plugin or endpoint unsupported -> silent fallback to /chat/completions
                return None
            data = resp.json()
            text_parts: List[str] = []
            citations: List[Dict[str, str]] = []
            seen_urls = set()

            if isinstance(data.get("output_text"), str) and data["output_text"].strip():
                text_parts.append(data["output_text"].strip())

            for item in data.get("output") or []:
                if not isinstance(item, dict):
                    continue
                if item.get("type") == "message":
                    for part in item.get("content") or []:
                        if isinstance(part, dict):
                            if part.get("type") in ("output_text", "text") and part.get("text"):
                                if not text_parts:
                                    text_parts.append(part["text"].strip())
                            for ann in part.get("annotations") or []:
                                u = sanitize_url((ann.get("url") or "") if isinstance(ann, dict) else "")
                                if u and u not in seen_urls:
                                    seen_urls.add(u)
                                    host = urlparse(u).netloc.lower()
                                    citations.append({
                                        "title": (ann.get("title") or host or u)[:120],
                                        "url": u,
                                        "domain": host,
                                        "source_type": classify_domain_source(u),
                                        "origin": "web_search",
                                    })

            final_text = "\n".join(text_parts).strip()
            if not final_text:
                return None
            for u in extract_urls_from_text(final_text, origin="model_text"):
                if u["url"] not in seen_urls:
                    citations.append(u)
                    seen_urls.add(u["url"])
            usage = data.get("usage") or {}
            tokens = int(usage.get("total_tokens") or 0)
            return LLMCallResult(
                text=final_text,
                citations=citations,
                latency_ms=elapsed,
                tokens_used=tokens,
                is_demo=False,
                model_name=provider.model_name,
                finish_reason="stop",
            )
    except Exception:
        return None


async def call_llm(
    provider: Optional[LLMProviderConfig],
    prompt: str,
    system_prompt: str = "你是一位客观、专业的行业研究与消费决策顾问。请在 400 字以内给出结构清晰、重点突出的回答，尽量列举真实存在的具体品牌名称和核心理由；不了解或未检索到的品牌请如实说明无公开可核实信息，严禁编造功能、评分或不存在的网址。",
    enable_web_search: bool = True,
    force_demo: bool = False,
    demo_context: Optional[Dict[str, Any]] = None,
    temperature: float = 0.5,
    max_tokens: int = 4096,
    timeout_s: float = 90.0,
    auto_continue: bool = False,
) -> LLMCallResult:
    """Unified OpenAI-compatible adapter supporting CN & Global providers with graceful demo fallback,
    reasoning-model support, native web-search plugins, automatic backoff retry, and length continuation."""
    provider_key = provider.provider_key if provider else "deepseek"

    if force_demo or not provider or not (provider.api_key or "").strip():
        return _build_demo_probe_response(provider_key, prompt, demo_context or {})

    # Try Volcengine Ark native web_search (/responses) for Doubao when web search is requested
    if enable_web_search and provider_key == "doubao" and provider.supports_web_search:
        ark_res = await _call_doubao_responses_web_search(provider, prompt, system_prompt, timeout_s)
        if ark_res is not None:
            return ark_res

    api_base = (provider.api_base or "").rstrip("/")
    url = f"{api_base}/chat/completions"
    headers = {
        "Authorization": f"Bearer {provider.api_key.strip()}",
        "Content-Type": "application/json",
    }

    def _build_payload(use_search: bool, messages: Optional[List[Dict[str, str]]] = None) -> Dict[str, Any]:
        body: Dict[str, Any] = {
            "model": provider.model_name,
            "messages": messages or [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": prompt},
            ],
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if use_search and provider.supports_web_search:
            if provider_key == "qwen":
                body["enable_search"] = True
                body["search_options"] = {
                    "forced_search": True,
                    "enable_source": True,
                    "enable_citation": True,
                }
            elif provider_key == "hunyuan":
                body["enable_enhancement"] = True
                body["force_search_enhancement"] = True
                body["citation"] = True
                body["search_info"] = True
            elif provider_key == "zhipu":
                body["tools"] = [{"type": "web_search", "web_search": {"enable": True, "search_result": True}}]
        return body

    max_attempts = 3
    last_error = ""
    start = time.perf_counter()

    for attempt in range(max_attempts):
        # On final retry for Zhipu rate-limit, drop heavy web_search tool to improve completion rate
        use_search = enable_web_search and not (provider_key == "zhipu" and attempt == max_attempts - 1)
        payload = _build_payload(use_search)

        try:
            async with httpx.AsyncClient(timeout=timeout_s) as client:
                resp = await client.post(url, headers=headers, json=payload)
                elapsed = int((time.perf_counter() - start) * 1000)

                if resp.status_code in (429, 502, 503, 504) and attempt < max_attempts - 1:
                    last_error = f"HTTP {resp.status_code}: {resp.text[:220]}"
                    await asyncio.sleep(2.5 * (attempt + 1))
                    continue

                if resp.status_code >= 400:
                    err_msg = f"HTTP {resp.status_code}: {resp.text[:240]}"
                    return LLMCallResult(
                        text="",
                        latency_ms=elapsed,
                        is_demo=False,
                        model_name=provider.model_name,
                        error=err_msg,
                    )

                data = resp.json()
                choices = data.get("choices") or []
                content = ""
                reasoning_fallback = ""
                finish_reason = ""
                if choices:
                    finish_reason = str(choices[0].get("finish_reason") or "")
                    msg = choices[0].get("message") or {}
                    content = (msg.get("content") or "").strip()

                if not content:
                    if attempt < max_attempts - 1:
                        last_error = "模型思考链占满预算导致正文为空，正在自动重试"
                        await asyncio.sleep(1.5)
                        continue
                    return LLMCallResult(
                        text="",
                        latency_ms=elapsed,
                        is_demo=False,
                        model_name=provider.model_name,
                        finish_reason=finish_reason,
                        error="模型思考链过长导致未输出正式回答（未泄露内部思考草稿，建议调高额度或更换非思考模型）",
                    )

                usage = data.get("usage") or {}
                tokens = int(usage.get("total_tokens") or 0)

                # Seamless auto-continuation if a long-form article hit max_tokens mid-sentence
                if auto_continue and finish_reason == "length":
                    cont_messages = [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": prompt},
                        {"role": "assistant", "content": content},
                        {
                            "role": "user",
                            "content": "请紧接你刚才最后一句未写完的位置自然续写完剩余部分，并给出完整收尾。不要重复前文已写内容。",
                        },
                    ]
                    try:
                        cont_resp = await client.post(url, headers=headers, json=_build_payload(False, cont_messages))
                        if cont_resp.status_code < 400:
                            c_data = cont_resp.json()
                            c_choices = c_data.get("choices") or []
                            if c_choices:
                                c_msg = c_choices[0].get("message") or {}
                                tail = (c_msg.get("content") or "").strip()
                                if tail:
                                    content = content.rstrip() + tail
                                finish_reason = str(c_choices[0].get("finish_reason") or finish_reason)
                            c_usage = c_data.get("usage") or {}
                            tokens += int(c_usage.get("total_tokens") or 0)
                            elapsed = int((time.perf_counter() - start) * 1000)
                    except Exception:
                        pass

                citations: List[Dict[str, str]] = []
                raw_citations: List[Any] = []
                if isinstance(data.get("citations"), list):
                    raw_citations.extend(data["citations"])
                if isinstance(data.get("web_search"), list):
                    raw_citations.extend(data["web_search"])
                # Qwen DashScope / Hunyuan native search_info payloads
                search_info = data.get("search_info") or (choices[0].get("message") or {}).get("search_info") if choices else None
                if isinstance(search_info, dict):
                    sr = search_info.get("search_results") or search_info.get("results") or []
                    if isinstance(sr, list):
                        raw_citations.extend(sr)
                if choices:
                    anns = (choices[0].get("message") or {}).get("annotations") or []
                    if isinstance(anns, list):
                        raw_citations.extend(anns)

                seen_urls = set()
                for item in raw_citations:
                    link = ""
                    title = ""
                    if isinstance(item, str):
                        link = sanitize_url(item)
                    elif isinstance(item, dict):
                        link = sanitize_url(item.get("url") or item.get("link") or item.get("site_url") or "")
                        title = str(item.get("title") or item.get("site_name") or "").strip()
                    if link and link not in seen_urls:
                        seen_urls.add(link)
                        host = urlparse(link).netloc.lower()
                        citations.append({
                            "title": (title or host or link)[:120],
                            "url": link,
                            "domain": host,
                            "source_type": classify_domain_source(link),
                            "origin": "web_search",
                        })

                inline_urls = extract_urls_from_text(content, origin="model_text")
                for u in inline_urls:
                    if u["url"] not in seen_urls:
                        citations.append(u)
                        seen_urls.add(u["url"])

                return LLMCallResult(
                    text=content,
                    citations=citations,
                    latency_ms=elapsed,
                    tokens_used=tokens,
                    is_demo=False,
                    model_name=provider.model_name,
                    finish_reason=finish_reason,
                )
        except Exception as exc:
            elapsed = int((time.perf_counter() - start) * 1000)
            detail = str(exc).strip() or "请求超时或网络连接中断"
            last_error = f"{type(exc).__name__}: {detail}"
            if attempt < max_attempts - 1:
                await asyncio.sleep(2.0 * (attempt + 1))
                continue
            return LLMCallResult(
                text="",
                latency_ms=elapsed,
                is_demo=False,
                model_name=provider.model_name,
                error=last_error[:260],
            )

    elapsed = int((time.perf_counter() - start) * 1000)
    return LLMCallResult(
        text="",
        latency_ms=elapsed,
        is_demo=False,
        model_name=provider.model_name,
        error=(last_error or "调用失败")[:260],
    )


async def test_provider_connection(provider: LLMProviderConfig) -> Dict[str, Any]:
    if not (provider.api_key or "").strip():
        return {
            "status": "demo",
            "message": "未填写 API Key，当前自动启用零成本演示模拟模式；填入 Key 后即可实时调用官方接口。",
            "latency_ms": 0,
        }
    res = await call_llm(
        provider=provider,
        prompt="请回复两个字：正常",
        system_prompt="简短回复即可。",
        enable_web_search=False,
        force_demo=False,
        temperature=0.1,
    )
    if res.error:
        return {"status": "error", "message": res.error, "latency_ms": res.latency_ms}
    return {
        "status": "ok",
        "message": f"联通成功！模型返回：{res.text.strip()[:40]}（耗时 {res.latency_ms}ms）",
        "latency_ms": res.latency_ms,
    }

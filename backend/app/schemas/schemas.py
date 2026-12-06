from datetime import datetime
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


# ---------- Auth & SaaS ----------
class RegisterRequest(BaseModel):
    email: str
    password: str = Field(min_length=6)
    name: str
    company_name: str


class LoginRequest(BaseModel):
    email: str
    password: str


class WhiteLabelUpdate(BaseModel):
    wl_brand_name: Optional[str] = None
    wl_slogan: Optional[str] = None
    wl_logo_url: Optional[str] = None
    wl_contact_name: Optional[str] = None
    wl_contact_phone: Optional[str] = None
    wl_contact_wechat: Optional[str] = None
    wl_footer_note: Optional[str] = None


class PlanUpgradeRequest(BaseModel):
    plan_code: str


# ---------- LLM Providers ----------
class ProviderUpdateRequest(BaseModel):
    api_base: Optional[str] = None
    api_key: Optional[str] = None
    model_name: Optional[str] = None
    supports_web_search: Optional[bool] = None
    is_enabled: Optional[bool] = None
    notes: Optional[str] = None


# ---------- Projects & Knowledge ----------
class ProjectCreate(BaseModel):
    name: str
    brand_name: str
    domain: str
    industry: str = "互联网/SaaS"
    region: str = "cn"
    description: str = ""
    target_audience: str = ""
    competitors: List[str] = Field(default_factory=list)
    brand_keywords: List[str] = Field(default_factory=list)
    brand_aliases: List[str] = Field(default_factory=list)


class ProjectUpdate(BaseModel):
    name: Optional[str] = None
    brand_name: Optional[str] = None
    domain: Optional[str] = None
    industry: Optional[str] = None
    region: Optional[str] = None
    description: Optional[str] = None
    target_audience: Optional[str] = None
    competitors: Optional[List[str]] = None
    brand_keywords: Optional[List[str]] = None
    brand_aliases: Optional[List[str]] = None
    auto_probe_enabled: Optional[bool] = None
    autopilot_enabled: Optional[bool] = None
    autopilot_interval_days: Optional[int] = None
    autopilot_auto_publish: Optional[bool] = None


class KnowledgeDocCreate(BaseModel):
    title: str
    doc_type: str = "product"
    content: str


# ---------- GEO Monitoring ----------
class PromptCreate(BaseModel):
    question: str
    intent_type: str = "recommendation"


class PromptBatchGenerateRequest(BaseModel):
    count: int = 8


class RealDemandMineRequest(BaseModel):
    seed: str = ""
    refine_with_ai: bool = False
    limit: int = Field(default=24, ge=5, le=40)


class PromptBatchImportRequest(BaseModel):
    items: List[PromptCreate] = Field(default_factory=list)


class GeoProbeTriggerRequest(BaseModel):
    prompt_ids: Optional[List[int]] = None
    provider_keys: Optional[List[str]] = None
    samples_per_prompt: int = Field(default=1, ge=1, le=3)
    use_llm_judge: bool = True
    force_demo: bool = False


# ---------- SEO Audit ----------
class SeoAuditTriggerRequest(BaseModel):
    target_url: Optional[str] = None
    max_pages: int = Field(default=10, ge=1, le=25)


# ---------- AutoGEO Teardown & Autopilot ----------
class CompetitorTeardownRequest(BaseModel):
    source_url: str
    competitor_name: str = ""
    target_prompt: str = ""
    auto_generate_counter: bool = False


class AutopilotConfigUpdate(BaseModel):
    autopilot_enabled: bool
    autopilot_interval_days: int = Field(default=7, ge=1, le=30)
    autopilot_auto_publish: bool = False


class AutopilotRunRequest(BaseModel):
    force_demo: bool = False
    max_counter_articles: int = Field(default=1, ge=1, le=3)


# ---------- Content & Auto Publish ----------
class TopicMineRequest(BaseModel):
    seed_topic: str = ""
    count: int = 8


class ContentGenerateRequest(BaseModel):
    title: Optional[str] = None
    target_keyword: str = ""
    target_prompt: str = ""
    article_type: str = "geo_guide"  # geo_guide, comparison, faq
    provider_key: Optional[str] = None


class ContentRewriteRequest(BaseModel):
    source_url: Optional[str] = None
    raw_text: Optional[str] = None
    target_keyword: str = ""
    provider_key: Optional[str] = None


class ContentUpdateRequest(BaseModel):
    title: Optional[str] = None
    slug: Optional[str] = None
    content_markdown: Optional[str] = None
    content_html: Optional[str] = None
    meta_title: Optional[str] = None
    meta_description: Optional[str] = None
    status: Optional[str] = None


class PublishChannelCreate(BaseModel):
    name: str
    channel_type: str = "webhook"  # webhook | wordpress
    endpoint_url: str
    http_method: str = "POST"
    auth_type: str = "bearer"  # bearer | header | basic | none
    auth_header_name: str = "Authorization"
    auth_token: str = ""
    custom_headers: Dict[str, Any] = Field(default_factory=dict)
    field_mapping: Dict[str, str] = Field(default_factory=dict)


class PublishTriggerRequest(BaseModel):
    channel_id: int
    publish_status: str = "publish"  # draft | publish


# ---------- Citations Matrix ----------
class CitationCreate(BaseModel):
    platform: str
    title: str
    url: str = ""
    content_draft: str = ""
    status: str = "planned"
    notes: str = ""


class CitationUpdate(BaseModel):
    title: Optional[str] = None
    url: Optional[str] = None
    content_draft: Optional[str] = None
    status: Optional[str] = None
    is_indexed_search: Optional[bool] = None
    is_cited_by_ai: Optional[bool] = None
    cited_providers: Optional[List[str]] = None
    notes: Optional[str] = None


class CitationAdaptRequest(BaseModel):
    platform: str  # zhihu, wechat, xiaohongshu, baijiahao, media
    topic: str = ""
    source_article_id: Optional[int] = None
    provider_key: Optional[str] = None


# ---------- Ground-Promotion Lead Diagnosis Report ----------
class LeadDiagnosisCreate(BaseModel):
    prospect_brand: str
    prospect_domain: str
    industry: str
    competitors: List[str] = Field(default_factory=list)
    region: str = "cn"
    custom_prompts: List[str] = Field(default_factory=list)
    force_demo: bool = False


# ---------- Search Engine Indexing Push (Baidu / IndexNow / Bing) ----------
class IndexingConfigUpdate(BaseModel):
    baidu_site_url: Optional[str] = None
    baidu_push_token: Optional[str] = None
    indexnow_enabled: Optional[bool] = None
    indexnow_key: Optional[str] = None
    bing_api_key: Optional[str] = None
    sitemap_url: Optional[str] = None
    auto_push_on_publish: Optional[bool] = None


class IndexingPushRequest(BaseModel):
    urls: List[str] = Field(default_factory=list)
    engines: List[str] = Field(default_factory=lambda: ["indexnow", "baidu", "bing"])


class SitemapDiscoverRequest(BaseModel):
    sitemap_url: Optional[str] = None
    max_urls: int = Field(default=50, ge=1, le=200)

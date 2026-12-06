from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
)
from sqlalchemy.orm import relationship
from app.core.database import Base


def utcnow():
    return datetime.now(timezone.utc)


class SubscriptionPlan(Base):
    __tablename__ = "subscription_plans"

    id = Column(Integer, primary_key=True, index=True)
    code = Column(String(50), unique=True, nullable=False, index=True)  # trial, pro, agency
    name = Column(String(100), nullable=False)
    price_monthly = Column(Integer, default=0)  # RMB
    max_projects = Column(Integer, default=3)
    monthly_probe_quota = Column(Integer, default=100)
    monthly_content_quota = Column(Integer, default=20)
    monthly_report_quota = Column(Integer, default=5)
    allow_white_label = Column(Boolean, default=False)
    allow_auto_publish = Column(Boolean, default=True)
    description = Column(Text, default="")


class Tenant(Base):
    __tablename__ = "tenants"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    plan_code = Column(String(50), ForeignKey("subscription_plans.code"), default="agency")
    # Monthly usage counters
    used_probes_month = Column(Integer, default=0)
    used_contents_month = Column(Integer, default=0)
    used_reports_month = Column(Integer, default=0)

    # White-label settings for ground promotion (地推白标配置)
    wl_brand_name = Column(String(120), default="星枢智搜 · GEO增长实验室")
    wl_slogan = Column(String(200), default="让品牌在 AI 搜索时代成为第一推荐")
    wl_logo_url = Column(String(500), default="")
    wl_contact_name = Column(String(80), default="增长顾问")
    wl_contact_phone = Column(String(50), default="")
    wl_contact_wechat = Column(String(80), default="")
    wl_footer_note = Column(String(300), default="本报告由星枢 GEO 智能监测引擎自动生成，数据仅供参考与优化决策使用。")

    created_at = Column(DateTime(timezone=True), default=utcnow)

    plan = relationship("SubscriptionPlan")
    users = relationship("User", back_populates="tenant", cascade="all, delete-orphan")
    projects = relationship("Project", back_populates="tenant", cascade="all, delete-orphan")


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    email = Column(String(180), unique=True, nullable=False, index=True)
    name = Column(String(100), nullable=False)
    hashed_password = Column(String(255), nullable=False)
    role = Column(String(30), default="owner")  # superadmin, owner, member
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    tenant = relationship("Tenant", back_populates="users")


class LLMProviderConfig(Base):
    __tablename__ = "llm_provider_configs"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    provider_key = Column(String(50), nullable=False, index=True)  # deepseek, doubao, qwen, hunyuan, zhipu, openai, perplexity, gemini
    display_name = Column(String(100), nullable=False)
    region = Column(String(20), default="cn")  # cn | global
    api_base = Column(String(300), default="")
    api_key = Column(String(500), default="")
    model_name = Column(String(120), default="")
    supports_web_search = Column(Boolean, default=True)
    is_enabled = Column(Boolean, default=True)
    cost_tier = Column(String(40), default="极高性价比")
    apply_url = Column(String(300), default="")
    notes = Column(String(300), default="")
    last_test_status = Column(String(30), default="untested")  # untested, ok, error, demo
    last_test_message = Column(String(300), default="")
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class Project(Base):
    __tablename__ = "projects"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    brand_name = Column(String(120), nullable=False)
    domain = Column(String(255), nullable=False)
    industry = Column(String(100), default="互联网/SaaS")
    region = Column(String(20), default="cn")  # cn | global
    description = Column(Text, default="")
    target_audience = Column(String(255), default="")
    competitors = Column(JSON, default=list)  # ["竞品A", "竞品B"]
    brand_keywords = Column(JSON, default=list)  # ["核心词1", "核心词2"]
    brand_aliases = Column(JSON, default=list)  # ["简称", "英文名"] (borrowed from AI2HU/gego)
    auto_probe_enabled = Column(Boolean, default=False)
    autopilot_enabled = Column(Boolean, default=False)
    autopilot_interval_days = Column(Integer, default=7)
    autopilot_auto_publish = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    tenant = relationship("Tenant", back_populates="projects")


class KnowledgeDoc(Base):
    __tablename__ = "knowledge_docs"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    doc_type = Column(String(50), default="product")  # product, case_study, faq, pricing, brand_story
    content = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class PromptTemplate(Base):
    __tablename__ = "prompt_templates"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    question = Column(String(500), nullable=False)
    intent_type = Column(String(50), default="recommendation")  # recommendation, comparison, review, tutorial, brand
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class GeoProbeRun(Base):
    __tablename__ = "geo_probe_runs"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    status = Column(String(30), default="completed")  # running, completed, failed
    total_probes = Column(Integer, default=0)
    mention_count = Column(Integer, default=0)
    top1_count = Column(Integer, default=0)
    visibility_rate = Column(Float, default=0.0)  # 0~100 (Organic discovery rate on non-branded queries)
    top1_rate = Column(Float, default=0.0)        # 0~100
    avg_sentiment_score = Column(Float, default=0.0)  # 0~100 (0 = no verified samples)
    organic_probes = Column(Integer, default=0)
    organic_mentions = Column(Integer, default=0)
    branded_probes = Column(Integer, default=0)
    branded_verified = Column(Integer, default=0)
    confusion_count = Column(Integer, default=0)  # entity_confusion + hallucinated
    providers_used = Column(JSON, default=list)
    samples_per_prompt = Column(Integer, default=1)
    is_demo = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class GeoProbeResult(Base):
    __tablename__ = "geo_probe_results"

    id = Column(Integer, primary_key=True, index=True)
    run_id = Column(Integer, ForeignKey("geo_probe_runs.id"), nullable=False, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    prompt_id = Column(Integer, ForeignKey("prompt_templates.id"), nullable=True)
    question = Column(String(500), nullable=False)
    provider_key = Column(String(50), nullable=False)
    provider_name = Column(String(100), nullable=False)
    model_name = Column(String(120), default="")
    is_demo = Column(Boolean, default=False)
    is_branded_query = Column(Boolean, default=False)
    verification_status = Column(String(30), default="not_mentioned")  # verified_match, not_mentioned, brand_unknown, entity_confusion, hallucinated, error
    raw_answer = Column(Text, default="")
    brand_mentioned = Column(Boolean, default=False)
    brand_rank = Column(Integer, nullable=True)  # 1, 2, 3... or None
    sentiment = Column(String(20), default="neutral")  # positive, neutral, negative
    judge_reason = Column(String(400), default="")
    used_llm_judge = Column(Boolean, default=False)
    competitors_mentioned = Column(JSON, default=list)
    citations = Column(JSON, default=list)  # [{"title": ..., "url": ..., "domain": ..., "source_type": ..., "origin": "web_search"|"model_text"}]
    latency_ms = Column(Integer, default=0)
    tokens_used = Column(Integer, default=0)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class SeoAuditReport(Base):
    __tablename__ = "seo_audit_reports"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    target_url = Column(String(500), nullable=False)
    overall_score = Column(Integer, default=0)
    seo_score = Column(Integer, default=0)
    ai_readiness_score = Column(Integer, default=0)
    summary_plain = Column(Text, default="")
    checks = Column(JSON, default=list)  # list of plain-language issue cards
    crawled_meta = Column(JSON, default=dict)
    pages_crawled = Column(JSON, default=list)  # multi-page crawl details (agentic-seo / BlogPilot)
    llms_txt = Column(Text, default="")
    llms_full_txt = Column(Text, default="")
    schema_json_ld = Column(Text, default="")
    robots_analysis = Column(JSON, default=dict)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class ContentArticle(Base):
    __tablename__ = "content_articles"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    title = Column(String(300), nullable=False)
    slug = Column(String(200), default="")
    target_keyword = Column(String(200), default="")
    target_prompt = Column(String(400), default="")
    article_type = Column(String(50), default="geo_guide")  # geo_guide, comparison, faq, rewrite, counter_strike
    content_markdown = Column(Text, default="")
    content_html = Column(Text, default="")
    meta_title = Column(String(300), default="")
    meta_description = Column(String(500), default="")
    faq_items = Column(JSON, default=list)
    schema_json_ld = Column(Text, default="")
    geo_score = Column(Integer, default=85)
    ai_trace_score = Column(Integer, default=82)  # 0~100 human-likeness score (higher = less AI smell)
    de_ai_applied = Column(Boolean, default=False)
    fact_check_report = Column(JSON, default=dict)  # Anti-hallucination gate results
    status = Column(String(30), default="draft")  # draft, published, scheduled
    source_url = Column(String(500), default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class PublishChannel(Base):
    __tablename__ = "publish_channels"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    channel_type = Column(String(40), default="webhook")  # webhook, wordpress
    endpoint_url = Column(String(500), nullable=False)
    http_method = Column(String(10), default="POST")
    auth_type = Column(String(30), default="bearer")  # bearer, header, basic, none
    auth_header_name = Column(String(80), default="Authorization")
    auth_token = Column(String(500), default="")
    custom_headers = Column(JSON, default=dict)
    field_mapping = Column(JSON, default=dict)  # e.g. {"title": "title", "content": "content_html"}
    is_active = Column(Boolean, default=True)
    last_test_status = Column(String(30), default="untested")
    last_test_message = Column(String(300), default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)


class PublishLog(Base):
    __tablename__ = "publish_logs"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    article_id = Column(Integer, ForeignKey("content_articles.id"), nullable=False, index=True)
    channel_id = Column(Integer, ForeignKey("publish_channels.id"), nullable=False, index=True)
    status = Column(String(30), default="success")  # success, failed
    http_status = Column(Integer, nullable=True)
    response_body = Column(Text, default="")
    remote_url = Column(String(500), default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)


class CitationSource(Base):
    __tablename__ = "citation_sources"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    platform = Column(String(50), nullable=False)  # zhihu, wechat, xiaohongshu, baijiahao, media, baike, reddit, medium
    title = Column(String(300), nullable=False)
    url = Column(String(500), default="")
    content_draft = Column(Text, default="")
    status = Column(String(30), default="planned")  # planned, drafting, published
    is_indexed_search = Column(Boolean, default=False)
    is_cited_by_ai = Column(Boolean, default=False)
    cited_providers = Column(JSON, default=list)
    notes = Column(String(500), default="")
    published_at = Column(DateTime(timezone=True), nullable=True)
    last_checked_at = Column(DateTime(timezone=True), nullable=True)
    url_reachable = Column(Boolean, nullable=True)
    brand_verified_on_page = Column(Boolean, nullable=True)
    baidu_indexed = Column(Boolean, nullable=True)
    bing_indexed = Column(Boolean, nullable=True)
    cited_probe_count = Column(Integer, default=0)
    index_check_note = Column(String(400), default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)


class LeadDiagnosisReport(Base):
    __tablename__ = "lead_diagnosis_reports"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    share_token = Column(String(64), unique=True, nullable=False, index=True)
    prospect_brand = Column(String(120), nullable=False)
    prospect_domain = Column(String(255), nullable=False)
    industry = Column(String(100), nullable=False)
    competitors = Column(JSON, default=list)
    region = Column(String(20), default="cn")
    overall_score = Column(Integer, default=0)
    seo_score = Column(Integer, default=0)
    geo_score = Column(Integer, default=0)
    visibility_rate = Column(Float, default=0.0)
    top1_rate = Column(Float, default=0.0)
    status = Column(String(30), default="completed")
    is_demo_template = Column(Boolean, default=False)
    report_data = Column(JSON, default=dict)  # Full structured executive report JSON
    view_count = Column(Integer, default=0)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class CompetitorTeardown(Base):
    """AutoGEO-inspired reverse engineering of a competitor URL cited by AI."""
    __tablename__ = "competitor_teardowns"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    competitor_name = Column(String(120), default="")
    source_url = Column(String(600), nullable=False)
    target_prompt = Column(String(500), default="")
    page_title = Column(String(300), default="")
    signals = Column(JSON, default=dict)  # word_count, has_table, has_faq, has_schema, has_pricing...
    extracted_rules = Column(JSON, default=list)  # AutoGEO rules: why AI trusted this page
    attack_gaps = Column(JSON, default=list)  # Concrete gaps to beat it
    counter_article_id = Column(Integer, ForeignKey("content_articles.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class AutopilotRunLog(Base):
    """Autonomous GEO Agent execution trace (Detect -> Diagnose -> Teardown -> Counter-Write -> Publish)."""
    __tablename__ = "autopilot_run_logs"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    trigger_type = Column(String(30), default="manual")  # manual | scheduled
    status = Column(String(30), default="completed")  # running | completed | failed
    summary = Column(Text, default="")
    steps_trace = Column(JSON, default=list)  # [{"step": ..., "status": ..., "detail": ...}]
    weak_prompts_found = Column(Integer, default=0)
    articles_created = Column(Integer, default=0)
    auto_published = Column(Boolean, default=False)
    created_article_ids = Column(JSON, default=list)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class IndexingChannelConfig(Base):
    """Search engine direct submission config per project (Baidu Push API, IndexNow/Bing, Bing Webmaster API)."""
    __tablename__ = "indexing_channel_configs"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, unique=True, index=True)

    # Baidu Search Resource Platform (ziyuan.baidu.com)
    baidu_site_url = Column(String(300), default="")  # e.g. https://kairos-video.cn
    baidu_push_token = Column(String(200), default="")
    baidu_last_remain = Column(Integer, nullable=True)

    # IndexNow Protocol (Bing, Yandex, Naver, Seznam + feeds AI web-search indexes)
    indexnow_enabled = Column(Boolean, default=True)
    indexnow_key = Column(String(128), default="")
    indexnow_key_verified = Column(Boolean, default=False)
    indexnow_last_checked_at = Column(DateTime(timezone=True), nullable=True)

    # Bing Webmaster Tools URL Submission API (optional)
    bing_api_key = Column(String(200), default="")

    # Sitemap & Automation
    sitemap_url = Column(String(500), default="")
    auto_push_on_publish = Column(Boolean, default=True)

    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class IndexingPushLog(Base):
    """Audit log of every URL push sent to Baidu / IndexNow / Bing."""
    __tablename__ = "indexing_push_logs"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    engine = Column(String(30), nullable=False)  # baidu | indexnow | bing
    trigger_source = Column(String(30), default="manual")  # manual | publish_hook | autopilot
    urls = Column(JSON, default=list)
    url_count = Column(Integer, default=0)
    status = Column(String(30), default="success")  # success | failed | skipped
    http_status = Column(Integer, nullable=True)
    remain_quota = Column(Integer, nullable=True)
    message = Column(String(500), default="")
    raw_response = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)


class BackgroundJob(Base):
    """Persistent detached background job so long-running AI tasks continue running across page switches."""
    __tablename__ = "background_jobs"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=True, index=True)
    job_type = Column(String(50), nullable=False, index=True)
    title = Column(String(220), nullable=False)
    target_href = Column(String(200), default="/")
    status = Column(String(30), default="running", index=True)  # running | completed | failed
    progress_text = Column(String(400), default="任务已进入后台队列...")
    result_id = Column(Integer, nullable=True)
    result_summary = Column(String(500), default="")
    error_message = Column(String(500), default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)
    finished_at = Column(DateTime(timezone=True), nullable=True)

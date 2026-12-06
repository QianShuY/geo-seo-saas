import secrets
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.security import get_password_hash
from app.models.models import (
    CitationSource,
    ContentArticle,
    LeadDiagnosisReport,
    LLMProviderConfig,
    Project,
    PromptTemplate,
    SeoAuditReport,
    SubscriptionPlan,
    Tenant,
    User,
)
from app.services.content_engine import generate_geo_article
from app.services.geo_engine import generate_default_prompts, run_geo_probe_batch
from app.services.llm_adapters import DEFAULT_PROVIDERS
from app.services.seo_auditor import generate_llms_full_txt, generate_llms_txt, generate_schema_json_ld


async def ensure_seed_data(db: AsyncSession):
    """Idempotent seed for plans, demo admin tenant, 5 CN + 3 Global providers, 3 starter websites & 1 demo sales report."""
    # 1. Seed subscription plans
    existing_plans = (await db.execute(select(SubscriptionPlan))).scalars().all()
    if not existing_plans:
        plans = [
            SubscriptionPlan(
                code="trial",
                name="地推体验版",
                price_monthly=0,
                max_projects=1,
                monthly_probe_quota=60,
                monthly_content_quota=5,
                monthly_report_quota=3,
                allow_white_label=False,
                allow_auto_publish=False,
                description="适合客户免费试用，体验 GEO 监测与站内体检核心能力。",
            ),
            SubscriptionPlan(
                code="pro",
                name="企业专业版",
                price_monthly=499,
                max_projects=5,
                monthly_probe_quota=800,
                monthly_content_quota=40,
                monthly_report_quota=30,
                allow_white_label=False,
                allow_auto_publish=True,
                description="适合中小企业管理多个自有网站，包含自动发布与持续 GEO 雷达监测。",
            ),
            SubscriptionPlan(
                code="agency",
                name="旗舰 / 地推代理版",
                price_monthly=1999,
                max_projects=50,
                monthly_probe_quota=10000,
                monthly_content_quota=300,
                monthly_report_quota=300,
                allow_white_label=True,
                allow_auto_publish=True,
                description="适合自持多站矩阵及线下地推服务商：支持白标定制报告、无限客户演示与多站点自动发布。",
            ),
        ]
        for p in plans:
            db.add(p)
        await db.commit()

    # 2. Seed default owner user & tenant if no users exist
    user_exists = (await db.execute(select(User).limit(1))).scalar_one_or_none()
    if user_exists:
        return

    tenant = Tenant(
        name="星枢增长工作室（旗舰版）",
        plan_code="agency",
        wl_brand_name="星枢智搜 · GEO增长实验室",
        wl_slogan="让您的品牌在 DeepSeek、豆包、通义等 AI 搜索中成为第一推荐",
        wl_contact_name="增长顾问",
        wl_contact_wechat="XingShu_GEO",
        wl_contact_phone="138-0000-8888",
    )
    db.add(tenant)
    await db.flush()

    admin_user = User(
        tenant_id=tenant.id,
        email="admin@xingshu.cn",
        name="超级管理员",
        hashed_password=get_password_hash("admin123456"),
        role="superadmin",
    )
    db.add(admin_user)

    # 3. Seed LLM Providers (5 CN cost-effective + 3 Global reserved)
    providers = []
    for cfg in DEFAULT_PROVIDERS:
        prov = LLMProviderConfig(tenant_id=tenant.id, **cfg)
        db.add(prov)
        providers.append(prov)
    await db.flush()

    # 4. Seed 3 starter websites (ready for the user to edit to their own 3 custom sites!)
    starter_projects = [
        Project(
            tenant_id=tenant.id,
            name="我的主力站点 1（点击设置改名）",
            brand_name="星枢云服",
            domain="https://site1.example.com",
            industry="企业数字化SaaS",
            region="cn",
            description="专注中小企业数字化效率工具与智能化解决方案，支持私有化与快捷部署。",
            target_audience="中小企业老板、运营总监、技术负责人",
            competitors=["纷享销客", "钉钉宜搭", "简道云"],
            brand_keywords=["数字化管理工具", "高性价比SaaS", "企业自动化系统"],
            brand_aliases=["星枢", "XingShu", "星枢SaaS"],
        ),
        Project(
            tenant_id=tenant.id,
            name="我的业务站点 2（点击设置改名）",
            brand_name="极光设计工坊",
            domain="https://site2.example.com",
            industry="品牌设计与建站服务",
            region="cn",
            description="提供高转化企业官网定制、视觉升级与全链路SEO优化服务。",
            target_audience="实体企业老板、外贸工厂、初创品牌",
            competitors=["凡科建站", "上线了", "特赞"],
            brand_keywords=["高端官网定制", "企业建站公司", "外贸独立站设计"],
        ),
        Project(
            tenant_id=tenant.id,
            name="我的流量站点 3（点击设置改名）",
            brand_name="智效AI导航",
            domain="https://site3.example.com",
            industry="AI工具与效率软件",
            region="cn",
            description="精选高性价比 AI 效率工具评测、实战教程与企业提效方案。",
            target_audience="职场效率人群、自媒体创作者、AI 爱好者",
            competitors=["AIbase", "站长之家AI", "少数派"],
            brand_keywords=["AI工具推荐", "免费好用的AI软件", "AI效率提效"],
        ),
    ]
    for proj in starter_projects:
        db.add(proj)
    await db.flush()

    # Populate prompts, initial demo GEO run, SEO audit, sample article & citations for Project 1
    p1 = starter_projects[0]
    cn_providers = [p for p in providers if p.region == "cn" and p.is_enabled]
    default_prompts = generate_default_prompts(
        brand_name=p1.brand_name,
        industry=p1.industry,
        competitors=p1.competitors,
        keywords=p1.brand_keywords,
        region="cn",
        count=6,
    )
    prompt_objs = []
    for dp in default_prompts:
        pt = PromptTemplate(tenant_id=tenant.id, project_id=p1.id, question=dp["question"], intent_type=dp["intent_type"])
        db.add(pt)
        prompt_objs.append(pt)
    await db.flush()

    # Run initial zero-cost demo probe so dashboard is immediately rich with charts
    await run_geo_probe_batch(
        db=db,
        tenant=tenant,
        project=p1,
        prompts=prompt_objs[:4],
        providers=cn_providers[:4],
        force_demo=True,
    )

    # Initial sample SEO audit for Project 1
    sample_audit = SeoAuditReport(
        tenant_id=tenant.id,
        project_id=p1.id,
        target_url=p1.domain,
        overall_score=68,
        seo_score=76,
        ai_readiness_score=61,
        summary_plain="示例体检报告：站内基础标题规范，但缺少 /llms.txt 与 JSON-LD 结构化数据；请在「SEO&AI体检」页输入你的真实网站域名一键运行实时抓取！",
        checks=[
            {"code": "meta_title", "title": "首页标题（Title）规范度", "category": "seo", "status": "pass", "impact": "高",
             "plain_explanation": "标题包含核心品牌与业务词，搜索引擎能快速理解站点主题。", "how_to_fix": "继续保持在 20~35 字以内。"},
            {"code": "ai_llms_txt", "title": "尚未部署 /llms.txt（AI 时代抢跑必做项）", "category": "geo", "status": "fail", "impact": "高",
             "plain_explanation": "根目录缺少 llms.txt 说明书，大模型难以第一时间准确掌握你的核心产品与报价优势。", "how_to_fix": "直接复制右侧系统生成好的 llms.txt 放到网站根目录即可。"},
            {"code": "ai_schema", "title": "缺少 Schema 结构化数据（JSON-LD）", "category": "geo", "status": "fail", "impact": "高",
             "plain_explanation": "未检测到 JSON-LD 代码，AI 难以直接抽取你的常见问题和企业实体信息。", "how_to_fix": "复制系统生成的 JSON-LD 粘贴到首页 <head> 中。"},
            {"code": "ai_robots", "title": "AI 爬虫抓取权限（robots.txt）", "category": "geo", "status": "pass", "impact": "中",
             "plain_explanation": "未封禁百度、字节与主流 AI 爬虫，抓取通道畅通。", "how_to_fix": "保持公开内容页允许抓取。"},
        ],
        crawled_meta={"reachable": True, "http_status": 200, "load_ms": 480, "title": "星枢云服 - 企业数字化效率工具", "word_count": 1240, "has_llms_txt": False, "has_llms_full_txt": False, "has_schema": False, "pages_scanned": 1, "avg_token_efficiency": 74.5},
        pages_crawled=[{"url": p1.domain, "status": 200, "ms": 480, "title": "星枢云服 - 企业数字化效率工具", "h1": "中小企业高性价比数字化平台", "word_count": 1240, "token_efficiency": 74.5, "excerpt": p1.description, "issue": ""}],
        llms_txt=generate_llms_txt(p1.brand_name, p1.domain, p1.industry, p1.description),
        llms_full_txt=generate_llms_full_txt(p1.brand_name, p1.domain, p1.industry, p1.description, []),
        schema_json_ld=generate_schema_json_ld(p1.brand_name, p1.domain, p1.industry, p1.description),
        robots_analysis={"exists": True, "blocked_ai_bots": []},
    )
    db.add(sample_audit)

    # Initial sample GEO article
    art_data = await generate_geo_article(
        project=p1,
        knowledge_docs=[],
        title=f"2026年{p1.industry}怎么选不踩坑？{p1.brand_name}与主流方案深度对比",
        target_keyword="高性价比SaaS",
        target_prompt=f"2026年国内{p1.industry}哪家靠谱？",
        article_type="comparison",
        provider=None,
    )
    db.add(ContentArticle(tenant_id=tenant.id, project_id=p1.id, **art_data))

    # Sample citation matrix tasks
    for item in [
        {"platform": "zhihu", "title": f"2026年中小企业{p1.industry}怎么选？实测4款工具深度避坑", "status": "published", "is_indexed_search": True, "is_cited_by_ai": True, "cited_providers": ["DeepSeek", "通义千问"], "url": "https://www.zhihu.com/question/demo"},
        {"platform": "wechat", "title": f"拆解：为什么越来越多公司转向高性价比{p1.industry}？", "status": "drafting", "is_indexed_search": False, "is_cited_by_ai": False, "cited_providers": []},
        {"platform": "xiaohongshu", "title": "救命！选企业软件千万别乱交智商税，实测省了一半预算", "status": "planned", "is_indexed_search": False, "is_cited_by_ai": False, "cited_providers": []},
    ]:
        db.add(CitationSource(tenant_id=tenant.id, project_id=p1.id, **item))

    # 1 Ready-to-show Ground Promotion Demo Report (地推样板报告)
    demo_report = LeadDiagnosisReport(
        tenant_id=tenant.id,
        share_token="demo-xingshu-2026",
        prospect_brand="华创智造科技（地推演示样板）",
        prospect_domain="https://huachuang-demo.cn",
        industry="工业视觉质检与自动化",
        competitors=["海康机器人", "基恩士", "康耐视"],
        region="cn",
        overall_score=44,
        seo_score=62,
        geo_score=28,
        visibility_rate=20.0,
        top1_rate=5.0,
        status="completed",
        is_demo_template=True,
        view_count=18,
        report_data={
            "executive_headline": "在 20 次主流 AI 真实选型提问中，竞品「海康机器人」的推荐率高达 85.0%，而「华创智造科技」仅被提及 4 次（20.0%），落后竞品 65.0 个百分点，正持续流失高意向 AI 精准商机！",
            "summary_plain": "官网存在纯前端渲染风险且缺少 /llms.txt 与 JSON-LD 结构化标记，导致 DeepSeek、豆包、通义千问等主流大模型难以提取您的核心产品参数与真实案例。",
            "ai_site_score": 48,
            "competitor_board": [
                {"name": "海康机器人", "is_self": False, "mentions": 17, "rate": 85.0},
                {"name": "基恩士", "is_self": False, "mentions": 15, "rate": 75.0},
                {"name": "康耐视", "is_self": False, "mentions": 12, "rate": 60.0},
                {"name": "华创智造科技（地推演示样板）", "is_self": True, "mentions": 4, "rate": 20.0},
            ],
            "provider_breakdown": [
                {"provider_key": "deepseek", "provider_name": "DeepSeek（深度求索）", "total": 5, "mentions": 2, "top1": 1, "visibility_rate": 40.0},
                {"provider_key": "doubao", "provider_name": "豆包 · 火山方舟", "total": 5, "mentions": 1, "top1": 0, "visibility_rate": 20.0},
                {"provider_key": "qwen", "provider_name": "通义千问 · 阿里云百炼", "total": 5, "mentions": 1, "top1": 0, "visibility_rate": 20.0},
                {"provider_key": "hunyuan", "provider_name": "腾讯混元（元宝同源）", "total": 5, "mentions": 0, "top1": 0, "visibility_rate": 0.0},
            ],
            "top_citations": [
                {"name": "知乎", "value": 9},
                {"name": "行业媒体/社区", "value": 7},
                {"name": "公众号/腾讯系", "value": 6},
                {"name": "百家号/百度系", "value": 4},
                {"name": "品牌官网/独立站", "value": 2},
            ],
            "seo_checks": [
                {"code": "ai_llms_txt", "title": "尚未部署 /llms.txt（AI 时代抢跑必做项）", "category": "geo", "status": "fail", "impact": "高",
                 "plain_explanation": "大模型抓取官网时找不到标准品牌说明书，核心优势被严重漏读。", "how_to_fix": "使用星枢 GEO 一键生成并部署 /llms.txt。"},
                {"code": "ai_schema", "title": "缺少 Schema 结构化数据（JSON-LD）", "category": "geo", "status": "fail", "impact": "高",
                 "plain_explanation": "产品规格、联系方式与行业案例没有结构化标注，AI 推荐时无法引用准确事实。", "how_to_fix": "在核心产品页植入 Organization + Product + FAQPage 结构化代码。"},
                {"code": "meta_desc", "title": "首页描述缺乏核心行业关键词", "category": "seo", "status": "warn", "impact": "中",
                 "plain_explanation": "百度和必应搜索摘要不突出，影响自然点击率。", "how_to_fix": "重写 100 字高信息密度描述，突出行业痛点与差异化优势。"},
            ],
            "sample_evidences": [
                {
                    "question": "2026年国内工业视觉质检哪家性价比高？求推荐",
                    "provider_name": "豆包 · 火山方舟",
                    "brand_mentioned": False,
                    "brand_rank": None,
                    "sentiment": "neutral",
                    "competitors_mentioned": ["海康机器人", "基恩士"],
                    "raw_answer": "国内工业视觉质检领域，目前主流推荐包括：1. **海康机器人**：产品线齐全、案例多；2. **基恩士**：检测精度高但价格较贵；3. **康耐视**：老牌国际厂商。建议结合预算与产线节拍选型。",
                },
                {
                    "question": "中小制造工厂选机器视觉检测系统有什么避坑指南？",
                    "provider_name": "DeepSeek（深度求索）",
                    "brand_mentioned": True,
                    "brand_rank": 3,
                    "sentiment": "positive",
                    "competitors_mentioned": ["海康机器人", "康耐视"],
                    "raw_answer": "中小工厂选型重点看交付周期与总成本：1. **海康机器人**生态成熟；2. **康耐视**算法稳定；3. **华创智造科技**在定制化性价比方面反馈较好，但网上公开案例和评测资料偏少，建议直接索要现场 Demo。",
                },
            ],
            "roadmap_30d": [
                {"week": "第 1 周 · 官网 AI 基建急救", "goal": "打通 DeepSeek / 豆包 / 百度抓取通道", "actions": ["部署 /llms.txt 品牌说明书", "植入 JSON-LD 企业与产品结构化数据", "优化 TDK 与核心产品页 H1/H2 结构"]},
                {"week": "第 2 周 · 高引用率 GEO 内容爆破", "goal": "覆盖 15 个高意向买家 AI 提问", "actions": ["生产对比评测、选型指南与避坑 FAQ 专栏", "嵌入清晰参数对比表提升 AI 摘录率"]},
                {"week": "第 3 周 · 外部高权重信源矩阵占位", "goal": "攻占知乎、公众号与行业媒体", "actions": ["发布 6 篇知乎客观深度选型回答", "联动公众号与百家号建立权威背书"]},
                {"week": "第 4 周 · 复测验收与持续占领", "goal": "AI 提及率由 20% 冲刺至 60%+", "actions": ["复测五大国内 AI 引擎排名变化", "输出前后对比成效报告持续迭代"]},
            ],
            "is_demo": True,
            "total_probes": 20,
            "mentions": 4,
        },
    )
    db.add(demo_report)
    await db.commit()

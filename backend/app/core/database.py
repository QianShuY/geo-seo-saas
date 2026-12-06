from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase
from app.core.config import settings


connect_args = {}
if settings.DATABASE_URL.startswith("sqlite"):
    connect_args = {"check_same_thread": False, "timeout": 30}

engine = create_async_engine(
    settings.DATABASE_URL,
    echo=False,
    future=True,
    connect_args=connect_args,
)

if settings.DATABASE_URL.startswith("sqlite"):
    @event.listens_for(engine.sync_engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute("PRAGMA synchronous=NORMAL")
            cursor.execute("PRAGMA busy_timeout=30000")
        finally:
            cursor.close()

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


class Base(DeclarativeBase):
    pass


async def get_db():
    async with AsyncSessionLocal() as session:
        try:
            yield session
        finally:
            await session.close()


V2_COLUMN_MIGRATIONS = [
    ("projects", "brand_aliases", "JSON DEFAULT '[]'"),
    ("projects", "autopilot_enabled", "BOOLEAN DEFAULT 0"),
    ("projects", "autopilot_interval_days", "INTEGER DEFAULT 7"),
    ("projects", "autopilot_auto_publish", "BOOLEAN DEFAULT 0"),
    ("geo_probe_runs", "samples_per_prompt", "INTEGER DEFAULT 1"),
    ("geo_probe_runs", "organic_probes", "INTEGER DEFAULT 0"),
    ("geo_probe_runs", "organic_mentions", "INTEGER DEFAULT 0"),
    ("geo_probe_runs", "branded_probes", "INTEGER DEFAULT 0"),
    ("geo_probe_runs", "branded_verified", "INTEGER DEFAULT 0"),
    ("geo_probe_runs", "confusion_count", "INTEGER DEFAULT 0"),
    ("geo_probe_results", "judge_reason", "VARCHAR(400) DEFAULT ''"),
    ("geo_probe_results", "used_llm_judge", "BOOLEAN DEFAULT 0"),
    ("geo_probe_results", "is_branded_query", "BOOLEAN DEFAULT 0"),
    ("geo_probe_results", "verification_status", "VARCHAR(30) DEFAULT 'not_mentioned'"),
    ("seo_audit_reports", "pages_crawled", "JSON DEFAULT '[]'"),
    ("seo_audit_reports", "llms_full_txt", "TEXT DEFAULT ''"),
    ("content_articles", "ai_trace_score", "INTEGER DEFAULT 82"),
    ("content_articles", "de_ai_applied", "BOOLEAN DEFAULT 0"),
    ("content_articles", "fact_check_report", "JSON DEFAULT '{}'"),
    ("citation_sources", "published_at", "DATETIME"),
    ("citation_sources", "last_checked_at", "DATETIME"),
    ("citation_sources", "url_reachable", "BOOLEAN"),
    ("citation_sources", "brand_verified_on_page", "BOOLEAN"),
    ("citation_sources", "baidu_indexed", "BOOLEAN"),
    ("citation_sources", "bing_indexed", "BOOLEAN"),
    ("citation_sources", "cited_probe_count", "INTEGER DEFAULT 0"),
    ("citation_sources", "index_check_note", "VARCHAR(400) DEFAULT ''"),
]


async def init_db():
    from app.models import models  # noqa: F401
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

        # Safe additive migrations for existing SQLite databases
        if settings.DATABASE_URL.startswith("sqlite"):
            await conn.execute(text("PRAGMA journal_mode=WAL"))
            await conn.execute(text("PRAGMA busy_timeout=30000"))
            for table, col, col_def in V2_COLUMN_MIGRATIONS:
                res = await conn.execute(text(f"PRAGMA table_info({table})"))
                existing = {row[1] for row in res.fetchall()}
                if col not in existing:
                    await conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col} {col_def}"))

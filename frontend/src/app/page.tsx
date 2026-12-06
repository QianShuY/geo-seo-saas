"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Radar, ChevronRight } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { ScoreGauge } from "@/components/ScoreGauge";
import { CountUp } from "@/components/ui/CountUp";
import { BorderGlow } from "@/components/ui/BorderGlow";
import { ShimmerButton } from "@/components/ui/ShimmerButton";
import { AnimeStagger, KineticBar } from "@/components/ui/AnimeStagger";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

export default function DashboardPage() {
  const { activeProject } = useAuth();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!activeProject) return;
    setLoading(true);
    apiFetch(`/projects/${activeProject.id}/dashboard`)
      .then(setData)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [activeProject]);

  const latestGeo = data?.geo?.latest_run;
  const seo = data?.seo_summary;
  const counts = data?.counts || {};
  const sov = data?.geo?.competitor_sov || [];
  const citations = data?.geo?.citation_types || [];
  const todos = (data?.todos || []).slice(0, 4);

  return (
    <AppShell>
      {/* Architectural Header with Optical Accent CTA */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="inline-flex items-center gap-2 text-[12px] font-medium text-accent">
            <span className="relative flex h-2 w-2">
              <span className="beacon-ring absolute inline-flex h-full w-full rounded-full bg-accent" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
            </span>
            <span>{activeProject?.industry || "企业增长站点"}</span>
          </div>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-[-0.025em] text-ink sm:text-[26px]">
            {activeProject?.brand_name || "增长总览"}
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            实时追踪各大 AI 引擎品牌推荐份额，按右侧待办逐项推进即可提升推荐排名。
          </p>
        </div>

        <ShimmerButton href="/geo" className="self-start sm:self-auto">
          <Radar className="h-4 w-4 text-sky-400" />
          <span>开始 AI 探测</span>
        </ShimmerButton>
      </div>

      {loading ? (
        <div className="mt-8 grid gap-4 sm:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-2xl bg-subtle/80" />
          ))}
        </div>
      ) : (
        <AnimeStagger depKey={activeProject?.id} staggerMs={65}>
          {/* 1. React Bits BorderGlow Unified KPI Strip */}
          <div data-stagger className="mt-7">
            <BorderGlow animated borderRadius={18} glowIntensity={0.85}>
              <div className="grid divide-y divide-hairline sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
                <div className="p-6">
                  <div className="text-[13px] text-ink-muted">AI 自然推荐率</div>
                  <div className="mt-2.5 flex items-baseline gap-2">
                    <span className="text-3xl font-semibold tracking-[-0.03em] text-ink">
                      {latestGeo ? <CountUp value={latestGeo.visibility_rate} suffix="%" /> : "--"}
                    </span>
                    {latestGeo?.is_demo && (
                      <span className="rounded-md border border-hairline bg-subtle px-1.5 py-0.5 text-[11px] text-ink-subtle">
                        演示
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 text-[13px] text-ink-subtle tabular-nums">
                    {latestGeo ? (
                      <>
                        <span>非品牌命中 {latestGeo.organic_mentions ?? 0}/{latestGeo.organic_probes ?? latestGeo.total_probes ?? 0}</span>
                        {(latestGeo.confusion_count || 0) > 0 && (
                          <span className="ml-1.5 text-danger">· 混淆/幻觉 {latestGeo.confusion_count}</span>
                        )}
                      </>
                    ) : (
                      "等待首次探测"
                    )}
                  </div>
                </div>

                <div className="p-6">
                  <div className="text-[13px] text-ink-muted">官网健康综合分</div>
                  <div className="mt-2.5 flex items-baseline gap-1.5">
                    <span className="text-3xl font-semibold tracking-[-0.03em] text-ink">
                      {seo ? <CountUp value={seo.overall_score} /> : "--"}
                    </span>
                    <span className="text-sm text-ink-subtle">/ 100</span>
                  </div>
                  <div className="mt-1.5 text-[13px] text-ink-subtle tabular-nums">
                    SEO {seo?.seo_score ?? "--"} · AI 友好 {seo?.ai_readiness_score ?? "--"}
                  </div>
                </div>

                <div className="p-6">
                  <div className="text-[13px] text-ink-muted">GEO 内容库</div>
                  <div className="mt-2.5 flex items-baseline gap-2">
                    <span className="text-3xl font-semibold tracking-[-0.03em] text-ink">
                      <CountUp value={counts.articles || 0} />
                    </span>
                    <span className="text-[13px] font-medium text-positive tabular-nums">
                      已发布 {counts.published_articles || 0}
                    </span>
                  </div>
                  <div className="mt-1.5 text-[13px] text-ink-subtle">支持自建站自动推送</div>
                </div>

                <div className="p-6">
                  <div className="text-[13px] text-ink-muted">外部信源与报告</div>
                  <div className="mt-2.5 flex items-baseline gap-2">
                    <span className="text-3xl font-semibold tracking-[-0.03em] text-ink">
                      <CountUp value={counts.citations || 0} />
                    </span>
                    <span className="text-[13px] text-ink-subtle tabular-nums">
                      AI 引用 {counts.cited_by_ai || 0}
                    </span>
                  </div>
                  <div className="mt-1.5 text-[13px] text-ink-subtle tabular-nums">
                    客户报告 {counts.lead_reports || 0} 份
                  </div>
                </div>
              </div>
            </BorderGlow>
          </div>

          {/* 2. Primary Bento Spread: Kinetic Share of Voice + Priority Actions */}
          <div className="mt-7 grid gap-7 lg:grid-cols-12">
            {/* Left: Luminous Kinetic Share of Voice Bars */}
            <div data-stagger className="lg:col-span-7">
              <BorderGlow borderRadius={18} glowIntensity={0.75} className="h-full">
                <section className="p-6">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-base font-semibold text-ink">AI 自然推荐份额对比</h2>
                      <p className="mt-0.5 text-[13px] text-ink-muted">
                        在不带品牌名的真实场景提问中，各品牌被主流大模型提及的频率
                      </p>
                    </div>
                    <Link
                      href="/geo"
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[13px] font-medium text-ink-muted hover:bg-subtle hover:text-ink"
                    >
                      <span>明细</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>

                  {sov.length > 0 ? (
                    <div className="mt-6 space-y-5">
                      {sov.map((entry: any, idx: number) => (
                        <div key={idx}>
                          <div className="mb-2 flex items-center justify-between text-sm">
                            <span className={entry.is_self ? "font-semibold text-ink" : "text-ink-muted"}>
                              {entry.name}
                              {entry.is_self && (
                                <span className="ml-2 rounded-md bg-accent-soft px-1.5 py-0.5 text-[11.5px] font-medium text-accent">
                                  本品牌
                                </span>
                              )}
                            </span>
                            <span
                              className={`tabular-nums text-sm font-semibold ${
                                entry.is_self ? "text-accent" : "text-ink-muted"
                              }`}
                            >
                              {entry.rate}%
                            </span>
                          </div>
                          <KineticBar
                            percent={entry.rate}
                            highlight={Boolean(entry.is_self)}
                            delayMs={120 + idx * 90}
                          />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="mt-8 flex h-44 flex-col items-center justify-center rounded-xl border border-dashed border-hairline text-sm text-ink-muted">
                      暂无对比数据，点击右上角「开始 AI 探测」立即生成
                    </div>
                  )}
                </section>
              </BorderGlow>
            </div>

            {/* Right: Tactile Action List */}
            <div data-stagger className="lg:col-span-5">
              <section className="panel flex h-full flex-col p-6">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-ink">优先待办</h2>
                  <span className="rounded-md border border-hairline bg-subtle px-2 py-0.5 text-[12px] text-ink-subtle tabular-nums">
                    {todos.length} 项
                  </span>
                </div>

                <div className="mt-4 divide-y divide-hairline">
                  {todos.map((item: any, idx: number) => (
                    <Link
                      key={idx}
                      href={item.href}
                      className="group -mx-2.5 flex items-start justify-between gap-3 rounded-xl px-2.5 py-3.5 hover:bg-subtle/65"
                      style={{ transition: "background-color 150ms ease" }}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <span
                          className={`mt-2 h-2 w-2 shrink-0 rounded-full ${
                            item.level === "high"
                              ? "bg-danger shadow-[0_0_8px_rgba(251,113,133,0.75)]"
                              : "bg-positive shadow-[0_0_8px_rgba(52,211,153,0.75)]"
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-ink group-hover:text-accent">
                            {item.title}
                          </div>
                          <p className="mt-0.5 line-clamp-2 text-[13px] leading-relaxed text-ink-muted">
                            {item.desc}
                          </p>
                        </div>
                      </div>
                      <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-ink-subtle group-hover:translate-x-0.5 group-hover:text-accent" style={{ transition: "transform 160ms ease, color 160ms ease" }} />
                    </Link>
                  ))}
                </div>
              </section>
            </div>
          </div>

          {/* 3. Bottom Bento Spread: Anime.js Glowing Health Rings + Citation Distribution */}
          <div className="mt-7 grid gap-7 lg:grid-cols-12">
            <div data-stagger className="lg:col-span-6">
              <section className="panel h-full p-6">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-ink">站点健康度</h2>
                  <Link
                    href="/seo"
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[13px] font-medium text-ink-muted hover:bg-subtle hover:text-ink"
                  >
                    <span>体检与 llms.txt</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
                <div className="mt-6 flex flex-wrap items-center justify-around gap-4">
                  <ScoreGauge score={seo?.overall_score || 0} label="综合分" size={98} />
                  <ScoreGauge score={seo?.seo_score || 0} label="传统 SEO" size={98} />
                  <ScoreGauge score={seo?.ai_readiness_score || 0} label="AI 友好" size={98} />
                </div>
                {seo?.summary_plain && (
                  <p className="mt-5 border-t border-hairline pt-4 text-[13px] leading-relaxed text-ink-muted">
                    {seo.summary_plain}
                  </p>
                )}
              </section>
            </div>

            <div data-stagger className="lg:col-span-6">
              <section className="panel h-full p-6">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-ink">AI 常引用信源</h2>
                  <Link
                    href="/citations"
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[13px] font-medium text-ink-muted hover:bg-subtle hover:text-ink"
                  >
                    <span>管理信源</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </div>

                {citations.length > 0 ? (
                  <div className="mt-6 space-y-4">
                    {citations.map((c: any, idx: number) => {
                      const maxV = Math.max(...citations.map((x: any) => x.value), 1);
                      const pct = Math.round((c.value / maxV) * 100);
                      return (
                        <div key={c.name}>
                          <div className="mb-1.5 flex items-center justify-between text-[13px]">
                            <span className="font-medium text-ink">{c.name}</span>
                            <span className="tabular-nums text-ink-muted">{c.value} 次</span>
                          </div>
                          <KineticBar
                            percent={pct}
                            highlight={idx === 0}
                            delayMs={180 + idx * 80}
                            heightClass="h-1.5"
                          />
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="mt-10 text-center text-sm text-ink-muted">
                    运行一次 AI 探测后自动统计信源分布
                  </div>
                )}
              </section>
            </div>
          </div>
        </AnimeStagger>
      )}
    </AppShell>
  );
}

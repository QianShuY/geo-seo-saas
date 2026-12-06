"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import {
  Play,
  Plus,
  Trash2,
  Sparkles,
  ExternalLink,
  Crosshair,
  SlidersHorizontal,
  ChevronRight,
  Loader2,
  Search,
  Globe,
  CheckCircle2,
  AlertTriangle,
  Flame,
  Check,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import { AppShell } from "@/components/AppShell";
import { SlideDrawer } from "@/components/ui/SlideDrawer";
import { CountUp } from "@/components/ui/CountUp";
import { AiPulseLoader } from "@/components/ui/AiPulseLoader";
import { BorderGlow } from "@/components/ui/BorderGlow";
import { ShimmerButton } from "@/components/ui/ShimmerButton";
import { KineticBar } from "@/components/ui/AnimeStagger";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useTasks } from "@/lib/task-context";

const VERIFY_META: Record<
  string,
  { label: string; dotClass: string; badgeClass: string; short: string }
> = {
  verified_match: {
    label: "真实命中本网站",
    dotClass: "bg-positive",
    badgeClass: "bg-positive-soft text-positive",
    short: "真实命中",
  },
  not_mentioned: {
    label: "未推荐本品牌",
    dotClass: "bg-danger",
    badgeClass: "bg-danger-soft text-danger",
    short: "未推荐",
  },
  brand_unknown: {
    label: "AI 暂无公开资料（未收录）",
    dotClass: "bg-warn",
    badgeClass: "bg-warn-soft text-warn",
    short: "未收录/无资料",
  },
  entity_confusion: {
    label: "同名混淆（认成其他项目）",
    dotClass: "bg-danger",
    badgeClass: "bg-danger-soft text-danger",
    short: "同名混淆",
  },
  hallucinated: {
    label: "AI 幻觉编造（与官网不符）",
    dotClass: "bg-danger",
    badgeClass: "bg-danger-soft text-danger",
    short: "AI 幻觉",
  },
  error: {
    label: "接口调用异常",
    dotClass: "bg-ink-subtle",
    badgeClass: "bg-subtle text-ink-subtle",
    short: "调用异常",
  },
};

function getVerifyBadge(r: any) {
  const st = r?.verification_status || (r?.brand_mentioned ? "verified_match" : "not_mentioned");
  const base = VERIFY_META[st] || VERIFY_META.not_mentioned;
  if (st === "verified_match") {
    return {
      ...base,
      short: r?.is_branded_query
        ? "准确识别"
        : r?.brand_rank
        ? `真实推荐 · 第 ${r.brand_rank} 位`
        : "真实推荐",
    };
  }
  return base;
}

export default function GeoRadarPage() {
  const { activeProject } = useAuth();
  const { launchJob, isJobRunning, getRunningJob, lastCompletedTick, lastFinishedJob } = useTasks();
  const [view, setView] = useState<"overview" | "evidence" | "prompts" | "demand">("overview");
  const [overview, setOverview] = useState<any>(null);
  const [prompts, setPrompts] = useState<any[]>([]);
  const [newQuestion, setNewQuestion] = useState("");
  const probing = isJobRunning("geo_probe", activeProject?.id);
  const probingJob = getRunningJob("geo_probe", activeProject?.id);

  // Real Search Demand Miner state
  const [demandSeed, setDemandSeed] = useState("");
  const [refineWithAi, setRefineWithAi] = useState(false);
  const [miningDemand, setMiningDemand] = useState(false);
  const [minedData, setMinedData] = useState<any>(null);
  const [selectedMined, setSelectedMined] = useState<Record<number, boolean>>({});
  const [importingDemand, setImportingDemand] = useState(false);
  const [demandToast, setDemandToast] = useState("");

  // Live Web-Presence Cross-Check state
  const [checkingWeb, setCheckingWeb] = useState(false);
  const [webPresence, setWebPresence] = useState<any>(null);

  // Probe options (tucked cleanly into drawer)
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [forceDemo, setForceDemo] = useState(false);
  const [samplesPerPrompt, setSamplesPerPrompt] = useState(1);
  const [useLlmJudge, setUseLlmJudge] = useState(true);

  // Evidence Inspector Drawer
  const [selectedEvidence, setSelectedEvidence] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [genPromptsLoading, setGenPromptsLoading] = useState(false);
  const [promptToast, setPromptToast] = useState("");

  const loadData = useCallback(async () => {
    if (!activeProject) return;
    const [ov, pr] = await Promise.all([
      apiFetch(`/projects/${activeProject.id}/geo/overview`),
      apiFetch<any[]>(`/projects/${activeProject.id}/geo/prompts`),
    ]);
    setOverview(ov);
    setPrompts(pr);
  }, [activeProject]);

  useEffect(() => {
    loadData().catch(console.error);
  }, [loadData]);

  useEffect(() => {
    if ((lastCompletedTick.geo_probe || 0) > 0) {
      loadData().catch(console.error);
      const j = lastFinishedJob.geo_probe;
      if (j) {
        setMsg(
          j.status === "completed"
            ? j.result_summary || "AI 探测已完成！"
            : `探测失败：${j.error_message || "请稍后重试"}`
        );
      }
    }
  }, [lastCompletedTick.geo_probe, lastFinishedJob, loadData]);

  async function addPrompt(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProject || !newQuestion.trim()) return;
    await apiFetch(`/projects/${activeProject.id}/geo/prompts`, {
      method: "POST",
      body: JSON.stringify({ question: newQuestion.trim(), intent_type: "recommendation" }),
    });
    setNewQuestion("");
    await loadData();
  }

  async function autoGenPrompts() {
    if (!activeProject || genPromptsLoading) return;
    setGenPromptsLoading(true);
    setPromptToast("");
    try {
      const res = await apiFetch<{ added: number }>(`/projects/${activeProject.id}/geo/prompts/generate`, {
        method: "POST",
        body: JSON.stringify({ count: 6 }),
      });
      await loadData();
      setPromptToast(
        res.added > 0
          ? `已根据你的品牌知识库新补充 ${res.added} 条细分场景提问词！`
          : "当前词库已覆盖全部推荐角度，没有重复添加。"
      );
    } catch (err: any) {
      setPromptToast(`智能补词失败：${err?.message || "请稍后重试"}`);
    } finally {
      setGenPromptsLoading(false);
    }
  }

  async function removePrompt(id: number) {
    if (!activeProject) return;
    await apiFetch(`/projects/${activeProject.id}/geo/prompts/${id}`, { method: "DELETE" });
    await loadData();
  }

  async function triggerProbe() {
    if (!activeProject) return;
    setMsg("");
    try {
      await launchJob("geo_probe", activeProject.id, {
        force_demo: forceDemo,
        samples_per_prompt: samplesPerPrompt,
        use_llm_judge: useLlmJudge,
      });
      setMsg("AI 雷达探测已在后台启动！你可以随时切去其他页面，完成后会自动刷新结果。");
    } catch (err: any) {
      setMsg(`启动探测失败：${err.message}`);
    }
  }

  async function runMineDemand(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!activeProject || miningDemand) return;
    setMiningDemand(true);
    setDemandToast("");
    try {
      const res = await apiFetch<any>(`/projects/${activeProject.id}/geo/mine-demand`, {
        method: "POST",
        body: JSON.stringify({
          seed: demandSeed.trim(),
          refine_with_ai: refineWithAi,
          limit: 24,
        }),
      });
      setMinedData(res);
      const initialSel: Record<number, boolean> = {};
      (res.items || []).forEach((it: any, idx: number) => {
        if (!it.already_in_library && idx < 6) {
          initialSel[idx] = true;
        }
      });
      setSelectedMined(initialSel);
      setDemandToast(
        res.total_mined > 0
          ? `已从百度下拉 / Bing 联想 / 360 搜索实时抓取 ${res.total_mined} 条真实用户搜索词！勾选后可一键导入监测词库。`
          : "暂未抓取到更多联想词，试试换一个更宽泛的行业词。"
      );
    } catch (err: any) {
      setDemandToast(`抓取失败：${err?.message || "请稍后重试"}`);
    } finally {
      setMiningDemand(false);
    }
  }

  async function importSelectedDemand() {
    if (!activeProject || !minedData?.items || importingDemand) return;
    const chosen = (minedData.items as any[]).filter(
      (it, idx) => selectedMined[idx] && !it.already_in_library
    );
    if (chosen.length === 0) {
      setDemandToast("请先勾选至少 1 条未入库的真实搜索提问。");
      return;
    }
    setImportingDemand(true);
    try {
      const res = await apiFetch<{ added: number }>(
        `/projects/${activeProject.id}/geo/prompts/batch`,
        {
          method: "POST",
          body: JSON.stringify({
            items: chosen.map((c) => ({ question: c.question, intent_type: c.intent_type })),
          }),
        }
      );
      await loadData();
      setMinedData((prev: any) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it: any, idx: number) =>
                selectedMined[idx] ? { ...it, already_in_library: true } : it
              ),
            }
          : prev
      );
      setSelectedMined({});
      setDemandToast(`已成功将 ${res.added} 条真实搜索提问导入「监测词库」！下次探测将自动实测。`);
    } catch (err: any) {
      setDemandToast(`导入失败：${err?.message || "请重试"}`);
    } finally {
      setImportingDemand(false);
    }
  }

  async function runWebPresenceCheck() {
    if (!activeProject || checkingWeb) return;
    setCheckingWeb(true);
    try {
      const res = await apiFetch<any>(`/projects/${activeProject.id}/geo/web-presence-check`, {
        method: "POST",
      });
      setWebPresence(res);
    } catch (err: any) {
      setMsg(`全网信源盘点失败：${err?.message || "请稍后重试"}`);
    } finally {
      setCheckingWeb(false);
    }
  }

  const latest = overview?.latest_run;
  const provBreak = overview?.provider_breakdown || [];
  const results = overview?.recent_results || [];
  const trend = overview?.trend || [];

  return (
    <AppShell>
      {/* Clean Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-ink">AI 可见度雷达</h1>
          <p className="mt-1 text-sm text-ink-muted">
            追踪各大主流 AI 引擎是否推荐你的品牌，以及它们引用了哪些来源。
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setOptionsOpen(true)}
            className="btn-ghost text-[13px]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>采样参数</span>
          </button>
          <ShimmerButton onClick={triggerProbe} disabled={probing}>
            <Play className="h-3.5 w-3.5 text-sky-400" />
            <span>{probing ? "探测中..." : "开始探测"}</span>
          </ShimmerButton>
        </div>
      </div>

      {probing && (
        <div className="mt-6">
          <AiPulseLoader
            title="正在后台向各大 AI 引擎并发提问（切换页面不会中断）..."
            subtitle={probingJob?.progress_text || `每词采样 ${samplesPerPrompt} 轮${useLlmJudge ? "，并由 LLM 裁判核验推荐位置与口碑" : ""}`}
          />
        </div>
      )}

      {msg && !probing && (
        <div className="mt-6 rounded-xl border border-hairline bg-subtle px-4 py-3 text-[13px] text-ink">
          {msg}
        </div>
      )}

      {/* Luminous BorderGlow Metric Strip */}
      <BorderGlow animated borderRadius={18} glowIntensity={0.85} className="mt-7">
        <div className="grid divide-y divide-hairline sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
        <div className="p-5">
          <div className="text-[13px] text-ink-muted">自然推荐率（去水分）</div>
          <div className="mt-2 text-3xl font-semibold tracking-[-0.03em] text-ink">
            {latest ? <CountUp value={latest.visibility_rate} suffix="%" /> : "--"}
          </div>
          <div className="mt-1 text-[12px] text-ink-subtle tabular-nums">
            非品牌场景命中 {latest?.organic_mentions ?? 0} / {latest?.organic_probes ?? latest?.total_probes ?? 0}
          </div>
        </div>
        <div className="p-5">
          <div className="text-[13px] text-ink-muted">品牌认知准确率</div>
          <div className="mt-2 text-3xl font-semibold tracking-[-0.03em] text-ink">
            {latest && latest.brand_recognition_rate !== null && latest.brand_recognition_rate !== undefined ? (
              <CountUp value={latest.brand_recognition_rate} suffix="%" />
            ) : (
              "--"
            )}
          </div>
          <div className="mt-1 text-[12px] text-ink-subtle tabular-nums">
            核验 {latest?.branded_verified ?? 0} / {latest?.branded_probes ?? 0}
            {(latest?.confusion_count || 0) > 0 && (
              <span className="ml-1.5 text-danger">· 混淆/幻觉 {latest.confusion_count} 条</span>
            )}
          </div>
        </div>
        <div className="p-5">
          <div className="text-[13px] text-ink-muted">AI 口碑情感分</div>
          <div className="mt-2 text-3xl font-semibold tracking-[-0.03em] text-ink">
            {latest && (latest.mention_count || 0) > 0 && (latest.avg_sentiment_score || 0) > 0 ? (
              <CountUp value={latest.avg_sentiment_score} />
            ) : (
              "--"
            )}
          </div>
          <div className="mt-1 text-[12px] text-ink-subtle">
            {latest && (latest.mention_count || 0) > 0 ? "基于真实有效命中计算" : "暂无有效命中样本"}
          </div>
        </div>
        <div className="p-5">
          <div className="text-[13px] text-ink-muted">监测提问词</div>
          <div className="mt-2 text-3xl font-semibold tracking-[-0.03em] text-ink">
            <CountUp value={prompts.length} />
          </div>
          <div className="mt-1 text-[12px] text-ink-subtle">细分场景词 + 品牌体检词</div>
        </div>
      </div>
      </BorderGlow>

      {/* Focused Segmented View Switch */}
      <div className="mt-7 flex flex-wrap items-center justify-between gap-4">
        <div className="segmented">
          {[
            { id: "overview", label: "引擎与趋势" },
            { id: "evidence", label: `回答证据 (${results.length})` },
            { id: "prompts", label: `提问词库 (${prompts.length})` },
            { id: "demand", label: "真实热词挖掘" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setView(t.id as any)}
              className={`segmented-item ${view === t.id ? "segmented-item-active" : ""}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* VIEW 1: Engine Breakdown + Trend */}
      {view === "overview" && (
        <div className="mt-6 grid gap-8 lg:grid-cols-12">
          <section className="panel p-6 lg:col-span-5">
            <h2 className="text-base font-semibold text-ink">各 AI 引擎可见度</h2>
            <p className="mt-0.5 text-[13px] text-ink-muted">单引擎提及率与首推次数</p>

            {provBreak.length > 0 ? (
              <div className="mt-6 space-y-5">
                {provBreak.map((pb: any, idx: number) => (
                  <div key={pb.provider_key}>
                    <div className="mb-1.5 flex items-baseline justify-between text-sm">
                      <span className="font-medium text-ink">{pb.provider_name}</span>
                      <span className="tabular-nums font-semibold text-accent">{pb.visibility_rate}%</span>
                    </div>
                    <KineticBar percent={pb.visibility_rate} highlight delayMs={idx * 90} heightClass="h-1.5" />
                    <div className="mt-1.5 flex flex-wrap justify-between gap-2 text-[12px] text-ink-subtle tabular-nums">
                      <span>自然推荐 {pb.mentions}/{pb.organic_total ?? pb.total}</span>
                      <span>
                        品牌核验 {pb.branded_verified ?? 0}/{pb.branded_total ?? 0}
                        {(pb.confusion_count || 0) > 0 && (
                          <span className="ml-1.5 text-danger">· 混淆/幻觉 {pb.confusion_count}</span>
                        )}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-10 text-center text-sm text-ink-muted">
                点击右上角「开始探测」查看引擎明细
              </div>
            )}
          </section>

          <section className="panel p-6 lg:col-span-7">
            <h2 className="text-base font-semibold text-ink">历史提及率趋势</h2>
            <p className="mt-0.5 text-[13px] text-ink-muted">每次探测后自动记录变化曲线</p>

            {trend.length > 0 ? (
              <div className="mt-6 h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trend} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <defs>
                      <linearGradient id="visGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#38BDF8" stopOpacity={0.32} />
                        <stop offset="95%" stopColor="#38BDF8" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border-hairline)" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 12, fill: "#94A3B8" }} axisLine={false} tickLine={false} />
                    <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 12, fill: "#94A3B8" }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "var(--bg-canvas)",
                        border: "1px solid var(--border-strong)",
                        borderRadius: "12px",
                        fontSize: "12px",
                        color: "var(--text-primary)",
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="visibility_rate"
                      name="提及率 %"
                      stroke="#38BDF8"
                      strokeWidth={2.5}
                      fill="url(#visGrad)"
                    />
                    <Area
                      type="monotone"
                      dataKey="top1_rate"
                      name="首推率 %"
                      stroke="#94A3B8"
                      strokeWidth={1.5}
                      fill="transparent"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="mt-12 text-center text-sm text-ink-muted">多次探测后绘制趋势曲线</div>
            )}
          </section>

          {/* Live Web-Presence Cross-Check Card */}
          <section className="panel p-6 lg:col-span-12">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <Globe className="h-4 w-4 text-accent" />
                  <h2 className="text-base font-semibold text-ink">全网真实信源盘点（联网交叉核验）</h2>
                </div>
                <p className="mt-1 text-[13px] text-ink-muted">
                  直连核验官网基建，并调用支持实时联网的引擎检索全网第三方信源密度与同名干扰源，找出 AI 还不推荐你的根本原因。
                </p>
              </div>
              <button
                type="button"
                onClick={runWebPresenceCheck}
                disabled={checkingWeb}
                className="btn-ghost text-[13px] shrink-0 disabled:opacity-60"
              >
                {checkingWeb ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                ) : (
                  <Search className="h-3.5 w-3.5 text-accent" />
                )}
                <span>{checkingWeb ? "联网核验中..." : webPresence ? "重新联网盘点" : "一键盘点全网信源"}</span>
              </button>
            </div>

            {webPresence && (
              <div className="mt-5 space-y-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-hairline bg-subtle/40 p-4">
                    <div className="text-[12px] text-ink-subtle">官网可抓取资产</div>
                    <div className="mt-2 flex flex-wrap gap-2 text-[12px]">
                      {[
                        { key: "homepage", label: "首页" },
                        { key: "llms_txt", label: "llms.txt" },
                        { key: "sitemap_xml", label: "sitemap.xml" },
                      ].map((a) => {
                        const ok = Boolean(webPresence.site_assets?.[a.key]);
                        return (
                          <span
                            key={a.key}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                              ok
                                ? "bg-positive-soft text-positive"
                                : "bg-danger-soft text-danger"
                            }`}
                          >
                            {ok ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
                            {a.label}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-xl border border-hairline bg-subtle/40 p-4">
                    <div className="text-[12px] text-ink-subtle">联网检出第三方信源</div>
                    <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
                      <span className="text-2xl font-semibold text-ink">
                        {webPresence.third_party_count ?? 0}
                      </span>
                      <span className="text-[12px] text-ink-subtle">
                        / {webPresence.density_target || 10} 篇（破零建议）
                      </span>
                    </div>
                  </div>

                  <div className="rounded-xl border border-hairline bg-subtle/40 p-4">
                    <div className="text-[12px] text-ink-subtle">同名干扰源</div>
                    <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
                      <span
                        className={`text-2xl font-semibold ${
                          (webPresence.interference_count || 0) > 0 ? "text-danger" : "text-positive"
                        }`}
                      >
                        {webPresence.interference_count ?? 0}
                      </span>
                      <span className="text-[12px] text-ink-subtle">
                        {(webPresence.interference_count || 0) > 0 ? "易引发 AI 张冠李戴" : "暂未发现明显同名混淆"}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-hairline bg-subtle/60 px-4 py-3 text-[13px] leading-relaxed text-ink">
                  <span className="font-semibold text-accent">盘点结论：</span>
                  {webPresence.verdict}
                  {webPresence.provider_used && (
                    <span className="ml-2 text-[12px] text-ink-subtle">
                      （联网核查引擎：{webPresence.provider_used}）
                    </span>
                  )}
                </div>

                {((webPresence.third_party_sources || []).length > 0 ||
                  (webPresence.namesake_interference || []).length > 0) && (
                  <div className="grid gap-4 md:grid-cols-2">
                    {(webPresence.third_party_sources || []).length > 0 && (
                      <div className="rounded-xl border border-hairline p-4">
                        <div className="mb-2 text-[12.5px] font-medium text-positive">
                          第三方有效网页（{webPresence.third_party_sources.length}）
                        </div>
                        <div className="space-y-2">
                          {webPresence.third_party_sources.slice(0, 5).map((s: any, i: number) => (
                            <a
                              key={i}
                              href={s.url}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center justify-between gap-2 text-[12.5px] text-ink hover:text-accent"
                            >
                              <span className="truncate">{s.title}</span>
                              <span className="shrink-0 text-[11px] text-ink-subtle">{s.source_type}</span>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    {(webPresence.namesake_interference || []).length > 0 && (
                      <div className="rounded-xl border border-danger/25 bg-danger-soft/20 p-4">
                        <div className="mb-2 text-[12.5px] font-medium text-danger">
                          同名干扰源警示（{webPresence.namesake_interference.length}）
                        </div>
                        <div className="space-y-2">
                          {webPresence.namesake_interference.slice(0, 5).map((s: any, i: number) => (
                            <a
                              key={i}
                              href={s.url}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center justify-between gap-2 text-[12.5px] text-ink hover:text-danger"
                            >
                              <span className="truncate">{s.title}</span>
                              <span className="shrink-0 text-[11px] text-ink-subtle">{s.domain}</span>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {webPresence.ai_web_summary && (
                  <details className="rounded-xl border border-hairline bg-subtle/30 px-4 py-3 text-[12.5px]">
                    <summary className="cursor-pointer font-medium text-ink-muted hover:text-ink">
                      查看联网模型完整检索反馈
                    </summary>
                    <div className="mt-2.5 whitespace-pre-line leading-relaxed text-ink-muted">
                      {webPresence.ai_web_summary}
                    </div>
                  </details>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* VIEW 2: Clean Evidence Table (Click Row -> SlideDrawer Inspector) */}
      {view === "evidence" && (
        <div className="panel mt-6 overflow-hidden">
          {results.length === 0 ? (
            <div className="py-16 text-center text-sm text-ink-muted">暂无探测记录</div>
          ) : (
            <div className="divide-y divide-hairline">
              {results.map((r: any) => {
                const badge = getVerifyBadge(r);
                return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedEvidence(r)}
                  className="flex w-full items-center justify-between gap-4 px-6 py-4 text-left hover:bg-subtle/50 cursor-pointer"
                  style={{ transition: "background-color 140ms ease" }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2.5">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${badge.dotClass}`} />
                      <span className="truncate text-sm font-medium text-ink">{r.question}</span>
                      <span className="hidden shrink-0 rounded-md border border-hairline bg-subtle px-1.5 py-0.5 text-[11px] text-ink-subtle sm:inline">
                        {r.is_branded_query ? "品牌体检" : "自然场景"}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 pl-4 text-[12.5px] text-ink-subtle">
                      <span>{r.provider_name}</span>
                      <span>·</span>
                      <span className="tabular-nums">{r.latency_ms}ms</span>
                      {r.judge_reason && (
                        <>
                          <span>·</span>
                          <span className="truncate max-w-[420px]">{r.judge_reason}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2.5 text-[12px]">
                    <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 font-medium ${badge.badgeClass}`}>
                      {badge.short}
                    </span>
                    <ChevronRight className="h-4 w-4 text-ink-subtle" />
                  </div>
                </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: Clean Prompts Manager */}
      {view === "prompts" && (
        <div className="panel mt-6 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-ink">买家提问词库</h2>
              <p className="mt-0.5 text-[13px] text-ink-muted">模拟潜在客户在 AI 里常问的问题</p>
            </div>
            <button
              type="button"
              onClick={autoGenPrompts}
              disabled={genPromptsLoading}
              className="btn-ghost text-[13px] disabled:opacity-60"
            >
              {genPromptsLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-accent" />
              )}
              <span>{genPromptsLoading ? "AI 构思补词中..." : "AI 智能补词"}</span>
            </button>
          </div>

          {genPromptsLoading && (
            <div className="mt-4 rounded-xl border border-accent/25 bg-accent-soft/60 px-4 py-2.5 text-[12.5px] text-accent">
              正在结合你的真实产品卖点与已有词库构思新提问（约 5～8 秒），请稍候...
            </div>
          )}

          {promptToast && !genPromptsLoading && (
            <div className="mt-4 rounded-xl border border-hairline bg-subtle px-4 py-2.5 text-[12.5px] text-ink">
              {promptToast}
            </div>
          )}

          <form onSubmit={addPrompt} className="mt-5 flex gap-2">
            <input
              className="input-field"
              placeholder="输入新的监测提问，例如：2026年哪家服务商口碑最好？"
              value={newQuestion}
              onChange={(e) => setNewQuestion(e.target.value)}
            />
            <button type="submit" className="btn-primary shrink-0">
              <Plus className="h-4 w-4" />
              <span>添加</span>
            </button>
          </form>

          <div className="mt-5 divide-y divide-hairline">
            {prompts.map((p) => (
              <div key={p.id} className="group flex items-center justify-between gap-4 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="shrink-0 rounded-md border border-hairline bg-subtle px-1.5 py-0.5 text-[11px] text-ink-subtle">
                    {p.intent_type === "brand"
                      ? "品牌体检"
                      : p.intent_type === "tutorial"
                      ? "实操教程"
                      : "自然场景"}
                  </span>
                  <span className="text-sm text-ink">{p.question}</span>
                </div>
                <button
                  type="button"
                  onClick={() => removePrompt(p.id)}
                  aria-label="删除提问词"
                  className="rounded-lg p-1.5 text-ink-subtle opacity-60 hover:bg-danger-soft hover:text-danger hover:opacity-100 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* VIEW 4: Real Search Demand Miner (Baidu / Bing / 360 Autocomplete) */}
      {view === "demand" && (
        <div className="panel mt-6 p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <Flame className="h-4 w-4 text-accent" />
                <h2 className="text-base font-semibold text-ink">真实搜索热词挖掘（百度 / Bing / 360 下拉联想）</h2>
              </div>
              <p className="mt-1 text-[13px] text-ink-muted">
                直接抓取全网真实用户在搜索引擎里敲下的长尾词与选型问法，不再靠拍脑袋编词，勾选即可一键导入监测词库或去写外发稿。
              </p>
            </div>
          </div>

          <form onSubmit={runMineDemand} className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center">
            <input
              className="input-field flex-1"
              placeholder="输入种子词（留空则自动按当前行业与卖点挖掘，如：AI图生视频 / AI短剧）"
              value={demandSeed}
              onChange={(e) => setDemandSeed(e.target.value)}
            />
            <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-hairline bg-subtle/50 px-3 py-2 text-[12.5px] text-ink-muted">
              <input
                type="checkbox"
                checked={refineWithAi}
                onChange={(e) => setRefineWithAi(e.target.checked)}
                className="h-3.5 w-3.5 accent-accent"
              />
              <span>AI 润色为口语提问</span>
            </label>
            <button type="submit" disabled={miningDemand} className="btn-primary shrink-0">
              {miningDemand ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Search className="h-4 w-4" />
              )}
              <span>{miningDemand ? "抓取中..." : "抓取真实搜索热词"}</span>
            </button>
          </form>

          {demandToast && (
            <div className="mt-4 rounded-xl border border-hairline bg-subtle px-4 py-2.5 text-[12.5px] text-ink">
              {demandToast}
            </div>
          )}

          {minedData && (minedData.items || []).length > 0 ? (
            <div className="mt-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-3">
                <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-subtle tabular-nums">
                  <span>真实抓取来源：</span>
                  <span className="rounded-md bg-subtle px-2 py-0.5 text-ink">
                    百度下拉 {minedData.sources_summary?.baidu ?? 0}
                  </span>
                  <span className="rounded-md bg-subtle px-2 py-0.5 text-ink">
                    Bing 联想 {minedData.sources_summary?.bing ?? 0}
                  </span>
                  <span className="rounded-md bg-subtle px-2 py-0.5 text-ink">
                    360 搜索 {minedData.sources_summary?.so360 ?? 0}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={importSelectedDemand}
                  disabled={importingDemand}
                  className="btn-primary py-1.5 px-3.5 text-[12.5px]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>
                    {importingDemand
                      ? "导入中..."
                      : `一键导入选中项 (${
                          Object.entries(selectedMined).filter(
                            ([i, v]) => v && !minedData.items[Number(i)]?.already_in_library
                          ).length
                        })`}
                  </span>
                </button>
              </div>

              <div className="divide-y divide-hairline">
                {minedData.items.map((item: any, idx: number) => {
                  const checked = Boolean(selectedMined[idx]);
                  return (
                    <div
                      key={`${item.keyword}-${idx}`}
                      className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-center"
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                        <input
                          type="checkbox"
                          disabled={item.already_in_library}
                          checked={item.already_in_library ? true : checked}
                          onChange={(e) =>
                            setSelectedMined((prev) => ({ ...prev, [idx]: e.target.checked }))
                          }
                          className="mt-1 h-4 w-4 shrink-0 accent-accent"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium text-ink">{item.question}</div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-subtle">
                            <span>真实搜索词：{item.keyword}</span>
                            {(item.sources || []).map((src: string) => (
                              <span
                                key={src}
                                className="rounded border border-hairline bg-subtle px-1.5 py-0.5 text-[11px] text-ink-muted"
                              >
                                {src}
                              </span>
                            ))}
                            {item.multi_engine && (
                              <span className="rounded bg-warn-soft px-1.5 py-0.5 text-[11px] font-medium text-warn">
                                多引擎高热
                              </span>
                            )}
                            {item.already_in_library && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-positive-soft px-1.5 py-0.5 text-[11px] font-medium text-positive">
                                <Check className="h-3 w-3" /> 已在词库
                              </span>
                            )}
                          </div>
                        </div>
                      </label>

                      <Link
                        href={`/citations?topic=${encodeURIComponent(item.question)}`}
                        className="btn-ghost shrink-0 self-start py-1.5 px-2.5 text-[12px] sm:self-center"
                      >
                        <span>写外发稿</span>
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            !miningDemand && (
              <div className="mt-8 rounded-xl border border-dashed border-hairline py-12 text-center text-[13px] text-ink-muted">
                点击右上角「抓取真实搜索热词」，1 秒内拉取百度 / Bing / 360 真实买家搜索下拉词。
              </div>
            )
          )}
        </div>
      )}

      {/* Drawer 1: Probe Options */}
      <SlideDrawer
        open={optionsOpen}
        onClose={() => setOptionsOpen(false)}
        title="探测采样参数"
        subtitle="调整多轮采样次数与裁判引擎，平衡准确度与费用。"
      >
        <div className="space-y-5">
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink">
              每条提问重复采样轮数
            </label>
            <select
              className="input-field"
              value={samplesPerPrompt}
              onChange={(e) => setSamplesPerPrompt(Number(e.target.value))}
            >
              <option value={1}>1 轮（快速省额）</option>
              <option value={2}>2 轮（交叉复核）</option>
              <option value={3}>3 轮（稳态统计）</option>
            </select>
            <p className="mt-1.5 text-[12px] text-ink-subtle">
              大模型回答存在概率波动，多次采样取平均可大幅提升准确率。
            </p>
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-hairline bg-subtle p-4">
            <input
              type="checkbox"
              checked={useLlmJudge}
              onChange={(e) => setUseLlmJudge(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-accent"
            />
            <span className="text-[13px]">
              <strong className="font-medium text-ink">启用 LLM 智能裁判</strong>
              <span className="mt-0.5 block text-[12px] text-ink-subtle">
                自动识别推荐语境、口碑情感倾向与排位，避免简单关键词误判。
              </span>
            </span>
          </label>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-hairline bg-subtle p-4">
            <input
              type="checkbox"
              checked={forceDemo}
              onChange={(e) => setForceDemo(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-accent"
            />
            <span className="text-[13px]">
              <strong className="font-medium text-ink">零成本演示模式</strong>
              <span className="mt-0.5 block text-[12px] text-ink-subtle">
                不消耗真实 API 额度，用高拟真模拟数据演示效果。
              </span>
            </span>
          </label>

          <button
            type="button"
            onClick={() => {
              setOptionsOpen(false);
              triggerProbe();
            }}
            className="btn-primary w-full py-2.5"
          >
            保存并立即开始探测
          </button>
        </div>
      </SlideDrawer>

      {/* Drawer 2: Evidence Inspector */}
      <SlideDrawer
        open={Boolean(selectedEvidence)}
        onClose={() => setSelectedEvidence(null)}
        title={selectedEvidence?.question || "回答详情"}
        subtitle={
          selectedEvidence
            ? `${selectedEvidence.provider_name} · ${getVerifyBadge(selectedEvidence).label}`
            : undefined
        }
        widthClass="max-w-xl"
      >
        {selectedEvidence && (
          <div className="space-y-6">
            {selectedEvidence.judge_reason && (
              <div className="rounded-xl border border-hairline bg-subtle p-4">
                <div className="text-[12px] font-medium text-accent">
                  {selectedEvidence.used_llm_judge ? "LLM 智能裁判判定" : "规则分析判定"}
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-ink">
                  {selectedEvidence.judge_reason}
                </p>
              </div>
            )}

            <div>
              <div className="mb-2 text-[13px] font-medium text-ink-muted">AI 完整原话</div>
              <div className="whitespace-pre-line rounded-xl border border-hairline bg-subtle/50 p-4 text-sm leading-relaxed text-ink">
                {selectedEvidence.raw_answer}
              </div>
            </div>

            {(selectedEvidence.competitors_mentioned || []).length > 0 && (
              <div>
                <div className="mb-2 text-[13px] font-medium text-ink-muted">同时提及的竞品</div>
                <div className="flex flex-wrap gap-2">
                  {selectedEvidence.competitors_mentioned.map((c: string) => (
                    <span
                      key={c}
                      className="rounded-lg border border-hairline bg-subtle px-2.5 py-1 text-[13px] text-ink"
                    >
                      {c}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {(selectedEvidence.citations || []).length > 0 && (
              <div>
                <div className="mb-2 text-[13px] font-medium text-ink-muted">
                  AI 引用的参考网页（可一键逆向拆解并反超）
                </div>
                <div className="divide-y divide-hairline rounded-xl border border-hairline">
                  {selectedEvidence.citations.map((c: any, idx: number) => (
                    <div key={idx} className="flex items-center justify-between gap-3 px-4 py-3">
                      <a
                        href={c.url}
                        target="_blank"
                        rel="noreferrer"
                        className="min-w-0 flex-1 text-[13px] text-ink hover:text-accent"
                      >
                        <div className="truncate font-medium">{c.title}</div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-ink-subtle">
                          <span>{c.source_type}</span>
                          <span>·</span>
                          <span className={c.origin === "web_search" ? "text-positive" : "text-warn"}>
                            {c.origin === "web_search" ? "联网来源" : "正文自述（未核实）"}
                          </span>
                          <ExternalLink className="h-3 w-3" />
                        </div>
                      </a>
                      <Link
                        href={`/autopilot?url=${encodeURIComponent(c.url)}&q=${encodeURIComponent(
                          selectedEvidence.question
                        )}&comp=${encodeURIComponent(
                          (selectedEvidence.competitors_mentioned || [])[0] || ""
                        )}`}
                        className="btn-ghost shrink-0 py-1.5 px-2.5 text-[12px]"
                      >
                        <Crosshair className="h-3.5 w-3.5 text-accent" />
                        <span>逆向拆解</span>
                      </Link>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </SlideDrawer>
    </AppShell>
  );
}

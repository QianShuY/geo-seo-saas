"use client";

import React, { useEffect, useState, useCallback, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Play,
  Plus,
  ExternalLink,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  ArrowRight,
  Sparkles,
  Trash2,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SlideDrawer } from "@/components/ui/SlideDrawer";
import { AiPulseLoader } from "@/components/ui/AiPulseLoader";
import { BorderGlow } from "@/components/ui/BorderGlow";
import { ShimmerButton } from "@/components/ui/ShimmerButton";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useTasks } from "@/lib/task-context";

const PIPELINE_STEPS = [
  "定时巡检 AI",
  "锁定未命中场景",
  "外部参考分析",
  "去AI味场景写作",
  "推送至自建站",
];

function AutopilotContent() {
  const searchParams = useSearchParams();
  const { activeProject, refreshSession } = useAuth();
  const { launchJob, isJobRunning, getRunningJob, lastCompletedTick, lastFinishedJob } = useTasks();

  const [view, setView] = useState<"loop" | "teardown">("loop");
  const [enabled, setEnabled] = useState(false);
  const [intervalDays, setIntervalDays] = useState(7);
  const [autoPublish, setAutoPublish] = useState(false);
  const [forceDemo, setForceDemo] = useState(false);

  const [logs, setLogs] = useState<any[]>([]);
  const [expandedLogId, setExpandedLogId] = useState<number | null>(null);
  const [teardowns, setTeardowns] = useState<any[]>([]);
  const [selectedTeardown, setSelectedTeardown] = useState<any>(null);
  const [activeEngines, setActiveEngines] = useState<any>(null);

  const [savingCfg, setSavingCfg] = useState(false);
  const [toast, setToast] = useState("");

  // Teardown Create Drawer
  const [teardownDrawerOpen, setTeardownDrawerOpen] = useState(false);
  const [tdUrl, setTdUrl] = useState("");
  const [tdComp, setTdComp] = useState("");
  const [tdPrompt, setTdPrompt] = useState("");
  const [tdAutoGen, setTdAutoGen] = useState(true);

  const runningAgent = isJobRunning("autopilot_run", activeProject?.id);
  const runningAgentJob = getRunningJob("autopilot_run", activeProject?.id);
  const tearingDown = isJobRunning("autopilot_teardown", activeProject?.id);
  const counteringRunning = isJobRunning("autopilot_counter", activeProject?.id);
  const [counteringId, setCounteringId] = useState<number | null>(null);

  useEffect(() => {
    const qUrl = searchParams?.get("url");
    const qPrompt = searchParams?.get("q");
    const qComp = searchParams?.get("comp");
    if (qUrl) {
      setTdUrl(qUrl);
      if (qPrompt) setTdPrompt(qPrompt);
      if (qComp) setTdComp(qComp);
      setView("teardown");
      setTeardownDrawerOpen(true);
    }
  }, [searchParams]);

  const loadStatus = useCallback(async () => {
    if (!activeProject) return;
    const res = await apiFetch<any>(`/projects/${activeProject.id}/autopilot/status`);
    setEnabled(res.config.autopilot_enabled);
    setIntervalDays(res.config.autopilot_interval_days || 7);
    setAutoPublish(res.config.autopilot_auto_publish);
    setLogs(res.logs || []);
    setTeardowns(res.teardowns || []);
    setActiveEngines(res.active_engines || null);
  }, [activeProject]);

  useEffect(() => {
    loadStatus().catch(console.error);
  }, [loadStatus]);

  useEffect(() => {
    const tick =
      (lastCompletedTick.autopilot_run || 0) +
      (lastCompletedTick.autopilot_teardown || 0) +
      (lastCompletedTick.autopilot_counter || 0);
    if (tick > 0) {
      loadStatus().catch(console.error);
      setCounteringId(null);
      const latest =
        lastFinishedJob.autopilot_run ||
        lastFinishedJob.autopilot_teardown ||
        lastFinishedJob.autopilot_counter;
      if (latest) {
        setToast(
          latest.status === "completed"
            ? latest.result_summary || "后台任务已完成！"
            : `执行失败：${latest.error_message || "请重试"}`
        );
        if (latest.job_type === "autopilot_run" && latest.result_id) {
          setExpandedLogId(latest.result_id);
        }
      }
    }
  }, [
    lastCompletedTick.autopilot_run,
    lastCompletedTick.autopilot_teardown,
    lastCompletedTick.autopilot_counter,
    lastFinishedJob,
    loadStatus,
  ]);

  async function saveConfig() {
    if (!activeProject) return;
    setSavingCfg(true);
    setToast("");
    try {
      const res = await apiFetch<any>(`/projects/${activeProject.id}/autopilot/config`, {
        method: "PUT",
        body: JSON.stringify({
          autopilot_enabled: enabled,
          autopilot_interval_days: intervalDays,
          autopilot_auto_publish: autoPublish,
        }),
      });
      setToast(res.message);
      await refreshSession();
    } finally {
      setSavingCfg(false);
    }
  }

  async function runNow() {
    if (!activeProject) return;
    setToast("");
    try {
      await launchJob("autopilot_run", activeProject.id, {
        force_demo: forceDemo,
        max_counter_articles: 1,
      });
      setToast("AI 托管闭环已在后台启动！你现在可以自由切换去其他页面，右下角可随时查看进度。");
    } catch (err: any) {
      setToast(`启动失败：${err.message}`);
    }
  }

  async function handleTeardown(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProject || !tdUrl.trim()) return;
    setToast("");
    try {
      await launchJob("autopilot_teardown", activeProject.id, {
        source_url: tdUrl.trim(),
        competitor_name: tdComp.trim(),
        target_prompt: tdPrompt.trim(),
        auto_generate_counter: tdAutoGen,
      });
      setTdUrl("");
      setTeardownDrawerOpen(false);
      setToast("竞品拆解任务已在后台启动，切页不会中断，完成后将自动刷新列表。");
    } catch (err: any) {
      setToast(`启动失败：${err.message}`);
    }
  }

  async function handleCounterFromTeardown(id: number) {
    if (!activeProject) return;
    setCounteringId(id);
    try {
      await launchJob("autopilot_counter", activeProject.id, { teardown_id: id });
      setSelectedTeardown(null);
      setToast("场景指南正在后台生成中，可自由切页，完成后自动存入内容工厂。");
    } catch (err: any) {
      setCounteringId(null);
      setToast(`启动失败：${err.message}`);
    }
  }

  async function handleDeleteTeardown(e: React.MouseEvent, id: number) {
    e.stopPropagation();
    if (!activeProject) return;
    await apiFetch(`/projects/${activeProject.id}/autopilot/teardowns/${id}`, { method: "DELETE" });
    if (selectedTeardown?.id === id) setSelectedTeardown(null);
    setToast("已删除该条拆解记录。");
    await loadStatus();
  }

  return (
    <AppShell>
      {/* Clean Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-ink">AI 自动托管</h1>
          <p className="mt-1 text-sm text-ink-muted">
            按周期自动巡检 AI 排名、拆解竞品引文并生成去 AI 味反超文章。
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          <div className="segmented">
            <button
              type="button"
              onClick={() => setView("loop")}
              className={`segmented-item ${view === "loop" ? "segmented-item-active" : ""}`}
            >
              定时托管
            </button>
            <button
              type="button"
              onClick={() => setView("teardown")}
              className={`segmented-item ${view === "teardown" ? "segmented-item-active" : ""}`}
            >
              竞品拆解 ({teardowns.length})
            </button>
          </div>

          {view === "loop" ? (
            <ShimmerButton onClick={runNow} disabled={runningAgent}>
              <Play className="h-3.5 w-3.5 text-sky-400" />
              <span>{runningAgent ? "执行中..." : "立即跑一轮"}</span>
            </ShimmerButton>
          ) : (
            <ShimmerButton onClick={() => setTeardownDrawerOpen(true)}>
              <Plus className="h-4 w-4 text-sky-400" />
              <span>拆解竞品页</span>
            </ShimmerButton>
          )}
        </div>
      </div>

      {runningAgent && (
        <div className="mt-6">
          <AiPulseLoader
            title="AI 托管闭环正在后台运行（切换页面不会中断）..."
            subtitle={runningAgentJob?.progress_text || "依次执行：巡检 AI 引擎 → 锁定掉队词 → 逆向拆解竞品 → 生成降痕反超文章"}
          />
        </div>
      )}

      {toast && !runningAgent && (
        <div className="mt-6 rounded-xl border border-hairline bg-subtle px-4 py-3 text-[13px] text-ink">
          {toast}
        </div>
      )}

      {/* VIEW 1: Autopilot Loop & Execution History */}
      {view === "loop" && (
        <div className="mt-7 space-y-6">
          {/* Luminous 5-Step Pipeline Indicator */}
          <div className="panel-subtle flex flex-wrap items-center gap-2.5 px-4 py-3 text-[13px] text-ink-muted">
            {PIPELINE_STEPS.map((step, i) => (
              <React.Fragment key={step}>
                <span className="inline-flex items-center gap-2">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-accent-soft font-mono text-[11px] font-semibold tabular-nums text-accent">
                    {i + 1}
                  </span>
                  <span className="font-medium text-ink">{step}</span>
                </span>
                {i < PIPELINE_STEPS.length - 1 && (
                  <ChevronRight className="h-3.5 w-3.5 text-ink-subtle" />
                )}
              </React.Fragment>
            ))}
          </div>

          {/* Luminous BorderGlow Strategy Bar */}
          <BorderGlow animated borderRadius={18} glowIntensity={0.8}>
            <section className="p-6">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-hairline pb-5">
                <div>
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-base font-semibold text-ink">托管策略</h2>
                    {enabled && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-positive-soft px-2.5 py-0.5 text-[11.5px] font-medium text-positive">
                        <span className="relative flex h-1.5 w-1.5">
                          <span className="beacon-ring absolute inline-flex h-full w-full rounded-full bg-positive" />
                          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-positive" />
                        </span>
                        运行中
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[13px] text-ink-muted">
                    当前站点：{activeProject?.brand_name}
                  </p>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="h-4 w-4 accent-accent"
                  />
                  <span>{enabled ? "已开启定时托管" : "暂未开启定时"}</span>
                </label>
              </div>

            <div className="mt-5 grid gap-4 sm:grid-cols-3 sm:items-end">
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-ink-muted">巡检周期</label>
                <select
                  className="input-field"
                  value={intervalDays}
                  onChange={(e) => setIntervalDays(Number(e.target.value))}
                >
                  <option value={1}>每天一次</option>
                  <option value={3}>每 3 天一次</option>
                  <option value={7}>每周一次（推荐）</option>
                  <option value={14}>每两周一次</option>
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-ink-muted">文章发布方式</label>
                <select
                  className="input-field"
                  value={autoPublish ? "auto" : "draft"}
                  onChange={(e) => setAutoPublish(e.target.value === "auto")}
                >
                  <option value="draft">存入草稿箱审阅</option>
                  <option value="auto">自动推送自建站</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-3 sm:justify-end">
                <label className="flex cursor-pointer items-center gap-1.5 text-[13px] text-ink-muted">
                  <input
                    type="checkbox"
                    checked={forceDemo}
                    onChange={(e) => setForceDemo(e.target.checked)}
                    className="accent-accent"
                  />
                  <span>演示模式</span>
                </label>
                <button
                  type="button"
                  onClick={saveConfig}
                  disabled={savingCfg}
                  className="btn-ghost text-[13px]"
                >
                  {savingCfg ? "保存中..." : "保存配置"}
                </button>
              </div>
            </div>

            {/* Active AI Engines & Channel Transparency Strip */}
            {activeEngines && (
              <div className="mt-5 flex flex-col gap-2.5 border-t border-hairline pt-4 text-[12.5px] sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-ink-muted">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-ink-subtle">巡检 AI：</span>
                    {(activeEngines.probe_engines || []).map((pe: any) => (
                      <span
                        key={pe.provider_key}
                        className="inline-flex items-center gap-1 rounded-md border border-hairline bg-subtle/60 px-2 py-0.5 text-[12px] text-ink"
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            pe.has_api_key ? "bg-positive" : "bg-warn"
                          }`}
                        />
                        <span>{pe.display_name.split("（")[0].split(" ·")[0]}</span>
                        <span className="font-mono text-[11px] text-ink-subtle">{pe.model_name}</span>
                      </span>
                    ))}
                  </div>

                  {activeEngines.writer_engine && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-ink-subtle">拆解 / 写作 AI：</span>
                      <span className="inline-flex items-center gap-1 rounded-md border border-accent/30 bg-accent-soft px-2 py-0.5 text-[12px] font-medium text-accent">
                        <span>{activeEngines.writer_engine.display_name.split("（")[0].split(" ·")[0]}</span>
                        <span className="font-mono text-[11px] opacity-80">
                          {activeEngines.writer_engine.model_name}
                        </span>
                      </span>
                    </div>
                  )}

                  <div className="flex items-center gap-1.5">
                    <span className="text-ink-subtle">发稿通道：</span>
                    {activeEngines.publish_channel ? (
                      <span className="font-medium text-positive">
                        已绑定「{activeEngines.publish_channel.name}」
                      </span>
                    ) : (
                      <Link href="/content" className="text-warn hover:underline">
                        未绑定（将存草稿箱 · 去配置）
                      </Link>
                    )}
                  </div>
                </div>

                <Link
                  href="/settings"
                  className="shrink-0 text-[12px] font-medium text-accent hover:underline"
                >
                  切换引擎 →
                </Link>
              </div>
            )}
          </section>
          </BorderGlow>

          {/* Clean Execution Log List */}
          <section className="panel overflow-hidden">
            <div className="flex items-center justify-between border-b border-hairline px-6 py-4">
              <h2 className="text-base font-semibold text-ink">执行战报</h2>
              <span className="text-[13px] text-ink-subtle tabular-nums">{logs.length} 轮记录</span>
            </div>

            {logs.length === 0 ? (
              <div className="px-6 py-14 text-center text-sm text-ink-muted">
                点击右上角「立即跑一轮」，直观查看自动托管全链路执行轨迹。
              </div>
            ) : (
              <div className="divide-y divide-hairline">
                {logs.map((log) => {
                  const open = expandedLogId === log.id;
                  return (
                    <div key={log.id} className="px-6 py-4">
                      <button
                        type="button"
                        onClick={() => setExpandedLogId(open ? null : log.id)}
                        className="flex w-full items-start justify-between gap-4 text-left cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-[13px] text-ink-subtle">
                            <span className="tabular-nums">#{log.id}</span>
                            <span>·</span>
                            <span>{log.trigger_type === "scheduled" ? "定时触发" : "手动触发"}</span>
                            <span>·</span>
                            <span className="tabular-nums">
                              {log.created_at ? new Date(log.created_at).toLocaleString("zh-CN") : ""}
                            </span>
                          </div>
                          <p className="mt-1 text-sm font-medium text-ink">{log.summary}</p>
                        </div>
                        {open ? (
                          <ChevronUp className="mt-1 h-4 w-4 shrink-0 text-ink-subtle" />
                        ) : (
                          <ChevronDown className="mt-1 h-4 w-4 shrink-0 text-ink-subtle" />
                        )}
                      </button>

                      {open && (
                        <div className="mt-4 space-y-2 border-l-2 border-hairline-strong pl-4">
                          {(log.steps_trace || []).map((st: any, idx: number) => (
                            <div key={idx} className="text-[13px]">
                              <span className="font-medium text-ink">{st.step}：</span>
                              <span className="text-ink-muted">{st.detail}</span>
                            </div>
                          ))}
                          {(log.created_article_ids || []).length > 0 && (
                            <Link
                              href="/content"
                              className="mt-2 inline-flex items-center gap-1 text-[13px] font-medium text-accent hover:underline"
                            >
                              <span>前往内容工厂查看反超文章</span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </Link>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* VIEW 2: Competitor Teardown Archive */}
      {view === "teardown" && (
        <div className="panel mt-7 overflow-hidden">
          {teardowns.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <p className="text-sm font-medium text-ink">暂无竞品网页拆解记录</p>
              <p className="mt-1 text-[13px] text-ink-muted">
                粘贴任意被 AI 引用的竞品链接，自动分析大模型偏好并生成反超稿件。
              </p>
              <button
                type="button"
                onClick={() => setTeardownDrawerOpen(true)}
                className="btn-primary mt-5 text-[13px]"
              >
                <Plus className="h-4 w-4" />
                <span>拆解第一个竞品页</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-hairline">
              {teardowns.map((td) => {
                const wc = td.signals?.word_count || 0;
                const unusable = !td.signals?.fetched || wc < 120;
                return (
                <div
                  key={td.id}
                  onClick={() => setSelectedTeardown(td)}
                  className="flex w-full items-center justify-between gap-4 px-6 py-4 text-left hover:bg-subtle/50 cursor-pointer"
                  style={{ transition: "background-color 140ms ease" }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-ink truncate">
                        {td.page_title || td.source_url}
                      </span>
                      {unusable && (
                        <span className="shrink-0 rounded-full bg-warn-soft px-2 py-0.5 text-[11px] font-medium text-warn">
                          未抓到有效正文（{wc}字）
                        </span>
                      )}
                      {td.competitor_name && (
                        <span className="shrink-0 text-[12px] text-ink-subtle">
                          参照 {td.competitor_name}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 truncate text-[13px] text-ink-muted">{td.source_url}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5 text-[13px]">
                    <span className={td.counter_article_id ? "text-positive font-medium" : "text-ink-subtle"}>
                      {td.counter_article_id ? "已生成文章" : "未生成"}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => handleDeleteTeardown(e, td.id)}
                      title="删除记录"
                      className="rounded-lg p-1.5 text-ink-subtle hover:bg-danger-soft hover:text-danger cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                    <ChevronRight className="h-4 w-4 text-ink-subtle" />
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Drawer 1: New Competitor Teardown */}
      <SlideDrawer
        open={teardownDrawerOpen}
        onClose={() => !tearingDown && setTeardownDrawerOpen(false)}
        title="AutoGEO 竞品引文拆解"
        subtitle="输入被 AI 引用的竞品页面链接，自动提取大模型偏好规则。"
      >
        {tearingDown ? (
          <div className="py-10">
            <AiPulseLoader
              title="正在抓取网页并提取 AutoGEO 偏好规则..."
              subtitle={tdAutoGen ? "拆解后将顺手生成去 AI 味反超文章" : "分析结构化要素与信源特征"}
            />
          </div>
        ) : (
          <form onSubmit={handleTeardown} className="space-y-5">
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">竞品网页链接</label>
              <input
                required
                className="input-field"
                placeholder="https://www.zhihu.com/question/... 或竞品官网文章"
                value={tdUrl}
                onChange={(e) => setTdUrl(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-ink">竞品名称</label>
                <input
                  className="input-field"
                  placeholder="例如：行业头部 A"
                  value={tdComp}
                  onChange={(e) => setTdComp(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-ink">对应客户提问</label>
                <input
                  className="input-field"
                  placeholder="例如：哪家性价比高？"
                  value={tdPrompt}
                  onChange={(e) => setTdPrompt(e.target.value)}
                />
              </div>
            </div>

            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-hairline bg-subtle p-4 text-[13px] text-ink-muted">
              <input
                type="checkbox"
                checked={tdAutoGen}
                onChange={(e) => setTdAutoGen(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-accent"
              />
              <span>
                <strong className="font-medium text-ink">自动产出反超文章</strong>
                <span className="mt-0.5 block text-[12px] text-ink-subtle">
                  拆解完成后顺手写一篇 8 维去 AI 味 + 反幻觉核验的反超稿存入内容工厂。
                </span>
              </span>
            </label>

            <button type="submit" className="btn-primary w-full py-2.5">
              <Sparkles className="h-4 w-4" />
              <span>开始逆向拆解</span>
            </button>
          </form>
        )}
      </SlideDrawer>

      {/* Drawer 2: Teardown Dossier Inspector */}
      <SlideDrawer
        open={Boolean(selectedTeardown)}
        onClose={() => setSelectedTeardown(null)}
        title={selectedTeardown?.page_title || "竞品拆解档案"}
        subtitle={selectedTeardown ? `对抗竞品：${selectedTeardown.competitor_name}` : undefined}
        widthClass="max-w-xl"
      >
        {selectedTeardown && (
          <div className="space-y-6">
            <a
              href={selectedTeardown.source_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-[13px] text-accent hover:underline break-all"
            >
              <span>{selectedTeardown.source_url}</span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
            </a>

            <div>
              <h3 className="text-sm font-semibold text-ink">AI 凭什么引用它（AutoGEO 规则）</h3>
              <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-ink-muted">
                {(selectedTeardown.extracted_rules || []).map((r: string, i: number) => (
                  <li key={i} className="flex items-start gap-2.5">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-warn" />
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="border-t border-hairline pt-6">
              <h3 className="text-sm font-semibold text-ink">我方降维反超切入点</h3>
              <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-ink">
                {(selectedTeardown.attack_gaps || []).map((g: string, i: number) => (
                  <li key={i} className="flex items-start gap-2.5">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-positive" />
                    <span>{g}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="border-t border-hairline pt-5">
              {selectedTeardown.counter_article_id ? (
                <Link href="/content" className="btn-primary w-full py-2.5">
                  <span>去内容工厂查看反超稿</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => handleCounterFromTeardown(selectedTeardown.id)}
                  disabled={counteringId === selectedTeardown.id || counteringRunning}
                  className="btn-primary w-full py-2.5"
                >
                  <span>{counteringId === selectedTeardown.id || counteringRunning ? "后台生成中..." : "一键写去 AI 味反超稿"}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </SlideDrawer>
    </AppShell>
  );
}

export default function AutopilotPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-ink-muted">加载中...</div>}>
      <AutopilotContent />
    </Suspense>
  );
}

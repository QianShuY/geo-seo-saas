"use client";

import React, { useEffect, useState, useCallback } from "react";
import { Search, Copy, Check, ChevronDown, ChevronUp, Send, Download } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { ScoreGauge } from "@/components/ScoreGauge";
import { IndexingPushCenter } from "@/components/IndexingPushCenter";
import { AiPulseLoader } from "@/components/ui/AiPulseLoader";
import { BorderGlow } from "@/components/ui/BorderGlow";
import { ShimmerButton } from "@/components/ui/ShimmerButton";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useTasks } from "@/lib/task-context";

export default function SeoAuditPage() {
  const { activeProject } = useAuth();
  const { launchJob, isJobRunning, getRunningJob, lastCompletedTick, lastFinishedJob } = useTasks();
  const [audits, setAudits] = useState<any[]>([]);
  const [targetUrl, setTargetUrl] = useState("");
  const [maxPages, setMaxPages] = useState(10);
  const running = isJobRunning("seo_audit", activeProject?.id);
  const runningJob = getRunningJob("seo_audit", activeProject?.id);

  const [view, setView] = useState<"checks" | "kit" | "pages" | "indexing">("checks");
  const [expandedIdx, setExpandedIdx] = useState<number | null>(0);
  const [activeCodeTab, setActiveCodeTab] = useState<"llms" | "llms_full" | "schema">("llms");
  const [copiedKey, setCopiedKey] = useState("");
  const [auditError, setAuditError] = useState("");

  useEffect(() => {
    if (typeof window !== "undefined") {
      const tab = new URLSearchParams(window.location.search).get("tab");
      if (tab === "indexing" || tab === "kit" || tab === "pages" || tab === "checks") {
        setView(tab);
      }
    }
  }, []);

  const loadAudits = useCallback(async () => {
    if (!activeProject) return;
    setTargetUrl(activeProject.domain);
    const list = await apiFetch<any[]>(`/projects/${activeProject.id}/seo/audits`);
    setAudits(list);
  }, [activeProject]);

  useEffect(() => {
    loadAudits().catch(console.error);
  }, [loadAudits]);

  useEffect(() => {
    if ((lastCompletedTick.seo_audit || 0) > 0) {
      loadAudits().catch(console.error);
      const j = lastFinishedJob.seo_audit;
      if (j && j.status === "failed") {
        setAuditError(`体检失败：${j.error_message || "请检查网站地址"}`);
      }
    }
  }, [lastCompletedTick.seo_audit, lastFinishedJob, loadAudits]);

  async function runAudit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProject) return;
    setAuditError("");
    try {
      await launchJob("seo_audit", activeProject.id, {
        target_url: targetUrl,
        max_pages: maxPages,
      });
    } catch (err: any) {
      setAuditError(`体检启动失败：${err.message || "请检查网站地址或稍后重试"}`);
    }
  }

  function copyCode(key: string, text: string) {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(""), 2000);
  }

  const latest = audits[0] || null;
  const checks = latest?.checks || [];
  const pagesCrawled = latest?.pages_crawled || [];

  return (
    <AppShell>
      {/* Clean Header + Integrated URL Scanner */}
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-ink">网站体检与收录</h1>
          <p className="mt-1 text-sm text-ink-muted">
            检查传统 SEO 与 AI 爬虫友好度，生成 llms.txt，并一键直推百度与 Bing (IndexNow) 加速收录。
          </p>
        </div>

        <form onSubmit={runAudit} className="flex w-full max-w-xl flex-wrap items-center gap-2">
          <input
            className="input-field flex-1 min-w-[200px]"
            placeholder="https://your-site.com"
            value={targetUrl}
            onChange={(e) => setTargetUrl(e.target.value)}
          />
          <select
            aria-label="抓取深度"
            className="input-field w-auto"
            value={maxPages}
            onChange={(e) => setMaxPages(Number(e.target.value))}
          >
            <option value={1}>首页 (1页)</option>
            <option value={10}>深爬 (10页)</option>
            <option value={20}>全站 (20页)</option>
          </select>
          <ShimmerButton type="submit" disabled={running} className="shrink-0">
            <Search className="h-4 w-4 text-sky-400" />
            <span>{running ? "体检中..." : "开始体检"}</span>
          </ShimmerButton>
        </form>
      </div>

      {running && (
        <div className="mt-6">
          <AiPulseLoader
            title="正在后台递归体检网站（切换页面不会中断）..."
            subtitle={runningJob?.progress_text || `检测死链、标题重复、Agent Token 密度，并生成 /llms.txt 语料包`}
          />
        </div>
      )}

      {auditError && !running && (
        <div className="mt-6 rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-[13px] text-danger">
          {auditError}
        </div>
      )}

      {latest && (
        <BorderGlow animated borderRadius={18} glowIntensity={0.85} className="mt-7">
          <section className="p-6">
            <div className="grid gap-6 lg:grid-cols-12 lg:items-center">
              <div className="flex justify-around lg:col-span-5">
                <ScoreGauge score={latest.overall_score} label="综合分" size={96} />
                <ScoreGauge score={latest.seo_score} label="传统 SEO" size={96} />
                <ScoreGauge score={latest.ai_readiness_score} label="AI 友好" size={96} />
              </div>

              <div className="border-t border-hairline pt-5 lg:col-span-7 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
                <p className="text-sm leading-relaxed text-ink">{latest.summary_plain}</p>
                <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-ink-muted tabular-nums">
                  <span>
                    状态码 <strong className="font-medium text-ink">{latest.crawled_meta?.http_status ?? "-"}</strong>
                  </span>
                  <span>
                    响应 <strong className="font-medium text-ink">{latest.crawled_meta?.load_ms ?? "-"}ms</strong>
                  </span>
                  <span>
                    正文 <strong className="font-medium text-ink">{latest.crawled_meta?.word_count ?? 0} 字</strong>
                  </span>
                  <span>
                    /llms.txt{" "}
                    <strong className={latest.crawled_meta?.has_llms_txt ? "text-positive" : "text-danger"}>
                      {latest.crawled_meta?.has_llms_txt ? "已部署" : "缺失"}
                    </strong>
                  </span>
                </div>
              </div>
            </div>
          </section>
        </BorderGlow>
      )}

      {/* Segmented View Switch (always accessible, including Search Engine Indexing Push) */}
      <div className="mt-7">
        <div className="segmented flex-wrap">
          <button
            type="button"
            onClick={() => setView("checks")}
            className={`segmented-item ${view === "checks" ? "segmented-item-active" : ""}`}
          >
            逐项诊断 ({checks.length})
          </button>
          <button
            type="button"
            onClick={() => setView("kit")}
            className={`segmented-item ${view === "kit" ? "segmented-item-active" : ""}`}
          >
            AI 喂饭包代码
          </button>
          <button
            type="button"
            onClick={() => setView("pages")}
            className={`segmented-item ${view === "pages" ? "segmented-item-active" : ""}`}
          >
            深爬页面 ({pagesCrawled.length})
          </button>
          <button
            type="button"
            onClick={() => setView("indexing")}
            className={`segmented-item inline-flex items-center gap-1.5 ${
              view === "indexing" ? "segmented-item-active" : ""
            }`}
          >
            <Send className="h-3.5 w-3.5 text-accent" />
            <span>收录直推（百度 / Bing）</span>
          </button>
        </div>
      </div>

      {/* VIEW 4: Native Search Engine Indexing Push Center (Baidu / Bing / IndexNow) */}
      {view === "indexing" && activeProject && (
        <IndexingPushCenter
          projectId={activeProject.id}
          projectDomain={activeProject.domain}
        />
      )}

      {view !== "indexing" && !latest && !running && (
        <div className="panel mt-5 px-6 py-14 text-center text-sm text-ink-muted">
          点击右上角「开始体检」，30 秒内完成 SEO + AI 友好度扫描并生成 /llms.txt 语料包；或直接切换到「收录直推」配置百度与 Bing (IndexNow) 推送。
        </div>
      )}

      {latest && (
        <>

          {/* VIEW 1: Collapsible Check Rows (Zero Wall of Text!) */}
          {view === "checks" && (
            <div className="panel mt-5 divide-y divide-hairline overflow-hidden">
              {checks.map((c: any, idx: number) => {
                const open = expandedIdx === idx;
                return (
                  <div key={idx} className="px-6 py-4">
                    <button
                      type="button"
                      onClick={() => setExpandedIdx(open ? null : idx)}
                      className="flex w-full items-center justify-between gap-4 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            c.status === "pass"
                              ? "bg-positive"
                              : c.status === "warn"
                              ? "bg-warn"
                              : "bg-danger"
                          }`}
                        />
                        <span className="truncate text-sm font-medium text-ink">{c.title}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-3 text-[12px] text-ink-subtle">
                        <span>{c.category === "geo" ? "AI 专项" : "SEO"}</span>
                        {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </div>
                    </button>

                    {open && (
                      <div className="mt-3 pl-5 space-y-2 text-[13.5px] leading-relaxed">
                        <p className="text-ink-muted">{c.plain_explanation}</p>
                        <p className="text-ink">
                          <span className="font-medium text-accent">修复方式：</span>
                          {c.how_to_fix}
                        </p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* VIEW 2: Clean Code Starter Kit */}
          {view === "kit" && (
            <div className="panel mt-5 p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="segmented">
                  {[
                    { k: "llms", l: "/llms.txt" },
                    { k: "llms_full", l: "/llms-full.txt" },
                    { k: "schema", l: "JSON-LD" },
                  ].map((t) => (
                    <button
                      key={t.k}
                      type="button"
                      onClick={() => setActiveCodeTab(t.k as any)}
                      className={`segmented-item ${activeCodeTab === t.k ? "segmented-item-active" : ""}`}
                    >
                      {t.l}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  {activeCodeTab !== "schema" && (
                    <button
                      type="button"
                      onClick={() => {
                        const text =
                          activeCodeTab === "llms"
                            ? latest.llms_txt || ""
                            : latest.llms_full_txt || "";
                        const filename = activeCodeTab === "llms" ? "llms.txt" : "llms-full.txt";
                        const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = filename;
                        document.body.appendChild(a);
                        a.click();
                        a.remove();
                        URL.revokeObjectURL(url);
                      }}
                      className="btn-ghost text-[13px]"
                    >
                      <Download className="h-3.5 w-3.5 text-accent" />
                      <span>下载 {activeCodeTab === "llms" ? "llms.txt" : "llms-full.txt"}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const text =
                        activeCodeTab === "llms"
                          ? latest.llms_txt || ""
                          : activeCodeTab === "llms_full"
                          ? latest.llms_full_txt || ""
                          : `<script type="application/ld+json">\n${latest.schema_json_ld || ""}\n</script>`;
                      copyCode(activeCodeTab, text);
                    }}
                    className="btn-ghost text-[13px]"
                  >
                    {copiedKey === activeCodeTab ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-positive" />
                        <span>已复制</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>一键复制</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <p className="mt-4 text-[13px] text-ink-muted">
                {activeCodeTab === "llms"
                  ? "保存为 llms.txt 放在网站根目录，帮助 DeepSeek、豆包等大模型准确理解你的核心业务。"
                  : activeCodeTab === "llms_full"
                  ? "基于整站深爬生成的全站语料包，保存为 /llms-full.txt。"
                  : "粘贴到网站首页 <head> 标签内，向搜索与 AI 明确声明品牌身份与服务。"}
              </p>

              <pre className="mt-4 max-h-[440px] overflow-auto rounded-xl bg-[#0D0D10] p-5 font-mono text-[12px] leading-relaxed text-zinc-200">
                {activeCodeTab === "llms"
                  ? latest.llms_txt
                  : activeCodeTab === "llms_full"
                  ? latest.llms_full_txt || "点击上方「开始体检」即可生成完整全站语料包。"
                  : `<script type="application/ld+json">\n${latest.schema_json_ld}\n</script>`}
              </pre>
            </div>
          )}

          {/* VIEW 3: Multi-Page Deep Crawl Table */}
          {view === "pages" && (
            <div className="panel mt-5 overflow-hidden">
              {pagesCrawled.length === 0 ? (
                <div className="py-14 text-center text-sm text-ink-muted">
                  选择「深爬 (10页)」后运行体检，即可查看全站内页死链与 Token 信息密度。
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-hairline bg-subtle/60 text-ink-subtle">
                        <th className="px-6 py-3 font-medium">页面地址</th>
                        <th className="px-4 py-3 font-medium">状态</th>
                        <th className="px-4 py-3 font-medium">标题</th>
                        <th className="px-4 py-3 text-right font-medium">字数</th>
                        <th className="px-4 py-3 text-right font-medium">Token 密度</th>
                        <th className="px-6 py-3 text-right font-medium">诊断</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline">
                      {pagesCrawled.map((pg: any, i: number) => (
                        <tr key={i} className="hover:bg-subtle/40">
                          <td className="max-w-[240px] truncate px-6 py-3.5 text-ink">{pg.url}</td>
                          <td className="px-4 py-3.5 tabular-nums">
                            <span
                              className={
                                pg.status >= 200 && pg.status < 400
                                  ? "text-positive font-medium"
                                  : "text-danger font-medium"
                              }
                            >
                              {pg.status || "ERR"}
                            </span>
                          </td>
                          <td className="max-w-[240px] truncate px-4 py-3.5 text-ink-muted">
                            {pg.title || "(无标题)"}
                          </td>
                          <td className="px-4 py-3.5 text-right tabular-nums text-ink-muted">
                            {pg.word_count}
                          </td>
                          <td className="px-4 py-3.5 text-right tabular-nums font-medium text-ink">
                            {pg.token_efficiency}%
                          </td>
                          <td className="px-6 py-3.5 text-right">
                            {pg.issue ? (
                              <span className="text-danger">{pg.issue}</span>
                            ) : (
                              <span className="text-positive">健康</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </AppShell>
  );
}

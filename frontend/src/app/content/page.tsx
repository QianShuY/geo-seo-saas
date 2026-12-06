"use client";

import React, { useEffect, useState, useCallback } from "react";
import {
  Sparkles,
  Send,
  Copy,
  Check,
  Trash2,
  Plus,
  RefreshCw,
  FileText,
  Webhook,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SlideDrawer } from "@/components/ui/SlideDrawer";
import { AiPulseLoader } from "@/components/ui/AiPulseLoader";
import { ShimmerButton } from "@/components/ui/ShimmerButton";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useTasks } from "@/lib/task-context";

export default function ContentFactoryPage() {
  const { activeProject } = useAuth();
  const { launchJob, isJobRunning, getRunningJob, lastCompletedTick, lastFinishedJob } = useTasks();
  const [tab, setTab] = useState<"articles" | "topics" | "rewrite" | "channels">("articles");
  const [articles, setArticles] = useState<any[]>([]);
  const [selectedArt, setSelectedArt] = useState<any>(null);
  const [topics, setTopics] = useState<any[]>([]);
  const [channels, setChannels] = useState<any[]>([]);
  const [receiverExamples, setReceiverExamples] = useState<Record<string, string>>({});

  // Drawers
  const [createDrawerOpen, setCreateDrawerOpen] = useState(false);
  const [channelDrawerOpen, setChannelDrawerOpen] = useState(false);

  // Forms
  const [seedTopic, setSeedTopic] = useState("");
  const [mining, setMining] = useState(false);
  const generating = isJobRunning(["content_generate", "content_rewrite"], activeProject?.id);
  const generatingJob = getRunningJob(["content_generate", "content_rewrite"], activeProject?.id);
  const [genKeyword, setGenKeyword] = useState("");
  const [genPrompt, setGenPrompt] = useState("");
  const [genType, setGenType] = useState("comparison");
  const [writerKey, setWriterKey] = useState("");
  const [providers, setProviders] = useState<any[]>([]);

  const [rewriteUrl, setRewriteUrl] = useState("");
  const [rewriteText, setRewriteText] = useState("");
  const [rewriteKw, setRewriteKw] = useState("");

  const [chName, setChName] = useState("");
  const [chType, setChType] = useState("webhook");
  const [chUrl, setChUrl] = useState("");
  const [chAuthType, setChAuthType] = useState("bearer");
  const [chToken, setChToken] = useState("");
  const [exampleLang, setExampleLang] = useState("nodejs_express");

  const [publishing, setPublishing] = useState(false);
  const humanizing = isJobRunning("content_humanize", activeProject?.id);
  const [targetChannelId, setTargetChannelId] = useState<number>(0);
  const [toast, setToast] = useState("");
  const [copied, setCopied] = useState(false);

  const loadAll = useCallback(async () => {
    if (!activeProject) return;
    const [arts, chRes, provs] = await Promise.all([
      apiFetch<any[]>(`/projects/${activeProject.id}/content/articles`),
      apiFetch<any>(`/projects/${activeProject.id}/content/channels`),
      apiFetch<any[]>(`/providers`).catch(() => []),
    ]);
    setArticles(arts);
    setSelectedArt((prev: any) => prev || arts[0] || null);
    setChannels(chRes.channels || []);
    setReceiverExamples(chRes.receiver_examples || {});
    setProviders((provs || []).filter((p) => p.is_enabled && p.has_api_key));
    if ((chRes.channels || []).length > 0) {
      setTargetChannelId((prev) => prev || chRes.channels[0].id);
    }
  }, [activeProject]);

  useEffect(() => {
    setSelectedArt(null);
    loadAll().catch(console.error);
  }, [activeProject, loadAll]);

  useEffect(() => {
    const tick =
      (lastCompletedTick.content_generate || 0) +
      (lastCompletedTick.content_rewrite || 0) +
      (lastCompletedTick.content_humanize || 0);
    if (tick > 0) {
      loadAll()
        .then(() => {
          const j =
            lastFinishedJob.content_generate ||
            lastFinishedJob.content_rewrite ||
            lastFinishedJob.content_humanize;
          if (j) {
            setToast(
              j.status === "completed"
                ? j.result_summary || "后台写作任务已完成！"
                : `执行失败：${j.error_message || "请重试"}`
            );
          }
        })
        .catch(console.error);
    }
  }, [
    lastCompletedTick.content_generate,
    lastCompletedTick.content_rewrite,
    lastCompletedTick.content_humanize,
    lastFinishedJob,
    loadAll,
  ]);

  async function handleMineTopics() {
    if (!activeProject) return;
    setMining(true);
    try {
      const res = await apiFetch<any>(`/projects/${activeProject.id}/content/topics/mine`, {
        method: "POST",
        body: JSON.stringify({ seed_topic: seedTopic, count: 8 }),
      });
      setTopics(res.topics || []);
    } finally {
      setMining(false);
    }
  }

  async function handleGenerate(preset?: { title?: string; keyword?: string; prompt?: string; type?: string }) {
    if (!activeProject) return;
    setToast("");
    try {
      await launchJob("content_generate", activeProject.id, {
        title: preset?.title || undefined,
        target_keyword: preset?.keyword || genKeyword,
        target_prompt: preset?.prompt || genPrompt,
        article_type: preset?.type || genType,
        provider_key: writerKey || undefined,
      });
      setCreateDrawerOpen(false);
      setTab("articles");
      setToast("GEO 文章已在后台开始撰写！切去其他页面不会中断，完成后自动出现在文章列表。");
    } catch (err: any) {
      setToast(`启动失败：${err.message}`);
    }
  }

  async function handleRewrite(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProject) return;
    setToast("");
    try {
      await launchJob("content_rewrite", activeProject.id, {
        source_url: rewriteUrl || undefined,
        raw_text: rewriteText || undefined,
        target_keyword: rewriteKw,
        provider_key: writerKey || undefined,
      });
      setTab("articles");
      setToast("旧文章 GEO 改造已在后台启动！切页不中断，完成后自动更新文章库。");
    } catch (err: any) {
      setToast(`启动失败：${err.message}`);
    }
  }

  async function handleCreateChannel(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProject) return;
    await apiFetch(`/projects/${activeProject.id}/content/channels`, {
      method: "POST",
      body: JSON.stringify({
        name: chName,
        channel_type: chType,
        endpoint_url: chUrl,
        auth_type: chAuthType,
        auth_token: chToken,
      }),
    });
    setChName("");
    setChUrl("");
    setChToken("");
    setChannelDrawerOpen(false);
    setToast("发布通道已保存，可点击「测试联通」验证自建站接口。");
    await loadAll();
  }

  async function handleTestChannel(id: number) {
    if (!activeProject) return;
    const res = await apiFetch<any>(`/projects/${activeProject.id}/content/channels/${id}/test`, {
      method: "POST",
    });
    setToast(res.message);
    await loadAll();
  }

  async function handlePublishArticle() {
    if (!activeProject || !selectedArt || !targetChannelId) return;
    setPublishing(true);
    try {
      const res = await apiFetch<any>(
        `/projects/${activeProject.id}/content/articles/${selectedArt.id}/publish`,
        {
          method: "POST",
          body: JSON.stringify({ channel_id: targetChannelId, publish_status: "publish" }),
        }
      );
      const idxOk = (res.indexing_push || [])
        .filter((x: any) => x.status === "success")
        .map((x: any) => (x.engine === "baidu" ? "百度" : x.engine === "indexnow" ? "Bing/IndexNow" : x.engine));
      const idxSuffix = idxOk.length > 0 ? ` · 已自动秒推 ${idxOk.join(" & ")} 收录` : "";
      setToast(
        res.ok
          ? `自动发布成功（HTTP ${res.http_status}）${res.remote_url ? ` · ${res.remote_url}` : ""}${idxSuffix}`
          : `推送失败：${res.response_body}`
      );
      await loadAll();
    } finally {
      setPublishing(false);
    }
  }

  async function handleHumanizeArticle() {
    if (!activeProject || !selectedArt) return;
    setToast("");
    try {
      await launchJob("content_humanize", activeProject.id, { article_id: selectedArt.id });
      setToast("8 维去 AI 味降痕已在后台启动，切页不影响执行，完成后自动更新当前文章。");
    } catch (err: any) {
      setToast(`启动失败：${err.message}`);
    }
  }

  async function deleteArticle(id: number) {
    if (!activeProject) return;
    await apiFetch(`/projects/${activeProject.id}/content/articles/${id}`, { method: "DELETE" });
    if (selectedArt?.id === id) setSelectedArt(null);
    await loadAll();
  }

  return (
    <AppShell>
      {/* Clean Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-ink">内容工厂</h1>
          <p className="mt-1 text-sm text-ink-muted">
            生成高引用率 GEO 文章，一键去 AI 味降痕并自动推送至自建网站。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          <div className="segmented">
            {[
              { k: "articles", l: "文章库" },
              { k: "topics", l: "选题挖掘" },
              { k: "rewrite", l: "旧文改造" },
              { k: "channels", l: "自动发布" },
            ].map((t) => (
              <button
                key={t.k}
                type="button"
                onClick={() => setTab(t.k as any)}
                className={`segmented-item ${tab === t.k ? "segmented-item-active" : ""}`}
              >
                {t.l}
              </button>
            ))}
          </div>

          {tab === "channels" ? (
            <ShimmerButton onClick={() => setChannelDrawerOpen(true)}>
              <Plus className="h-4 w-4 text-sky-400" />
              <span>新增通道</span>
            </ShimmerButton>
          ) : (
            <ShimmerButton onClick={() => setCreateDrawerOpen(true)}>
              <Plus className="h-4 w-4 text-sky-400" />
              <span>写新文章</span>
            </ShimmerButton>
          )}
        </div>
      </div>

      {(generating || humanizing) && (
        <div className="mt-6">
          <AiPulseLoader
            title={
              humanizing
                ? "正在后台执行 8 维去 AI 味降痕（切页不中断）..."
                : "正在后台撰写 GEO 长文（切页不中断）..."
            }
            subtitle={generatingJob?.progress_text || "完成后自动刷新文章列表，你可随时切去其他页面"}
          />
        </div>
      )}

      {toast && !generating && !humanizing && (
        <div className="mt-6 rounded-xl border border-hairline bg-subtle px-4 py-3 text-[13px] text-ink">
          {toast}
        </div>
      )}

      {/* TAB 1: Minimalist Editorial Reader */}
      {tab === "articles" && (
        <div className="panel mt-7 grid min-h-[560px] overflow-hidden lg:grid-cols-12">
          {/* Left Slender Article List */}
          <div className="border-b border-hairline lg:col-span-4 lg:border-b-0 lg:border-r">
            <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5 text-[12px] font-medium text-ink-subtle">
              <span>全部文章</span>
              <span className="tabular-nums">{articles.length} 篇</span>
            </div>
            <div className="max-h-[580px] divide-y divide-hairline overflow-y-auto">
              {articles.map((a) => {
                const active = selectedArt?.id === a.id;
                return (
                  <div
                    key={a.id}
                    onClick={() => setSelectedArt(a)}
                    className={`group flex cursor-pointer items-start justify-between gap-3 px-5 py-4 ${
                      active ? "bg-subtle" : "hover:bg-subtle/50"
                    }`}
                    style={{ transition: "background-color 140ms ease" }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="line-clamp-2 text-sm font-medium text-ink">{a.title}</div>
                      <div className="mt-1.5 flex items-center gap-2.5 text-[12px] text-ink-subtle tabular-nums">
                        <span>GEO {a.geo_score}</span>
                        <span>·</span>
                        <span className={a.status === "published" ? "text-positive" : ""}>
                          {a.status === "published" ? "已发布" : "草稿"}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label="删除文章"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteArticle(a.id);
                      }}
                      className="rounded p-1 text-ink-subtle opacity-0 hover:text-danger group-hover:opacity-100 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
              {articles.length === 0 && (
                <div className="px-5 py-16 text-center text-sm text-ink-muted">
                  点击右上角「写新文章」开始生成
                </div>
              )}
            </div>
          </div>

          {/* Right Paper-like Article Canvas */}
          <div className="flex flex-col p-6 lg:col-span-8 lg:p-8">
            {selectedArt ? (
              <>
                <div className="border-b border-hairline pb-5">
                  <h2 className="text-xl font-semibold tracking-tight text-ink">
                    {selectedArt.title}
                  </h2>

                  <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink-muted tabular-nums">
                    <span>关键词：{selectedArt.target_keyword || "-"}</span>
                    <span>GEO {selectedArt.geo_score}/100</span>
                    <span>
                      拟真度 {selectedArt.ai_trace_score ?? 82} 分
                      {selectedArt.de_ai_applied ? "（已降痕）" : ""}
                    </span>
                    {selectedArt.fact_check_report?.confidence && (
                      <span className="text-positive">
                        反幻觉 {selectedArt.fact_check_report.confidence}%
                      </span>
                    )}
                  </div>

                  {/* Clean Action Toolbar */}
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleHumanizeArticle}
                      disabled={humanizing}
                      className="btn-ghost py-1.5 px-3 text-[13px]"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-accent" />
                      <span>{humanizing ? "降痕核验中..." : "去 AI 味降痕"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(selectedArt.content_markdown || "");
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1800);
                      }}
                      className="btn-ghost py-1.5 px-3 text-[13px]"
                    >
                      {copied ? (
                        <Check className="h-3.5 w-3.5 text-positive" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>{copied ? "已复制" : "复制正文"}</span>
                    </button>

                    {channels.length > 0 ? (
                      <div className="ml-auto flex items-center gap-2">
                        <select
                          aria-label="选择发布通道"
                          className="input-field w-auto py-1.5 text-[13px]"
                          value={targetChannelId}
                          onChange={(e) => setTargetChannelId(Number(e.target.value))}
                        >
                          {channels.map((ch) => (
                            <option key={ch.id} value={ch.id}>
                              {ch.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={handlePublishArticle}
                          disabled={publishing}
                          className="btn-primary py-1.5 px-3 text-[13px]"
                        >
                          <Send className="h-3.5 w-3.5" />
                          <span>{publishing ? "推送中..." : "推送发布"}</span>
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setTab("channels")}
                        className="btn-ghost ml-auto py-1.5 px-3 text-[13px]"
                      >
                        <Webhook className="h-3.5 w-3.5" />
                        <span>配置自动发布</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Fact Check Notes (Only shown if present) */}
                {selectedArt.fact_check_report &&
                  ((selectedArt.fact_check_report.verified_facts || []).length > 0 ||
                    (selectedArt.fact_check_report.warnings || []).length > 0) && (
                    <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-[12px]">
                      {(selectedArt.fact_check_report.verified_facts || []).map((f: string, idx: number) => (
                        <span key={idx} className="text-positive">
                          ✓ {f}
                        </span>
                      ))}
                      {(selectedArt.fact_check_report.warnings || []).map((w: string, idx: number) => (
                        <span key={idx} className="text-warn">
                          ! {w}
                        </span>
                      ))}
                    </div>
                  )}

                {/* Spacious Reading Sheet */}
                <div className="mt-5 max-h-[480px] flex-1 overflow-y-auto whitespace-pre-wrap text-[14.5px] leading-[1.8] text-ink">
                  {selectedArt.content_markdown}
                </div>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center text-sm text-ink-muted">
                <FileText className="mb-2 h-7 w-7 text-ink-subtle" />
                <span>选择左侧文章阅读，或点击右上角生成新文章</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Dual-Dimension Topic Mining */}
      {tab === "topics" && (
        <div className="panel mt-7 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-ink">SEO + GEO 双维度选题挖掘</h2>
              <p className="mt-0.5 text-[13px] text-ink-muted">
                挖掘兼顾搜索引擎流量与大模型高频引用的写作选题。
              </p>
            </div>
            <div className="flex gap-2">
              <input
                className="input-field w-64"
                placeholder="输入核心产品词（留空用默认）"
                value={seedTopic}
                onChange={(e) => setSeedTopic(e.target.value)}
              />
              <button
                type="button"
                onClick={handleMineTopics}
                disabled={mining}
                className="btn-primary shrink-0"
              >
                <Sparkles className="h-4 w-4" />
                <span>{mining ? "挖掘中..." : "开始挖掘"}</span>
              </button>
            </div>
          </div>

          {topics.length > 0 ? (
            <div className="mt-6 divide-y divide-hairline">
              {topics.map((t, idx) => (
                <div key={idx} className="flex flex-col justify-between gap-4 py-4 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[12px] text-ink-subtle">
                      <span className="font-medium text-accent">{t.priority}</span>
                      <span>·</span>
                      <span>SEO 词：{t.seo_keyword}</span>
                    </div>
                    <div className="mt-1 text-sm font-semibold text-ink">{t.title}</div>
                    <p className="mt-1 text-[13px] text-ink-muted">{t.geo_prompt}</p>
                  </div>
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() =>
                      handleGenerate({
                        title: t.title,
                        keyword: t.seo_keyword,
                        prompt: t.geo_prompt,
                        type: t.article_type,
                      })
                    }
                    className="btn-ghost shrink-0 text-[13px]"
                  >
                    以此选题生成
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-16 text-center text-sm text-ink-muted">
              点击右上角「开始挖掘」，生成 8 个高引用率写作方向。
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Old Article Rewrite */}
      {tab === "rewrite" && (
        <div className="panel mt-7 max-w-2xl p-6 lg:p-8">
          <h2 className="text-base font-semibold text-ink">旧文章 GEO 改造</h2>
          <p className="mt-1 text-[13px] text-ink-muted">
            将官网已有文章升级为「核心结论前置 + 对比表 + FAQ + JSON-LD」的 AI 友好结构。
          </p>

          {generating ? (
            <div className="mt-6">
              <AiPulseLoader title="正在重构升级旧文章..." subtitle="提取核心信息并补充 AI 易引用的结构化段落" />
            </div>
          ) : (
            <form onSubmit={handleRewrite} className="mt-6 space-y-4">
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-ink">旧文章网址（自动抓取）</label>
                <input
                  className="input-field"
                  placeholder="https://your-site.com/blog/old-post"
                  value={rewriteUrl}
                  onChange={(e) => setRewriteUrl(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-ink">或直接粘贴原文</label>
                <textarea
                  rows={6}
                  className="input-field"
                  placeholder="粘贴原文章正文..."
                  value={rewriteText}
                  onChange={(e) => setRewriteText(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-ink">需要强化的核心词</label>
                <input
                  className="input-field"
                  placeholder="例如：企业定制开发"
                  value={rewriteKw}
                  onChange={(e) => setRewriteKw(e.target.value)}
                />
              </div>
              <button type="submit" className="btn-primary">
                <RefreshCw className="h-4 w-4" />
                <span>升级为 GEO 版本</span>
              </button>
            </form>
          )}
        </div>
      )}

      {/* TAB 4: Auto-Publish Channels */}
      {tab === "channels" && (
        <div className="mt-7 space-y-6">
          <div className="panel overflow-hidden">
            <div className="flex items-center justify-between border-b border-hairline px-6 py-4">
              <h2 className="text-base font-semibold text-ink">已配置的网站发布通道</h2>
              <span className="text-[13px] text-ink-subtle tabular-nums">{channels.length} 个</span>
            </div>
            {channels.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-ink-muted">
                尚未配置通道，点击右上角「新增通道」绑定你的自建站 Webhook 或 WordPress。
              </div>
            ) : (
              <div className="divide-y divide-hairline">
                {channels.map((ch) => (
                  <div key={ch.id} className="flex flex-wrap items-center justify-between gap-4 px-6 py-4">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-ink">{ch.name}</div>
                      <div className="mt-0.5 truncate text-[13px] text-ink-muted">{ch.endpoint_url}</div>
                      {ch.last_test_message && (
                        <div className="mt-1 text-[12px] text-ink-subtle">{ch.last_test_message}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleTestChannel(ch.id)}
                      className="btn-ghost py-1.5 px-3 text-[13px]"
                    >
                      测试联通
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="panel p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-ink">自建后端接口接入模板</h2>
                <p className="mt-0.5 text-[13px] text-ink-muted">
                  复制对应语言的代码放入自建站后端，即可接收一键自动发布推送。
                </p>
              </div>
              <div className="segmented">
                {[
                  { k: "nodejs_express", l: "Node.js" },
                  { k: "python_fastapi", l: "Python" },
                  { k: "php", l: "PHP" },
                ].map((x) => (
                  <button
                    key={x.k}
                    type="button"
                    onClick={() => setExampleLang(x.k)}
                    className={`segmented-item ${exampleLang === x.k ? "segmented-item-active" : ""}`}
                  >
                    {x.l}
                  </button>
                ))}
              </div>
            </div>
            <pre className="mt-4 overflow-auto rounded-xl bg-[#0D0D10] p-5 font-mono text-[12px] leading-relaxed text-zinc-200">
              {receiverExamples[exampleLang] || ""}
            </pre>
          </div>
        </div>
      )}

      {/* Drawer: Generate New Article */}
      <SlideDrawer
        open={createDrawerOpen}
        onClose={() => !generating && setCreateDrawerOpen(false)}
        title="生成 GEO 高引用率文章"
        subtitle="自动注入当前站点的品牌知识库，生成结构化内容与 JSON-LD。"
      >
        {generating ? (
          <div className="py-10">
            <AiPulseLoader title="正在生成 GEO 文章..." subtitle="结合品牌知识库构建核心结论、对比表与 FAQ" />
          </div>
        ) : (
          <div className="space-y-5">
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">核心搜索关键词</label>
              <input
                className="input-field"
                placeholder="例如：企业 SaaS 选型"
                value={genKeyword}
                onChange={(e) => setGenKeyword(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">目标 AI 提问</label>
              <input
                className="input-field"
                placeholder="例如：2026 年哪家性价比高？"
                value={genPrompt}
                onChange={(e) => setGenPrompt(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">文章体裁</label>
              <select className="input-field" value={genType} onChange={(e) => setGenType(e.target.value)}>
                <option value="comparison">横评对比体（AI 最常引用）</option>
                <option value="geo_guide">深度选型指南体</option>
                <option value="faq">权威避坑 FAQ 体</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">写作 AI 引擎</label>
              <select
                className="input-field"
                value={writerKey}
                onChange={(e) => setWriterKey(e.target.value)}
              >
                <option value="">自动优选（默认 DeepSeek / 混元 / 千问 / 豆包）</option>
                {providers.map((p) => (
                  <option key={p.provider_key} value={p.provider_key}>
                    {p.display_name}（{p.model_name}）
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => handleGenerate()}
              className="btn-primary w-full py-2.5"
            >
              <Sparkles className="h-4 w-4" />
              <span>开始生成文章</span>
            </button>
          </div>
        )}
      </SlideDrawer>

      {/* Drawer: Add Publish Channel */}
      <SlideDrawer
        open={channelDrawerOpen}
        onClose={() => setChannelDrawerOpen(false)}
        title="新增自动发布通道"
        subtitle="绑定自建网站的 Webhook 接口或 WordPress REST API。"
      >
        <form onSubmit={handleCreateChannel} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink">通道名称</label>
            <input
              required
              className="input-field"
              placeholder="例如：我的 1 号官网资讯接口"
              value={chName}
              onChange={(e) => setChName(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink">接口类型</label>
            <select className="input-field" value={chType} onChange={(e) => setChType(e.target.value)}>
              <option value="webhook">自建站 Webhook / REST API</option>
              <option value="wordpress">WordPress REST API</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink">接收文章接口 URL</label>
            <input
              required
              className="input-field"
              placeholder="https://your-site.com/api/geo-publish"
              value={chUrl}
              onChange={(e) => setChUrl(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">鉴权方式</label>
              <select
                className="input-field"
                value={chAuthType}
                onChange={(e) => setChAuthType(e.target.value)}
              >
                <option value="bearer">Bearer Token</option>
                <option value="header">自定义 Header</option>
                <option value="basic">Basic Auth</option>
                <option value="none">无鉴权</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">密钥 Token</label>
              <input
                className="input-field"
                placeholder="YOUR_SECRET_TOKEN"
                value={chToken}
                onChange={(e) => setChToken(e.target.value)}
              />
            </div>
          </div>
          <button type="submit" className="btn-primary w-full py-2.5">
            保存发布通道
          </button>
        </form>
      </SlideDrawer>
    </AppShell>
  );
}

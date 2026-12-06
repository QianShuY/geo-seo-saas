"use client";

import React, { useEffect, useState, useCallback, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Plus,
  Copy,
  Check,
  Trash2,
  ChevronRight,
  Sparkles,
  ExternalLink,
  Send,
  Link2,
  PenLine,
  Puzzle,
  Download,
  Zap,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  Clock,
  Flame,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SlideDrawer } from "@/components/ui/SlideDrawer";
import { AiPulseLoader } from "@/components/ui/AiPulseLoader";
import { BorderGlow } from "@/components/ui/BorderGlow";
import { ShimmerButton } from "@/components/ui/ShimmerButton";
import { apiFetch, API_BASE } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useTasks } from "@/lib/task-context";
import {
  cleanPlatformTitle,
  copyRichToClipboard,
  dispatchSyncToExtension,
  isExtensionInstalled,
  markdownToCleanPlain,
  markdownToStyledHtml,
} from "@/lib/platform-sync";

const PLATFORM_LABELS: Record<string, string> = {
  zhihu: "知乎",
  wechat: "公众号",
  xiaohongshu: "小红书",
  baijiahao: "百家号",
  media: "科技媒体",
  reddit: "Reddit",
};

const PLATFORM_PUBLISH_URLS: Record<string, { publishUrl: string; label: string; tip: string }> = {
  zhihu: {
    publishUrl: "https://zhuanlan.zhihu.com/write",
    label: "知乎创作中心",
    tip: "优先发知乎专栏评测或回答行业选型高热问题，DeepSeek / 豆包 / 通义联网搜索权重极高。",
  },
  wechat: {
    publishUrl: "https://mp.weixin.qq.com/",
    label: "微信公众平台",
    tip: "腾讯混元与元宝的核心信源，建议保留对比表与 FAQ 结构发布。",
  },
  baijiahao: {
    publishUrl: "https://baijiahao.baidu.com/builder/rc/edit?type=news",
    label: "百家号后台",
    tip: "百度站内高权渠道，发稿收录极快，适合发客观评测与行业科普。",
  },
  xiaohongshu: {
    publishUrl: "https://creator.xiaohongshu.com/publish/publish",
    label: "小红书创作平台",
    tip: "配 2~3 张真实产品界面/对比图发布，覆盖用户口碑与性价比提问。",
  },
  media: {
    publishUrl: "https://mp.sohu.com/",
    label: "搜狐号/媒体投稿",
    tip: "第三方客观报道能显著增强大模型对品牌公信力的置信度。",
  },
  reddit: {
    publishUrl: "https://www.reddit.com/submit",
    label: "Reddit Submit",
    tip: "出海产品在垂直 Subreddit 发实测分享，极易被 Perplexity / ChatGPT 引用。",
  },
};

function CitationsMatrixContent() {
  const searchParams = useSearchParams();
  const { activeProject } = useAuth();
  const { launchJob, isJobRunning, getRunningJob, lastCompletedTick, lastFinishedJob } = useTasks();
  const [activeTab, setActiveTab] = useState<"ledger" | "attribution">("ledger");
  const [items, setItems] = useState<any[]>([]);
  const [gaps, setGaps] = useState<any[]>([]);
  const [attribution, setAttribution] = useState<any>(null);
  const [loadingAttr, setLoadingAttr] = useState(false);
  const [verifyingAll, setVerifyingAll] = useState(false);
  const [verifyingId, setVerifyingId] = useState<number | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [platform, setPlatform] = useState("zhihu");
  const [topic, setTopic] = useState("");
  const [writerKey, setWriterKey] = useState("");
  const [providers, setProviders] = useState<any[]>([]);
  const adapting = isJobRunning("citation_adapt", activeProject?.id);
  const adaptingJob = getRunningJob("citation_adapt", activeProject?.id);
  const [toast, setToast] = useState("");
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [selectedDraft, setSelectedDraft] = useState<any>(null);
  const [publishedUrlInput, setPublishedUrlInput] = useState("");
  const [savingUrl, setSavingUrl] = useState(false);
  const [urlSavedOk, setUrlSavedOk] = useState(false);
  const [extReady, setExtReady] = useState(false);
  const [extGuideOpen, setExtGuideOpen] = useState(false);
  const [syncingId, setSyncingId] = useState<number | null>(null);
  const [pathCopied, setPathCopied] = useState(false);
  const [suggestedTopics, setSuggestedTopics] = useState<{ topic: string; tag: string }[]>([]);
  const [loadingTopics, setLoadingTopics] = useState(false);

  useEffect(() => {
    const qTopic = searchParams?.get("topic");
    if (qTopic) {
      setTopic(qTopic);
      setCreateOpen(true);
    }
  }, [searchParams]);

  const loadSuggestedTopics = useCallback(
    async (targetPlatform: string, useAi = false, useHotSearch = false) => {
      if (!activeProject) return;
      setLoadingTopics(true);
      try {
        const res = await apiFetch<{ topics: { topic: string; tag: string }[] }>(
          `/projects/${activeProject.id}/citations/suggest-topics?platform=${encodeURIComponent(
            targetPlatform
          )}&use_ai=${useAi ? "true" : "false"}&use_hot_search=${useHotSearch ? "true" : "false"}`
        );
        setSuggestedTopics(res.topics || []);
      } catch {
        setSuggestedTopics([]);
      } finally {
        setLoadingTopics(false);
      }
    },
    [activeProject]
  );

  const loadAttribution = useCallback(async () => {
    if (!activeProject) return;
    setLoadingAttr(true);
    try {
      const res = await apiFetch<any>(`/projects/${activeProject.id}/citations/attribution`);
      setAttribution(res);
    } catch {
      setAttribution(null);
    } finally {
      setLoadingAttr(false);
    }
  }, [activeProject]);

  useEffect(() => {
    if (createOpen && activeProject) {
      loadSuggestedTopics(platform, false);
    }
  }, [createOpen, platform, activeProject, loadSuggestedTopics]);

  useEffect(() => {
    if (isExtensionInstalled()) setExtReady(true);
    const onMsg = (event: MessageEvent) => {
      if (event.source === window && event.data?.type === "XINGSHU_EXT_READY") {
        setExtReady(true);
      }
    };
    window.addEventListener("message", onMsg);
    window.postMessage({ type: "XINGSHU_EXT_PING" }, "*");
    return () => window.removeEventListener("message", onMsg);
  }, []);

  const loadData = useCallback(async () => {
    if (!activeProject) return;
    const [res, provs] = await Promise.all([
      apiFetch<any>(`/projects/${activeProject.id}/citations`),
      apiFetch<any[]>(`/providers`).catch(() => []),
    ]);
    setItems(res.items || []);
    setGaps(res.platform_gaps || []);
    setProviders((provs || []).filter((p) => p.is_enabled && p.has_api_key));
  }, [activeProject]);

  useEffect(() => {
    loadData().catch(console.error);
    loadAttribution().catch(console.error);
  }, [loadData, loadAttribution]);

  useEffect(() => {
    if ((lastCompletedTick.citation_adapt || 0) > 0) {
      loadData().catch(console.error);
      const j = lastFinishedJob.citation_adapt;
      if (j) {
        setToast(
          j.status === "completed"
            ? j.result_summary || "平台外发稿已生成完成！"
            : `生成失败：${j.error_message || "请重试"}`
        );
      }
    }
  }, [lastCompletedTick.citation_adapt, lastFinishedJob, loadData]);

  useEffect(() => {
    setPublishedUrlInput(selectedDraft?.url || "");
    setUrlSavedOk(false);
  }, [selectedDraft]);

  async function handleAdapt(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProject) return;
    setToast("");
    const chosenTopic = topic.trim() || suggestedTopics[0]?.topic || "";
    try {
      await launchJob("citation_adapt", activeProject.id, {
        platform,
        topic: chosenTopic,
        provider_key: writerKey || undefined,
      });
      setTopic("");
      setCreateOpen(false);
      setToast(
        chosenTopic
          ? `已开始后台撰写《${chosenTopic.slice(0, 26)}》！切页不会中断，写完自动出现在台账顶部。`
          : "系统已自动挑选高命中选题并在后台开始撰写！切页不会中断。"
      );
    } catch (err: any) {
      setToast(`启动失败：${err.message}`);
    }
  }

  async function toggleFlag(item: any, field: "status" | "is_indexed_search" | "is_cited_by_ai") {
    if (!activeProject) return;
    const payload: any = {};
    if (field === "status") {
      payload.status = item.status === "published" ? "drafting" : "published";
    } else {
      payload[field] = !item[field];
    }
    const updated = await apiFetch<any>(`/projects/${activeProject.id}/citations/${item.id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    if (selectedDraft?.id === item.id) setSelectedDraft(updated);
    await loadData();
  }

  async function savePublishedUrl(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProject || !selectedDraft) return;
    setSavingUrl(true);
    setUrlSavedOk(false);
    try {
      const updated = await apiFetch<any>(
        `/projects/${activeProject.id}/citations/${selectedDraft.id}`,
        {
          method: "PUT",
          body: JSON.stringify({
            url: publishedUrlInput.trim(),
            status: publishedUrlInput.trim() ? "published" : selectedDraft.status,
          }),
        }
      );
      setSelectedDraft(updated);
      setUrlSavedOk(true);
      await loadData();
      // Background auto-verification runs right after URL save; gently refresh after 3.5s
      if (publishedUrlInput.trim()) {
        const targetId = selectedDraft.id;
        setTimeout(async () => {
          try {
            const fresh = await apiFetch<any>(`/projects/${activeProject.id}/citations`);
            setItems(fresh.items || []);
            const found = (fresh.items || []).find((x: any) => x.id === targetId);
            if (found) setSelectedDraft((cur: any) => (cur?.id === targetId ? found : cur));
            loadAttribution();
          } catch {
            // ignore
          }
        }, 3500);
      }
    } finally {
      setSavingUrl(false);
    }
  }

  async function removeItem(id: number) {
    if (!activeProject) return;
    await apiFetch(`/projects/${activeProject.id}/citations/${id}`, { method: "DELETE" });
    if (selectedDraft?.id === id) setSelectedDraft(null);
    await loadData();
    await loadAttribution();
  }

  async function verifySingle(item: any) {
    if (!activeProject || verifyingId === item.id) return;
    setVerifyingId(item.id);
    setToast("");
    try {
      const updated = await apiFetch<any>(
        `/projects/${activeProject.id}/citations/${item.id}/verify`,
        { method: "POST" }
      );
      if (selectedDraft?.id === item.id) setSelectedDraft(updated);
      await loadData();
      await loadAttribution();
      setToast(`已完成自动核验：${updated.index_check_note || "状态已更新"}`);
    } catch (err: any) {
      setToast(`自动核验失败：${err?.message || "请重试"}`);
    } finally {
      setVerifyingId(null);
    }
  }

  async function verifyAll() {
    if (!activeProject || verifyingAll) return;
    setVerifyingAll(true);
    setToast("");
    try {
      const res = await apiFetch<{ checked_count: number }>(
        `/projects/${activeProject.id}/citations/verify-all`,
        { method: "POST" }
      );
      await loadData();
      await loadAttribution();
      setToast(
        res.checked_count > 0
          ? `已完成 ${res.checked_count} 条已填链接的 URL 存活、搜索收录与 AI 引用自动核验！`
          : "当前台账还没有回填线上文章链接，先点进任意草稿贴回发布后的 URL 再一键核验。"
      );
    } catch (err: any) {
      setToast(`批量核验失败：${err?.message || "请重试"}`);
    } finally {
      setVerifyingAll(false);
    }
  }

  function openCreateForPlatform(platformKey: string) {
    setPlatform(platformKey);
    setCreateOpen(true);
  }

  async function copyRichOnly(draft: any) {
    const isXhs = draft.platform === "xiaohongshu";
    const md = draft.content_draft || "";
    const html = markdownToStyledHtml(md, true);
    const plain = markdownToCleanPlain(md, true);
    await copyRichToClipboard(html, plain, isXhs);
    setCopiedId(draft.id);
    setTimeout(() => setCopiedId(null), 2000);
  }

  async function syncOrCopyAndOpen(draft: any) {
    const meta = PLATFORM_PUBLISH_URLS[draft.platform];
    const targetUrl = meta?.publishUrl || "https://zhuanlan.zhihu.com/write";
    const cleanTitle = cleanPlatformTitle(draft.title || "");
    const md = draft.content_draft || "";
    const isXhs = draft.platform === "xiaohongshu";
    const html = markdownToStyledHtml(md, true);
    const plain = markdownToCleanPlain(md, true);

    // Always put formatted rich text into clipboard as instant backup
    await copyRichToClipboard(html, plain, isXhs);
    setCopiedId(draft.id);
    setTimeout(() => setCopiedId(null), 2200);

    if (extReady || isExtensionInstalled()) {
      setSyncingId(draft.id);
      const res = await dispatchSyncToExtension({
        platform: draft.platform,
        title: cleanTitle,
        shortTitle: cleanTitle.slice(0, 20),
        markdown: md,
        html,
        plainText: plain,
        targetUrl,
      });
      setSyncingId(null);
      if (res.ok) {
        setToast(`已通过同步插件打开${meta?.label || "目标平台"}，并正在自动填入标题与排版正文！`);
        return;
      }
      setToast(`${res.message} 已为你复制带排版富文本，可直接 Ctrl+V 粘贴。`);
    } else {
      setToast(
        `已复制带排版富文本并打开${meta?.label || "目标平台"}，直接 Ctrl+V 即可还原表格与格式（安装顶部「一键同步插件」可自动填草稿）。`
      );
    }

    window.open(targetUrl, "_blank", "noopener,noreferrer");
  }

  const selectedPlatformMeta = selectedDraft
    ? PLATFORM_PUBLISH_URLS[selectedDraft.platform]
    : null;

  return (
    <AppShell>
      {/* Clean Header with Search Engine Indexing Push Shortcut */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-ink">外部信源与分发</h1>
          <p className="mt-1 text-sm text-ink-muted">
            一键生成知乎、公众号、百家号、小红书适配文案并直达平台后台发稿，构筑 AI 信任背书矩阵。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setExtGuideOpen(true)}
            className={`btn-ghost text-[13px] ${
              extReady ? "border-positive/35 bg-positive-soft text-positive" : ""
            }`}
          >
            <Puzzle className={`h-3.5 w-3.5 ${extReady ? "text-positive" : "text-accent"}`} />
            <span>{extReady ? "同步插件已就绪" : "一键同步插件"}</span>
          </button>
          <Link href="/seo?tab=indexing" className="btn-ghost text-[13px]">
            <Send className="h-3.5 w-3.5 text-accent" />
            <span>百度 / Bing 收录直推</span>
          </Link>
          <ShimmerButton onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4 text-sky-400" />
            <span>生成平台外发稿</span>
          </ShimmerButton>
        </div>
      </div>

      {/* Luminous BorderGlow Platform Gap Strip with Direct Launch Actions */}
      {adapting && (
        <div className="mt-6">
          <AiPulseLoader
            title="平台外发稿正在后台撰写（切换页面不会中断）..."
            subtitle={adaptingJob?.progress_text || "正在结合品牌知识库生成完整平台长文"}
          />
        </div>
      )}
      {toast && !adapting && (
        <div className="mt-6 rounded-xl border border-hairline bg-subtle px-4 py-3 text-[13px] text-ink">
          {toast}
        </div>
      )}
      {gaps.length > 0 && (
        <BorderGlow animated borderRadius={18} glowIntensity={0.8} className="mt-7">
          <div className="grid divide-y divide-hairline sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-5 lg:divide-x">
            {gaps.map((g) => {
              const publishUrl = g.publish_url || PLATFORM_PUBLISH_URLS[g.key]?.publishUrl;
              return (
                <div key={g.key} className="flex flex-col justify-between p-5">
                  <div>
                    <div className="flex items-center justify-between gap-2 text-[13px]">
                      <span className="truncate font-medium text-ink" title={g.name}>{g.name}</span>
                      <span
                        className={`shrink-0 whitespace-nowrap text-[12px] ${
                          g.gap > 0 ? "text-warn" : "text-positive"
                        }`}
                      >
                        {g.gap > 0 ? `缺 ${g.gap} 篇` : "已达标"}
                      </span>
                    </div>
                    <div className="mt-2 flex items-baseline gap-1 tabular-nums">
                      <span className="text-2xl font-semibold text-ink">{g.published_count}</span>
                      <span className="text-[12px] text-ink-subtle">/ {g.recommended_count}</span>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-[12px] leading-relaxed text-ink-subtle">
                      {g.ai_weight}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-hairline/70 pt-3 text-[12px]">
                    <button
                      type="button"
                      onClick={() => openCreateForPlatform(g.key)}
                      className="inline-flex items-center gap-1 font-medium text-accent hover:underline cursor-pointer"
                    >
                      <PenLine className="h-3 w-3" />
                      <span>AI 写稿</span>
                    </button>
                    {publishUrl && (
                      <a
                        href={publishUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-ink-muted hover:text-ink"
                      >
                        <span>发稿后台</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </BorderGlow>
      )}

      {/* Segmented Switch: Ledger vs Attribution */}
      <div className="mt-7 flex flex-wrap items-center justify-between gap-3">
        <div className="segmented">
          <button
            type="button"
            onClick={() => setActiveTab("ledger")}
            className={`segmented-item ${activeTab === "ledger" ? "segmented-item-active" : ""}`}
          >
            信源台账与分发 ({items.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab("attribution");
              loadAttribution();
            }}
            className={`segmented-item ${activeTab === "attribution" ? "segmented-item-active" : ""}`}
          >
            收录与效果归因
          </button>
        </div>
      </div>

      {/* TAB 1: Clean Citations Ledger */}
      {activeTab === "ledger" && (
      <div className="panel mt-5 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-6 py-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-semibold text-ink">发布与引用台账</h2>
            <span className="text-[13px] text-ink-subtle tabular-nums">{items.length} 条</span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-positive/25 bg-positive-soft px-2.5 py-0.5 text-[11.5px] font-medium text-positive">
              <span className="h-1.5 w-1.5 rounded-full bg-positive" />
              全自动追踪中 · 每24h查收录 &amp; 探测后同步 AI 引用
            </span>
          </div>
          <button
            type="button"
            onClick={verifyAll}
            disabled={verifyingAll}
            className="btn-ghost py-1.5 px-3 text-[12.5px] disabled:opacity-60"
          >
            {verifyingAll ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5 text-accent" />
            )}
            <span>{verifyingAll ? "自动核验收录中..." : "自动查收录与 AI 引用"}</span>
          </button>
        </div>

        {items.length === 0 ? (
          <div className="px-6 py-16 text-center text-sm text-ink-muted">
            点击上方任意平台的「AI 写稿」或右上角「生成平台外发稿」，生成后可一键复制并直达对应自媒体后台发布。
          </div>
        ) : (
          <div className="divide-y divide-hairline">
            {items.map((it) => (
              <div
                key={it.id}
                onClick={() => setSelectedDraft(it)}
                className="flex cursor-pointer flex-col justify-between gap-3 px-6 py-4 hover:bg-subtle/40 sm:flex-row sm:items-center"
                style={{ transition: "background-color 140ms ease" }}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2.5">
                    <span className="shrink-0 text-[12px] font-medium text-accent">
                      {PLATFORM_LABELS[it.platform] || it.platform}
                    </span>
                    <span className="truncate text-sm font-medium text-ink">{it.title}</span>
                    {it.url && (
                      <a
                        href={it.url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        title={it.url}
                        className="shrink-0 text-ink-subtle hover:text-accent"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                  {!it.url && it.status === "published" && (
                    <div className="mt-1 text-[11.5px] text-ink-subtle">
                      尚未贴回线上文章链接 —— 点击本行贴入 URL 即可开启自动查收录与 AI 引用追踪
                    </div>
                  )}
                  {(it.index_check_note || (it.cited_probe_count || 0) > 0) && (
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] text-ink-subtle">
                      {it.bing_indexed === true && (
                        <span className="rounded bg-positive-soft px-1.5 py-0.5 text-positive">Bing 已收</span>
                      )}
                      {it.baidu_indexed === true && (
                        <span className="rounded bg-positive-soft px-1.5 py-0.5 text-positive">百度已收</span>
                      )}
                      {(it.cited_probe_count || 0) > 0 && (
                        <span className="rounded bg-accent-soft px-1.5 py-0.5 font-medium text-accent">
                          AI 实测引用 {it.cited_probe_count} 次
                        </span>
                      )}
                      {it.index_check_note && (
                        <span className="truncate max-w-[460px]">{it.index_check_note}</span>
                      )}
                    </div>
                  )}
                </div>

                <div
                  className="flex flex-wrap items-center gap-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  {it.url && (
                    <button
                      type="button"
                      onClick={() => verifySingle(it)}
                      disabled={verifyingId === it.id}
                      title="自动查 URL 存活、百度/Bing 收录与 AI 引用"
                      className="inline-flex items-center gap-1 rounded-md border border-hairline px-2 py-1 text-[12px] text-ink-muted hover:border-accent/40 hover:text-accent cursor-pointer"
                    >
                      {verifyingId === it.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-3 w-3" />
                      )}
                      <span>核验</span>
                    </button>
                  )}
                  {it.content_draft && PLATFORM_PUBLISH_URLS[it.platform] && (
                    <button
                      type="button"
                      onClick={() => syncOrCopyAndOpen(it)}
                      disabled={syncingId === it.id}
                      className="inline-flex items-center gap-1 rounded-md border border-accent/35 bg-accent-soft px-2.5 py-1 text-[12px] font-medium text-accent hover:brightness-110 cursor-pointer"
                    >
                      <Zap className="h-3 w-3" />
                      <span>
                        {syncingId === it.id
                          ? "同步中..."
                          : extReady
                          ? "一键同步草稿"
                          : "排版复制并打开"}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => toggleFlag(it, "status")}
                    className={`rounded-md border px-2.5 py-1 text-[12px] font-medium cursor-pointer ${
                      it.status === "published"
                        ? "border-positive/30 bg-positive-soft text-positive"
                        : "border-hairline text-ink-muted hover:text-ink"
                    }`}
                  >
                    {it.status === "published" ? "已外发" : "标记外发"}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleFlag(it, "is_indexed_search")}
                    className={`rounded-md border px-2.5 py-1 text-[12px] font-medium cursor-pointer ${
                      it.is_indexed_search
                        ? "border-accent/30 bg-accent-soft text-accent"
                        : "border-hairline text-ink-muted hover:text-ink"
                    }`}
                  >
                    {it.is_indexed_search ? "已收录" : "搜索收录"}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleFlag(it, "is_cited_by_ai")}
                    className={`rounded-md border px-2.5 py-1 text-[12px] font-medium cursor-pointer ${
                      it.is_cited_by_ai
                        ? "border-ink bg-primary text-primary-fg"
                        : "border-hairline text-ink-muted hover:text-ink"
                    }`}
                  >
                    {it.is_cited_by_ai ? "AI 已引用" : "AI 引用"}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeItem(it.id)}
                    aria-label="删除条目"
                    className="rounded-md p-1.5 text-ink-subtle hover:bg-danger-soft hover:text-danger cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                  <ChevronRight className="h-4 w-4 text-ink-subtle" />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      )}

      {/* TAB 2: Before / After Attribution & Timeline */}
      {activeTab === "attribution" && (
        <div className="mt-5 space-y-6">
          {loadingAttr && !attribution ? (
            <div className="panel p-12 text-center text-sm text-ink-muted">正在计算发布前后效果归因...</div>
          ) : attribution ? (
            <>
              {/* 4-KPI Attribution Strip */}
              <div className="panel grid divide-y divide-hairline sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
                <div className="p-5">
                  <div className="text-[12.5px] text-ink-muted">站外信源铺量（破零进度）</div>
                  <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
                    <span className="text-2xl font-semibold text-ink">
                      {attribution.summary?.published_external_count ?? 0}
                    </span>
                    <span className="text-[12.5px] text-ink-subtle">
                      / {attribution.summary?.density_target || 12} 篇建议门槛
                    </span>
                  </div>
                  <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-subtle">
                    <div
                      className="h-full rounded-full bg-accent"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            ((attribution.summary?.published_external_count || 0) /
                              (attribution.summary?.density_target || 12)) *
                              100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="p-5">
                  <div className="text-[12.5px] text-ink-muted">官网已发布专栏</div>
                  <div className="mt-2 text-2xl font-semibold text-ink tabular-nums">
                    {attribution.summary?.published_site_articles ?? 0} 篇
                  </div>
                  <div className="mt-1 text-[12px] text-ink-subtle">第一方结构化权威信源</div>
                </div>

                <div className="p-5">
                  <div className="text-[12.5px] text-ink-muted">外发收录 / AI 实测引用</div>
                  <div className="mt-2 text-2xl font-semibold text-ink tabular-nums">
                    {attribution.summary?.indexed_external_count ?? 0} /{" "}
                    <span className="text-accent">{attribution.summary?.ai_cited_external_count ?? 0}</span>
                  </div>
                  <div className="mt-1 text-[12px] text-ink-subtle">收录篇数 · AI 雷达引用篇数</div>
                </div>

                <div className="p-5">
                  <div className="text-[12.5px] text-ink-muted">自然推荐率变化（Before → After）</div>
                  <div className="mt-2 flex items-baseline gap-2 tabular-nums">
                    <span className="text-2xl font-semibold text-ink">
                      {attribution.summary?.baseline_organic_rate ?? "--"}% →{" "}
                      {attribution.summary?.latest_organic_rate ?? "--"}%
                    </span>
                    {attribution.summary?.organic_delta !== null &&
                      attribution.summary?.organic_delta !== undefined && (
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[11.5px] font-medium ${
                            attribution.summary.organic_delta > 0
                              ? "bg-positive-soft text-positive"
                              : attribution.summary.organic_delta < 0
                              ? "bg-danger-soft text-danger"
                              : "bg-subtle text-ink-subtle"
                          }`}
                        >
                          {attribution.summary.organic_delta > 0 ? "+" : ""}
                          {attribution.summary.organic_delta}%
                        </span>
                      )}
                  </div>
                  <div className="mt-1 text-[12px] text-ink-subtle tabular-nums">
                    累计真实雷达实测 {attribution.summary?.total_real_runs ?? 0} 轮
                  </div>
                </div>
              </div>

              {/* Per-Prompt Before / After Lift Table */}
              <div className="panel overflow-hidden">
                <div className="flex items-center justify-between border-b border-hairline px-6 py-4">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="h-4 w-4 text-accent" />
                    <h3 className="text-base font-semibold text-ink">各提问词 Before / After 归因对比</h3>
                  </div>
                  <span className="text-[12px] text-ink-subtle">对比每条词首轮基线 vs 最新一轮实测</span>
                </div>
                {(attribution.prompt_lift || []).length === 0 ? (
                  <div className="px-6 py-12 text-center text-sm text-ink-muted">
                    暂无实测数据，先去「AI 雷达」跑一轮探测即可建立基线。
                  </div>
                ) : (
                  <div className="divide-y divide-hairline">
                    {attribution.prompt_lift.map((row: any, idx: number) => (
                      <div
                        key={idx}
                        className="flex flex-col justify-between gap-3 px-6 py-3.5 sm:flex-row sm:items-center"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="shrink-0 rounded border border-hairline bg-subtle px-1.5 py-0.5 text-[11px] text-ink-subtle">
                              {row.is_branded ? "品牌体检" : "自然选型"}
                            </span>
                            <span className="truncate text-sm font-medium text-ink">{row.question}</span>
                          </div>
                          <div className="mt-1 text-[12px] text-ink-subtle tabular-nums">
                            已测 {row.runs_tested} 轮
                            {row.published_between > 0 && (
                              <span className="ml-2 text-accent">
                                · 期间上线内容 {row.published_between} 篇
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-3 text-[12.5px] tabular-nums">
                          {row.runs_tested === 0 ? (
                            <span className="rounded-md bg-subtle px-2 py-0.5 text-ink-subtle">待首测</span>
                          ) : (
                            <>
                              <span className="text-ink-muted">
                                首轮 {row.before_rate}% → 最新{" "}
                                <strong className="font-semibold text-ink">{row.after_rate}%</strong>
                              </span>
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
                                  row.trend === "improved"
                                    ? "bg-positive-soft text-positive"
                                    : row.trend === "regressed"
                                    ? "bg-danger-soft text-danger"
                                    : "bg-subtle text-ink-subtle"
                                }`}
                              >
                                {row.trend === "improved"
                                  ? `↑ +${row.delta}%`
                                  : row.trend === "regressed"
                                  ? `↓ ${row.delta}%`
                                  : row.trend === "single_run"
                                  ? "已建基线"
                                  : "持平跟踪"}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Unified Growth Timeline */}
              <div className="panel overflow-hidden">
                <div className="flex items-center gap-2 border-b border-hairline px-6 py-4">
                  <Clock className="h-4 w-4 text-accent" />
                  <h3 className="text-base font-semibold text-ink">发文铺量 × AI 雷达变化时间轴</h3>
                </div>
                {(attribution.timeline || []).length === 0 ? (
                  <div className="px-6 py-12 text-center text-sm text-ink-muted">暂无历史动态</div>
                ) : (
                  <div className="divide-y divide-hairline">
                    {attribution.timeline.map((ev: any, idx: number) => (
                      <div key={idx} className="flex items-start justify-between gap-4 px-6 py-3.5">
                        <div className="flex min-w-0 items-start gap-3">
                          <span
                            className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                              ev.type === "geo_run"
                                ? "bg-accent"
                                : ev.type === "external_citation"
                                ? "bg-positive"
                                : "bg-warn"
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-ink">{ev.title}</div>
                            <div className="mt-0.5 text-[12px] text-ink-subtle">{ev.detail}</div>
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono text-[11.5px] text-ink-subtle tabular-nums">
                          {ev.date ? new Date(ev.date).toLocaleDateString("zh-CN") : ""}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="panel p-12 text-center text-sm text-ink-muted">暂未获取到归因数据</div>
          )}
        </div>
      )}

      {/* Drawer 1: Generate Platform Draft */}
      <SlideDrawer
        open={createOpen}
        onClose={() => !adapting && setCreateOpen(false)}
        title="生成平台外发稿"
        subtitle="自动适配目标平台的语境与结构，生成后可一键复制并跳转发稿后台。"
      >
        {adapting ? (
          <div className="py-10">
            <AiPulseLoader title="正在生成对应平台适配文案..." subtitle="结合品牌资料调整开头钩子、论据与结构" />
          </div>
        ) : (
          <form onSubmit={handleAdapt} className="space-y-5">
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">目标平台</label>
              <select className="input-field" value={platform} onChange={(e) => setPlatform(e.target.value)}>
                <option value="zhihu">知乎深度评测体</option>
                <option value="wechat">微信公众号长文</option>
                <option value="baijiahao">百家号客观资讯</option>
                <option value="xiaohongshu">小红书种草避坑体</option>
                <option value="media">行业科技媒体稿</option>
                <option value="reddit">Reddit（海外预留）</option>
              </select>
              {PLATFORM_PUBLISH_URLS[platform] && (
                <p className="mt-1.5 text-[12px] text-ink-subtle">
                  {PLATFORM_PUBLISH_URLS[platform].tip}
                </p>
              )}
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="text-[13px] font-medium text-ink">
                  内容主题 <span className="font-normal text-ink-subtle">（可留空自动选）</span>
                </label>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={loadingTopics}
                    onClick={() => loadSuggestedTopics(platform, false, true)}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-warn hover:underline disabled:opacity-50 cursor-pointer"
                  >
                    <Flame className="h-3 w-3" />
                    <span>抓搜索热词</span>
                  </button>
                  <button
                    type="button"
                    disabled={loadingTopics}
                    onClick={() => loadSuggestedTopics(platform, true, false)}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingTopics ? "animate-spin" : ""}`} />
                    <span>{loadingTopics ? "构思中..." : "AI 换一批"}</span>
                  </button>
                </div>
              </div>
              <input
                className="input-field"
                placeholder="不用自己想：直接点下方推荐选题，或留空点按钮自动写第 1 条"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
              />

              {suggestedTopics.length > 0 && (
                <div className="mt-2.5 space-y-1.5">
                  <div className="text-[11.5px] text-ink-subtle">
                    根据你的产品卖点与 GEO 监测词推荐（点一下直接填入）：
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {suggestedTopics.map((item, idx) => {
                      const active = topic.trim() === item.topic;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setTopic(item.topic)}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-[12.5px] transition cursor-pointer ${
                            active
                              ? "border-accent bg-accent-soft text-ink font-medium"
                              : "border-hairline bg-subtle/40 text-ink-muted hover:border-hairline-strong hover:text-ink"
                          }`}
                        >
                          <span className="line-clamp-1 flex-1">{item.topic}</span>
                          <span className="shrink-0 whitespace-nowrap rounded-md border border-hairline bg-canvas px-1.5 py-0.5 text-[11px] text-ink-subtle">
                            {item.tag}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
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
              <p className="mt-1.5 text-[12px] text-ink-subtle">
                已开启长文 8192 Token 上限与断句自动续写，自动注入当前站点的全部品牌知识库与口径规则。
              </p>
            </div>

            <button type="submit" className="btn-primary w-full py-2.5">
              <Sparkles className="h-4 w-4" />
              <span>开始生成文案</span>
            </button>
          </form>
        )}
      </SlideDrawer>

      {/* Drawer 2: Draft Reader, One-Click Copy+Launch & Published URL Tracking */}
      <SlideDrawer
        open={Boolean(selectedDraft)}
        onClose={() => setSelectedDraft(null)}
        title={selectedDraft?.title || "文案预览"}
        subtitle={
          selectedDraft
            ? `平台：${PLATFORM_LABELS[selectedDraft.platform] || selectedDraft.platform}${
                selectedDraft.notes ? ` · ${selectedDraft.notes}` : ""
              }`
            : undefined
        }
        widthClass="max-w-xl"
      >
        {selectedDraft && (
          <div className="space-y-5">
            {selectedPlatformMeta && (
              <div className="rounded-xl border border-hairline bg-subtle/40 px-4 py-3 text-[12.5px] leading-relaxed text-ink-muted">
                {selectedPlatformMeta.tip}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => copyRichOnly(selectedDraft)}
                className="btn-ghost py-1.5 px-3 text-[13px]"
              >
                {copiedId === selectedDraft.id ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-positive" />
                    <span>已复制排版正文</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>复制排版正文</span>
                  </>
                )}
              </button>

              {selectedPlatformMeta && (
                <button
                  type="button"
                  onClick={() => syncOrCopyAndOpen(selectedDraft)}
                  disabled={syncingId === selectedDraft.id}
                  className="btn-primary py-1.5 px-3.5 text-[13px]"
                >
                  <Zap className="h-3.5 w-3.5" />
                  <span>
                    {extReady
                      ? `一键同步到${selectedPlatformMeta.label}草稿箱`
                      : `富文本复制并打开${selectedPlatformMeta.label}`}
                  </span>
                </button>
              )}
            </div>

            {/* Publish URL backfill form */}
            <form
              onSubmit={savePublishedUrl}
              className="rounded-xl border border-hairline bg-subtle/30 p-3.5"
            >
              <label className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-ink-muted">
                <Link2 className="h-3.5 w-3.5 text-accent" />
                <span>发稿后把线上文章链接贴回这里，系统自动标记「已外发」并纳入追踪</span>
              </label>
              <div className="flex items-center gap-2">
                <input
                  className="input-field flex-1 py-1.5 text-[13px]"
                  placeholder="https://zhuanlan.zhihu.com/p/..."
                  value={publishedUrlInput}
                  onChange={(e) => setPublishedUrlInput(e.target.value)}
                />
                <button
                  type="submit"
                  disabled={savingUrl}
                  className="btn-ghost shrink-0 py-1.5 px-3 text-[12.5px]"
                >
                  {savingUrl ? "保存中..." : "保存链接"}
                </button>
              </div>
              {urlSavedOk && (
                <p className="mt-1.5 text-[12px] text-positive">
                  已保存发布链接并标记「已外发」，后台正在自动核验百度/Bing 收录与 AI 引用（约 3 秒自动刷新）...
                </p>
              )}
            </form>

            {/* Automated Index & AI Citation Verification Box */}
            {selectedDraft.url && (
              <div className="rounded-xl border border-hairline bg-subtle/40 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
                    <ShieldCheck className="h-3.5 w-3.5 text-accent" />
                    <span>自动收录与 AI 引用核验</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => verifySingle(selectedDraft)}
                    disabled={verifyingId === selectedDraft.id}
                    className="btn-ghost py-1 px-2.5 text-[12px]"
                  >
                    {verifyingId === selectedDraft.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3 w-3" />
                    )}
                    <span>{verifyingId === selectedDraft.id ? "核验中..." : "立即自动核验"}</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-4">
                  <div className="rounded-lg border border-hairline bg-canvas px-2.5 py-2">
                    <div className="text-ink-subtle">链接存活</div>
                    <div className="mt-0.5 font-medium text-ink">
                      {selectedDraft.url_reachable === true ? (
                        <span className="inline-flex items-center gap-1 text-positive">
                          <CheckCircle2 className="h-3 w-3" /> 可访问
                        </span>
                      ) : selectedDraft.url_reachable === false ? (
                        <span className="inline-flex items-center gap-1 text-danger">
                          <AlertCircle className="h-3 w-3" /> 异常
                        </span>
                      ) : (
                        "待核验"
                      )}
                    </div>
                  </div>
                  <div className="rounded-lg border border-hairline bg-canvas px-2.5 py-2">
                    <div className="text-ink-subtle">Bing 收录</div>
                    <div className="mt-0.5 font-medium text-ink">
                      {selectedDraft.bing_indexed === true
                        ? "已确认收录"
                        : selectedDraft.bing_indexed === false
                        ? "暂未收录"
                        : "待/需人工"}
                    </div>
                  </div>
                  <div className="rounded-lg border border-hairline bg-canvas px-2.5 py-2">
                    <div className="text-ink-subtle">百度收录</div>
                    <div className="mt-0.5 font-medium text-ink">
                      {selectedDraft.baidu_indexed === true
                        ? "已确认收录"
                        : selectedDraft.baidu_indexed === false
                        ? "暂未收录"
                        : "待/需人工"}
                    </div>
                  </div>
                  <div className="rounded-lg border border-hairline bg-canvas px-2.5 py-2">
                    <div className="text-ink-subtle">AI 雷达引用</div>
                    <div className="mt-0.5 font-medium text-accent tabular-nums">
                      {selectedDraft.cited_probe_count || 0} 次
                    </div>
                  </div>
                </div>

                {selectedDraft.index_check_note && (
                  <p className="text-[12px] leading-relaxed text-ink-muted">
                    {selectedDraft.index_check_note}
                  </p>
                )}

                {selectedDraft.verify_links?.baidu && (
                  <div className="flex flex-wrap items-center gap-3 text-[12px]">
                    <a
                      href={selectedDraft.verify_links.baidu}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-accent hover:underline"
                    >
                      <span>百度直查收录</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <a
                      href={selectedDraft.verify_links.bing}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-accent hover:underline"
                    >
                      <span>Bing 直查收录</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                )}
              </div>
            )}

            <div className="whitespace-pre-wrap rounded-xl border border-hairline bg-subtle/50 p-5 text-[14px] leading-[1.8] text-ink">
              {selectedDraft.content_draft || "暂无文案内容。"}
            </div>
          </div>
        )}
      </SlideDrawer>

      {/* Drawer 3: Chrome Local One-Click Sync Extension Installer */}
      <SlideDrawer
        open={extGuideOpen}
        onClose={() => setExtGuideOpen(false)}
        title="星枢 GEO Chrome 一键同步插件"
        subtitle="利用你已登录的浏览器标签页自动填好标题与带排版正文，人工点发布，零封号风险。"
        widthClass="max-w-lg"
      >
        <div className="space-y-5">
          <div
            className={`rounded-xl border p-4 text-[13px] ${
              extReady
                ? "border-positive/35 bg-positive-soft text-positive"
                : "border-hairline bg-subtle/50 text-ink"
            }`}
          >
            {extReady ? (
              <div className="flex items-center gap-2 font-medium">
                <Check className="h-4 w-4 shrink-0" />
                <span>已检测到「星枢 GEO 一键同步助手」插件！现在点任意台账的「一键同步草稿」即可自动填表。</span>
              </div>
            ) : (
              <div>
                <div className="font-medium text-ink">当前浏览器尚未加载同步插件</div>
                <p className="mt-1 text-[12.5px] text-ink-muted">
                  支持知乎专栏、微信公众号、百家号、小红书、搜狐号。插件完全在本地运行，不收集账号密码，不绕过验证码。
                </p>
              </div>
            )}
          </div>

          <div className="space-y-3 rounded-xl border border-hairline bg-subtle/30 p-4 text-[13px] leading-relaxed text-ink">
            <div className="font-semibold text-ink">30 秒免商店加载步骤（Chrome / Edge 通用）</div>
            <ol className="list-decimal space-y-2 pl-5 text-ink-muted">
              <li>
                插件文件已经帮你生成在本机目录（也可点下方按钮下载压缩包解压）：
                <div className="mt-1.5 flex items-center gap-2">
                  <code className="flex-1 truncate rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 font-mono text-[12px] text-ink">
                    d:\工作区\geo-seo-saas\chrome-extension
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText("d:\\工作区\\geo-seo-saas\\chrome-extension");
                      setPathCopied(true);
                      setTimeout(() => setPathCopied(false), 1800);
                    }}
                    className="btn-ghost shrink-0 py-1.5 px-2.5 text-[12px]"
                  >
                    {pathCopied ? "已复制" : "复制路径"}
                  </button>
                </div>
              </li>
              <li>
                在浏览器地址栏输入 <code className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[12px] text-ink">chrome://extensions</code>（Edge 为 <code className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[12px] text-ink">edge://extensions</code>），打开右上角 <strong className="text-ink">开发者模式</strong>。
              </li>
              <li>
                点击左上角 <strong className="text-ink">加载已解压的扩展程序</strong>，选择上面的 <code className="font-mono text-[12px] text-ink">chrome-extension</code> 文件夹。
              </li>
              <li>
                回到本页按 <strong className="text-ink">F5 刷新</strong>，顶部按钮变绿显示「同步插件已就绪」即可使用！
              </li>
            </ol>
          </div>

          <div className="rounded-xl border border-hairline bg-subtle/30 p-4 text-[12.5px] leading-relaxed text-ink-muted">
            <div className="mb-1 font-medium text-ink">各平台使用小贴士</div>
            <ul className="list-disc space-y-1 pl-4">
              <li><strong className="text-ink">知乎专栏 / 百家号</strong>：已登录状态下直接自动填入标题 + 带表格/加粗的排版正文。</li>
              <li><strong className="text-ink">微信公众号</strong>：打开后台后点「草稿箱 → 新的创作」，进入编辑页即自动填入。</li>
              <li><strong className="text-ink">小红书</strong>：先切「上传图文」选一张封面图，出现输入框后自动去 Markdown 符号并填入 ≤20 字标题与正文。</li>
            </ul>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <a
              href={`${API_BASE}/extension/xingshu-sync.zip`}
              download="xingshu-sync-extension.zip"
              className="btn-ghost text-[13px]"
            >
              <Download className="h-3.5 w-3.5 text-accent" />
              <span>下载插件压缩包 (.zip)</span>
            </a>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-primary text-[13px]"
            >
              <span>装好了，刷新检测</span>
            </button>
          </div>
        </div>
      </SlideDrawer>
    </AppShell>
  );
}

export default function CitationsMatrixPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-ink-muted">加载中...</div>}>
      <CitationsMatrixContent />
    </Suspense>
  );
}

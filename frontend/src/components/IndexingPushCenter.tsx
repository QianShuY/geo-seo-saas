"use client";

import React, { useEffect, useState, useCallback } from "react";
import {
  Send,
  ExternalLink,
  Download,
  Copy,
  Check,
  ShieldCheck,
  RefreshCw,
  Globe,
  Save,
  Zap,
  AlertCircle,
  CheckCircle2,
  Clock,
} from "lucide-react";
import { BorderGlow } from "@/components/ui/BorderGlow";
import { ShimmerButton } from "@/components/ui/ShimmerButton";
import { apiFetch } from "@/lib/api";

interface IndexingPushCenterProps {
  projectId: number;
  projectDomain: string;
}

const ENGINE_META: Record<string, { label: string; short: string }> = {
  indexnow: { label: "IndexNow (Bing / AI搜索)", short: "IndexNow" },
  baidu: { label: "百度普通收录 API", short: "百度收录" },
  bing: { label: "Bing 站长 API", short: "Bing API" },
};

const TRIGGER_LABELS: Record<string, string> = {
  manual: "手动推送",
  publish_hook: "发稿自动联动",
  autopilot: "托管自动联动",
};

export function IndexingPushCenter({ projectId, projectDomain }: IndexingPushCenterProps) {
  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState<any>(null);
  const [logs, setLogs] = useState<any[]>([]);

  // Form states
  const [baiduSiteUrl, setBaiduSiteUrl] = useState("");
  const [baiduTokenInput, setBaiduTokenInput] = useState("");
  const [bingApiKeyInput, setBingApiKeyInput] = useState("");
  const [sitemapUrl, setSitemapUrl] = useState("");
  const [autoPushOnPublish, setAutoPushOnPublish] = useState(true);
  const [showBingAdvanced, setShowBingAdvanced] = useState(false);

  // Push composer states
  const [urlsText, setUrlsText] = useState("");
  const [selectedEngines, setSelectedEngines] = useState<string[]>(["indexnow", "baidu"]);

  // Action feedback states
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [discoverMsg, setDiscoverMsg] = useState<string>("");
  const [pushing, setPushing] = useState(false);
  const [pushResults, setPushResults] = useState<any[]>([]);
  const [copiedKey, setCopiedKey] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  const loadCenter = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<any>(`/projects/${projectId}/indexing`);
      const cfg = res.config;
      setConfig(cfg);
      setLogs(res.logs || []);
      setBaiduSiteUrl(cfg.baidu_site_url || "");
      setSitemapUrl(cfg.sitemap_url || "");
      setAutoPushOnPublish(Boolean(cfg.auto_push_on_publish));
      setBaiduTokenInput("");
      setBingApiKeyInput("");
      setUrlsText((prev) => (prev.trim() ? prev : cfg.site_origin ? `${cfg.site_origin}/` : projectDomain));
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [projectId, projectDomain]);

  useEffect(() => {
    setUrlsText("");
    setPushResults([]);
    setVerifyMsg(null);
    setSaveMsg(null);
    setDiscoverMsg("");
    loadCenter();
  }, [loadCenter]);

  async function handleSaveConfig(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setSaving(true);
    setSaveMsg(null);
    try {
      const payload: Record<string, any> = {
        baidu_site_url: baiduSiteUrl.trim(),
        sitemap_url: sitemapUrl.trim(),
        auto_push_on_publish: autoPushOnPublish,
      };
      if (baiduTokenInput.trim()) {
        payload.baidu_push_token = baiduTokenInput.trim();
      }
      if (bingApiKeyInput.trim()) {
        payload.bing_api_key = bingApiKeyInput.trim();
      }
      const res = await apiFetch<any>(`/projects/${projectId}/indexing/config`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      setConfig(res.config);
      setBaiduTokenInput("");
      setBingApiKeyInput("");
      setSaveMsg({ ok: true, text: "通道配置已保存，发稿与一键推送将自动使用最新凭证。" });
    } catch (err: any) {
      setSaveMsg({ ok: false, text: err.message || "保存失败，请重试" });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleAutoPush(nextVal: boolean) {
    setAutoPushOnPublish(nextVal);
    try {
      const res = await apiFetch<any>(`/projects/${projectId}/indexing/config`, {
        method: "PUT",
        body: JSON.stringify({ auto_push_on_publish: nextVal }),
      });
      setConfig(res.config);
    } catch (err) {
      console.error(err);
    }
  }

  function handleDownloadKeyFile() {
    if (!config?.indexnow_key) return;
    const blob = new Blob([config.indexnow_key], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${config.indexnow_key}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function handleCopyKey() {
    if (!config?.indexnow_key) return;
    navigator.clipboard.writeText(config.indexnow_key);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 1800);
  }

  async function handleVerifyKey() {
    setVerifying(true);
    setVerifyMsg(null);
    try {
      const res = await apiFetch<any>(`/projects/${projectId}/indexing/verify-key`, {
        method: "POST",
      });
      setConfig(res.config);
      setVerifyMsg({ ok: Boolean(res.verified), text: res.message });
    } catch (err: any) {
      setVerifyMsg({ ok: false, text: err.message || "校验请求失败" });
    } finally {
      setVerifying(false);
    }
  }

  async function handleRegenerateKey() {
    setRegenerating(true);
    setVerifyMsg(null);
    try {
      const res = await apiFetch<any>(`/projects/${projectId}/indexing/regenerate-key`, {
        method: "POST",
      });
      setConfig(res.config);
      setVerifyMsg({ ok: false, text: "已重新生成 IndexNow 密钥，请下载新 .txt 文件上传至网站根目录。" });
    } finally {
      setRegenerating(false);
    }
  }

  async function handleDiscoverSitemap() {
    setDiscovering(true);
    setDiscoverMsg("");
    try {
      const res = await apiFetch<any>(`/projects/${projectId}/indexing/discover-sitemap`, {
        method: "POST",
        body: JSON.stringify({ sitemap_url: sitemapUrl.trim() || undefined, max_urls: 50 }),
      });
      if (Array.isArray(res.urls) && res.urls.length > 0) {
        setUrlsText(res.urls.join("\n"));
      }
      setDiscoverMsg(res.message || "");
    } catch (err: any) {
      setDiscoverMsg(err.message || "读取 Sitemap 失败");
    } finally {
      setDiscovering(false);
    }
  }

  function toggleEngine(eng: string) {
    setSelectedEngines((prev) =>
      prev.includes(eng) ? prev.filter((x) => x !== eng) : [...prev, eng]
    );
  }

  async function handlePushNow() {
    const urls = urlsText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (urls.length === 0 || selectedEngines.length === 0) return;

    setPushing(true);
    setPushResults([]);
    try {
      // Auto-save unsaved Baidu/Bing token if user typed one right before pushing
      if (baiduTokenInput.trim() || bingApiKeyInput.trim()) {
        const payload: Record<string, any> = { baidu_site_url: baiduSiteUrl.trim() };
        if (baiduTokenInput.trim()) payload.baidu_push_token = baiduTokenInput.trim();
        if (bingApiKeyInput.trim()) payload.bing_api_key = bingApiKeyInput.trim();
        await apiFetch(`/projects/${projectId}/indexing/config`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        setBaiduTokenInput("");
        setBingApiKeyInput("");
      }

      const res = await apiFetch<any>(`/projects/${projectId}/indexing/push`, {
        method: "POST",
        body: JSON.stringify({ urls, engines: selectedEngines }),
      });
      setPushResults(res.results || []);
      if (res.config) setConfig(res.config);
      if (res.logs) setLogs(res.logs);
    } catch (err: any) {
      setPushResults([
        { engine: "system", status: "failed", message: err.message || "推送请求失败" },
      ]);
    } finally {
      setPushing(false);
    }
  }

  if (loading && !config) {
    return (
      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <div className="h-56 animate-pulse rounded-2xl bg-subtle/70" />
        <div className="h-56 animate-pulse rounded-2xl bg-subtle/70" />
      </div>
    );
  }

  return (
    <div className="mt-5 space-y-6">
      {/* 1. Search Engine Channels: Bing/IndexNow + Baidu Search Resource Platform */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Card A: Bing & IndexNow */}
        <section className="panel flex flex-col justify-between p-6">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-[15px] font-semibold text-ink">Bing 必应 &amp; IndexNow 秒推</h3>
                  <span className="rounded-md border border-accent/30 bg-accent-soft px-1.5 py-0.5 text-[11px] font-medium text-accent">
                    强烈推荐
                  </span>
                </div>
                <p className="mt-1.5 text-[13px] leading-relaxed text-ink-muted">
                  收录远快于百度，更是多数 AI 联网搜索的底层索引池。放好验证文件即可免 API Key 秒级通知必应抓取。
                </p>
              </div>
              <span
                className={`shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-medium ${
                  config?.indexnow_key_verified
                    ? "bg-positive-soft text-positive"
                    : "bg-warn-soft text-warn"
                }`}
              >
                {config?.indexnow_key_verified ? "已验证生效" : "待上传文件"}
              </span>
            </div>

            {/* Key file box */}
            <div className="mt-4 rounded-xl border border-hairline bg-subtle/50 p-3.5">
              <div className="flex items-center justify-between gap-2 text-[12px] text-ink-subtle">
                <span>验证文件名（放到网站根目录）</span>
                <button
                  type="button"
                  onClick={handleRegenerateKey}
                  disabled={regenerating}
                  className="inline-flex items-center gap-1 text-[11.5px] text-ink-muted hover:text-ink cursor-pointer"
                  title="重新生成密钥"
                >
                  <RefreshCw className={`h-3 w-3 ${regenerating ? "animate-spin" : ""}`} />
                  <span>重置</span>
                </button>
              </div>
              <div className="mt-1.5 truncate font-mono text-[12.5px] text-ink">
                {config?.indexnow_key_url || "—"}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadKeyFile}
                  className="btn-ghost py-1.5 px-3 text-[12.5px]"
                >
                  <Download className="h-3.5 w-3.5 text-accent" />
                  <span>下载 .txt 文件</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyKey}
                  className="btn-ghost py-1.5 px-3 text-[12.5px]"
                >
                  {copiedKey ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-positive" />
                      <span>已复制密钥</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>复制密钥</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleVerifyKey}
                  disabled={verifying}
                  className="btn-ghost py-1.5 px-3 text-[12.5px]"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-positive" />
                  <span>{verifying ? "校验中..." : "一键校验部署"}</span>
                </button>
              </div>
            </div>

            {verifyMsg && (
              <div
                className={`mt-3 flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[12.5px] leading-relaxed ${
                  verifyMsg.ok
                    ? "border-positive/30 bg-positive-soft text-positive"
                    : "border-warn/30 bg-warn-soft text-warn"
                }`}
              >
                {verifyMsg.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span>{verifyMsg.text}</span>
              </div>
            )}

            {/* Optional Bing Webmaster API */}
            <div className="mt-3">
              <button
                type="button"
                onClick={() => setShowBingAdvanced((v) => !v)}
                className="text-[12px] text-ink-subtle hover:text-ink cursor-pointer"
              >
                {showBingAdvanced ? "收起 Bing 站长 API Key（选填）" : "+ 高级：绑定 Bing 站长 API Key（选填）"}
              </button>
              {showBingAdvanced && (
                <div className="mt-2">
                  <input
                    className="input-field text-[13px]"
                    placeholder={
                      config?.has_bing_api_key
                        ? `已配置 (${config.bing_api_key_masked})，重新输入可覆盖`
                        : "粘贴 Bing Webmaster Settings → API Access 生成的 Key"
                    }
                    value={bingApiKeyInput}
                    onChange={(e) => setBingApiKeyInput(e.target.value)}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-4">
            <a
              href="https://www.bing.com/webmasters"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-accent hover:underline"
            >
              <span>打开 Bing 站长工具提交 Sitemap</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            {showBingAdvanced && bingApiKeyInput.trim() && (
              <button
                type="button"
                onClick={() => handleSaveConfig()}
                disabled={saving}
                className="btn-ghost py-1 px-2.5 text-[12px]"
              >
                <Save className="h-3.5 w-3.5" />
                <span>保存 Key</span>
              </button>
            )}
          </div>
        </section>

        {/* Card B: Baidu Search Resource Platform */}
        <section className="panel flex flex-col justify-between p-6">
          <form onSubmit={handleSaveConfig} className="flex h-full flex-col justify-between">
            <div>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-[15px] font-semibold text-ink">百度搜索资源平台（普通收录 API）</h3>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-ink-muted">
                    国内百度搜索与文心检索的核心入口。填好站长后台的推送 Token，新文上线或全站链接即可一键直达百度蜘蛛。
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-medium ${
                    config?.has_baidu_token
                      ? "bg-positive-soft text-positive"
                      : "bg-subtle text-ink-subtle"
                  }`}
                >
                  {config?.has_baidu_token
                    ? config?.baidu_last_remain != null
                      ? `已接入 · 余 ${config.baidu_last_remain}`
                      : "已接入 Token"
                    : "待填入 Token"}
                </span>
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-ink-muted">
                    百度已验证站点地址（需与 ziyuan.baidu.com 协议完全一致）
                  </label>
                  <input
                    className="input-field text-[13px]"
                    placeholder="https://your-site.cn"
                    value={baiduSiteUrl}
                    onChange={(e) => setBaiduSiteUrl(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-ink-muted">
                    普通收录 API Token
                  </label>
                  <input
                    className="input-field text-[13px]"
                    placeholder={
                      config?.has_baidu_token
                        ? `已保存 (${config.baidu_token_masked})，重新粘贴可更换`
                        : "复制接口地址中 token= 后面的字符串"
                    }
                    value={baiduTokenInput}
                    onChange={(e) => setBaiduTokenInput(e.target.value)}
                  />
                </div>
              </div>

              {saveMsg && (
                <div
                  className={`mt-3 rounded-xl border px-3.5 py-2 text-[12.5px] ${
                    saveMsg.ok
                      ? "border-positive/30 bg-positive-soft text-positive"
                      : "border-danger/30 bg-danger-soft text-danger"
                  }`}
                >
                  {saveMsg.text}
                </div>
              )}
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
              <div className="flex flex-wrap items-center gap-3">
                <a
                  href="https://ziyuan.baidu.com/"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[12.5px] font-medium text-accent hover:underline"
                >
                  <span>百度搜索资源平台</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <a
                  href="https://ziyuan.baidu.com/linksubmit/index"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[12.5px] text-ink-muted hover:text-ink"
                >
                  <span>去拿 Token</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              <button type="submit" disabled={saving} className="btn-primary py-1.5 px-3.5 text-[12.5px]">
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? "保存中..." : "保存配置"}</span>
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* 2. Unified One-Click Batch URL Pusher + Auto-Push Toggle */}
      <BorderGlow animated borderRadius={18} glowIntensity={0.8}>
        <section className="p-6">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h3 className="text-[15.5px] font-semibold text-ink">一键推送官网链接加速收录</h3>
              <p className="mt-1 text-[13px] text-ink-muted">
                可自动抓取网站 Sitemap.xml 批量推送，或开启「发稿自动秒推」让内容工厂与托管闭环自动提速。
              </p>
            </div>

            <label className="inline-flex items-center gap-2.5 rounded-xl border border-hairline bg-subtle/60 px-3.5 py-2 text-[12.5px] font-medium text-ink cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoPushOnPublish}
                onChange={(e) => handleToggleAutoPush(e.target.checked)}
                className="h-4 w-4 accent-sky-400 cursor-pointer"
              />
              <Zap className="h-3.5 w-3.5 text-accent" />
              <span>发稿上线后自动秒推</span>
            </label>
          </div>

          {/* Sitemap helper bar */}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <input
              className="input-field flex-1 min-w-[220px] text-[13px]"
              placeholder="https://your-site.cn/sitemap.xml"
              value={sitemapUrl}
              onChange={(e) => setSitemapUrl(e.target.value)}
            />
            <button
              type="button"
              onClick={handleDiscoverSitemap}
              disabled={discovering}
              className="btn-ghost text-[13px]"
            >
              <Globe className="h-3.5 w-3.5 text-accent" />
              <span>{discovering ? "读取中..." : "读取 Sitemap 全站链接"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (config?.site_origin) setUrlsText(`${config.site_origin}/`);
              }}
              className="btn-ghost text-[13px]"
            >
              仅填首页
            </button>
          </div>

          {discoverMsg && (
            <p className="mt-2 text-[12.5px] text-ink-muted">{discoverMsg}</p>
          )}

          <div className="mt-4">
            <label className="mb-1.5 block text-[12px] font-medium text-ink-muted">
              待推送网页列表（每行一个完整 URL）
            </label>
            <textarea
              rows={4}
              className="input-field font-mono text-[12.5px] leading-relaxed"
              placeholder={"https://your-site.cn/\nhttps://your-site.cn/blog/ai-video-guide"}
              value={urlsText}
              onChange={(e) => setUrlsText(e.target.value)}
            />
          </div>

          {/* Target engine checkboxes + Push CTA */}
          <div className="mt-4 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-2">
              {[
                { key: "indexnow", label: "IndexNow (Bing / AI搜索)" },
                { key: "baidu", label: "百度普通收录" },
                ...(config?.has_bing_api_key || bingApiKeyInput.trim()
                  ? [{ key: "bing", label: "Bing 站长 API" }]
                  : []),
              ].map((eng) => {
                const active = selectedEngines.includes(eng.key);
                return (
                  <button
                    key={eng.key}
                    type="button"
                    onClick={() => toggleEngine(eng.key)}
                    className={`rounded-lg border px-3 py-1.5 text-[12.5px] font-medium cursor-pointer ${
                      active
                        ? "border-accent/40 bg-accent-soft text-accent"
                        : "border-hairline bg-subtle/40 text-ink-muted hover:text-ink"
                    }`}
                  >
                    {active ? "✓ " : "+ "}
                    {eng.label}
                  </button>
                );
              })}
            </div>

            <ShimmerButton
              type="button"
              onClick={handlePushNow}
              disabled={pushing || selectedEngines.length === 0 || !urlsText.trim()}
              className="self-start sm:self-auto"
            >
              <Send className="h-4 w-4 text-sky-400" />
              <span>{pushing ? "正在推送..." : "立即推送收录"}</span>
            </ShimmerButton>
          </div>

          {/* Immediate push receipt cards */}
          {pushResults.length > 0 && (
            <div className="mt-4 space-y-2">
              {pushResults.map((r, i) => (
                <div
                  key={i}
                  className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-[13px] leading-relaxed ${
                    r.status === "success"
                      ? "border-positive/30 bg-positive-soft text-positive"
                      : r.status === "skipped"
                      ? "border-warn/30 bg-warn-soft text-warn"
                      : "border-danger/30 bg-danger-soft text-danger"
                  }`}
                >
                  {r.status === "success" ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <div>
                    <span className="font-medium">
                      {ENGINE_META[r.engine]?.label || r.engine}：
                    </span>
                    <span>{r.message}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </BorderGlow>

      {/* 3. Push History Ledger */}
      <section className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-hairline px-6 py-4">
          <h3 className="text-[15px] font-semibold text-ink">最近收录推送回执</h3>
          <span className="text-[12.5px] text-ink-subtle tabular-nums">{logs.length} 条记录</span>
        </div>

        {logs.length === 0 ? (
          <div className="px-6 py-12 text-center text-[13.5px] text-ink-muted">
            暂无推送记录。上方选择引擎并点击「立即推送收录」，即可实时查看百度与必应的受理回执。
          </div>
        ) : (
          <div className="divide-y divide-hairline">
            {logs.map((log) => (
              <div
                key={log.id}
                className="flex flex-col justify-between gap-2 px-6 py-3.5 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        log.status === "success"
                          ? "bg-positive"
                          : log.status === "skipped"
                          ? "bg-warn"
                          : "bg-danger"
                      }`}
                    />
                    <span className="text-[13px] font-medium text-ink">
                      {ENGINE_META[log.engine]?.short || log.engine}
                    </span>
                    <span className="rounded bg-subtle px-1.5 py-0.5 text-[11px] text-ink-subtle">
                      {TRIGGER_LABELS[log.trigger_source] || log.trigger_source}
                    </span>
                    <span className="text-[12px] text-ink-subtle tabular-nums">
                      {log.url_count} 条 URL
                      {log.http_status ? ` · HTTP ${log.http_status}` : ""}
                    </span>
                  </div>
                  <p className="mt-1 text-[12.5px] text-ink-muted">{log.message}</p>
                </div>

                <div className="flex shrink-0 items-center gap-1.5 text-[12px] text-ink-subtle tabular-nums">
                  <Clock className="h-3.5 w-3.5" />
                  <span>
                    {log.created_at
                      ? new Date(log.created_at).toLocaleString("zh-CN", {
                          month: "2-digit",
                          day: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : "—"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

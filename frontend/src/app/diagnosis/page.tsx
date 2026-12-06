"use client";

import React, { useEffect, useState, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Plus,
  ExternalLink,
  Copy,
  Check,
  Trash2,
  Eye,
  FileBarChart2,
  SlidersHorizontal,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SlideDrawer } from "@/components/ui/SlideDrawer";
import { AiPulseLoader } from "@/components/ui/AiPulseLoader";
import { BorderGlow } from "@/components/ui/BorderGlow";
import { ShimmerButton } from "@/components/ui/ShimmerButton";
import { apiFetch } from "@/lib/api";
import { useTasks } from "@/lib/task-context";

function DiagnosisCenterContent() {
  const searchParams = useSearchParams();
  const { launchJob, isJobRunning, getRunningJob, lastCompletedTick, lastFinishedJob } = useTasks();
  const [reports, setReports] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const generating = isJobRunning("diagnosis_report");
  const generatingJob = getRunningJob("diagnosis_report");
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [toast, setToast] = useState("");

  const [brand, setBrand] = useState("");
  const [domain, setDomain] = useState("");
  const [industry, setIndustry] = useState("");
  const [competitorsText, setCompetitorsText] = useState("");
  const [region, setRegion] = useState("cn");
  const [forceDemo, setForceDemo] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (searchParams?.get("new") === "1") {
      setDrawerOpen(true);
    }
  }, [searchParams]);

  async function loadReports() {
    setLoading(true);
    try {
      const list = await apiFetch<any[]>("/diagnosis/reports");
      setReports(list);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadReports();
  }, []);

  useEffect(() => {
    if ((lastCompletedTick.diagnosis_report || 0) > 0) {
      loadReports();
      const j = lastFinishedJob.diagnosis_report;
      if (j) {
        setToast(
          j.status === "completed"
            ? j.result_summary || "客户诊断报告已生成！"
            : `报告生成失败：${j.error_message || "请重试"}`
        );
      }
    }
  }, [lastCompletedTick.diagnosis_report, lastFinishedJob]);

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setToast("");
    try {
      const competitors = competitorsText
        .split(/[,，、\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      await launchJob("diagnosis_report", null, {
        prospect_brand: brand,
        prospect_domain: domain,
        industry,
        competitors,
        region,
        force_demo: forceDemo,
      });
      setBrand("");
      setDomain("");
      setIndustry("");
      setCompetitorsText("");
      setDrawerOpen(false);
      setToast("客户诊断报告已在后台开始生成！你可以自由切去其他页面，完成后会自动出现在下方列表。");
    } catch (err: any) {
      setError(err.message || "启动报告生成失败");
    }
  }

  async function handleDelete(id: number) {
    await apiFetch(`/diagnosis/reports/${id}`, { method: "DELETE" });
    await loadReports();
  }

  function copyShareLink(token: string) {
    const url = `${window.location.origin}/report/${token}`;
    navigator.clipboard.writeText(url);
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(null), 2000);
  }

  return (
    <AppShell>
      {/* Clean Architectural Page Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-ink">客户体检报告</h1>
          <p className="mt-1 text-sm text-ink-muted">
            输入客户品牌与官网，三分钟生成免登录可分享的诊断报告与高清 PDF。
          </p>
        </div>
        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          <Link href="/settings" className="btn-ghost text-[13px]">
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>白标设置</span>
          </Link>
          <ShimmerButton onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4 text-sky-400" />
            <span>新建客户报告</span>
          </ShimmerButton>
        </div>
      </div>

      {/* Reports Directory */}
      {generating && (
        <div className="mt-6">
          <AiPulseLoader
            title="客户体检报告正在后台生成（切换页面不会中断）..."
            subtitle={generatingJob?.progress_text || "正在并行抓取客户官网并调用多 AI 引擎评分"}
          />
        </div>
      )}
      {toast && !generating && (
        <div className="mt-6 rounded-xl border border-hairline bg-subtle px-4 py-3 text-[13px] text-ink">
          {toast}
        </div>
      )}
      <BorderGlow animated borderRadius={18} glowIntensity={0.75} className="mt-7">
        <div className="overflow-hidden rounded-[18px]">
        {loading ? (
          <div className="p-8 space-y-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-14 animate-pulse rounded-lg bg-subtle" />
            ))}
          </div>
        ) : reports.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
            <FileBarChart2 className="h-8 w-8 text-ink-subtle" />
            <p className="mt-3 text-sm font-medium text-ink">还没有客户诊断报告</p>
            <p className="mt-1 text-[13px] text-ink-muted">
              点击右上角「新建客户报告」，即可生成可直接发给老板的 H5 与 PDF 报告。
            </p>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="btn-primary mt-5 text-[13px]"
            >
              <Plus className="h-4 w-4" />
              <span>立即生成第一份</span>
            </button>
          </div>
        ) : (
          <div className="divide-y divide-hairline">
            {/* Table Header (Desktop) */}
            <div className="hidden grid-cols-12 items-center gap-4 bg-subtle/60 px-6 py-3 text-[12px] font-medium text-ink-subtle lg:grid">
              <div className="col-span-4">客户品牌与官网</div>
              <div className="col-span-1 text-right">综合分</div>
              <div className="col-span-2 text-right">AI 提及 / 首推</div>
              <div className="col-span-1 text-right">SEO</div>
              <div className="col-span-4 text-right">分享与操作</div>
            </div>

            {reports.map((rep) => {
              const scoreColor =
                rep.overall_score >= 70
                  ? "text-positive"
                  : rep.overall_score >= 50
                  ? "text-warn"
                  : "text-danger";

              return (
                <div
                  key={rep.id}
                  className="grid grid-cols-1 items-center gap-4 px-6 py-4 hover:bg-subtle/40 lg:grid-cols-12"
                  style={{ transition: "background-color 140ms ease" }}
                >
                  <div className="min-w-0 lg:col-span-4">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[15px] font-semibold text-ink">
                        {rep.prospect_brand}
                      </span>
                      <span className="shrink-0 text-[12px] text-ink-subtle">
                        {rep.industry}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-3 text-[13px] text-ink-muted">
                      <span className="truncate">{rep.prospect_domain.replace(/^https?:\/\//, "")}</span>
                      <span className="inline-flex shrink-0 items-center gap-1 text-ink-subtle tabular-nums">
                        <Eye className="h-3.5 w-3.5" />
                        {rep.view_count}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-baseline justify-between lg:col-span-1 lg:block lg:text-right">
                    <span className="text-[12px] text-ink-subtle lg:hidden">综合得分</span>
                    <span className={`text-lg font-semibold tabular-nums ${scoreColor}`}>
                      {rep.overall_score}
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between lg:col-span-2 lg:block lg:text-right">
                    <span className="text-[12px] text-ink-subtle lg:hidden">AI 提及 / 首推</span>
                    <div className="text-sm font-medium tabular-nums text-ink whitespace-nowrap">
                      {rep.visibility_rate}%
                      <span className="ml-1.5 text-[12px] font-normal text-ink-subtle">
                        首推 {rep.top1_rate}%
                      </span>
                    </div>
                  </div>

                  <div className="flex items-baseline justify-between lg:col-span-1 lg:block lg:text-right">
                    <span className="text-[12px] text-ink-subtle lg:hidden">官网 SEO</span>
                    <span className="text-sm font-medium tabular-nums text-ink-muted">
                      {rep.seo_score}
                    </span>
                  </div>

                  <div className="flex items-center justify-end gap-1.5 lg:col-span-4">
                    <Link
                      href={`/report/${rep.share_token}`}
                      target="_blank"
                      className="btn-ghost py-1.5 px-2.5 text-[12.5px] whitespace-nowrap"
                    >
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                      <span>报告 / PDF</span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => copyShareLink(rep.share_token)}
                      className="btn-ghost py-1.5 px-2.5 text-[12.5px] whitespace-nowrap"
                    >
                      {copiedToken === rep.share_token ? (
                        <>
                          <Check className="h-3.5 w-3.5 shrink-0 text-positive" />
                          <span>已复制</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 shrink-0" />
                          <span>链接</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(rep.id)}
                      aria-label="删除报告"
                      className="rounded-lg p-2 text-ink-subtle hover:bg-danger-soft hover:text-danger cursor-pointer shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        </div>
      </BorderGlow>

      {/* Progressive Disclosure: Slide-over Drawer for Creating Report */}
      <SlideDrawer
        open={drawerOpen}
        onClose={() => !generating && setDrawerOpen(false)}
        title="新建客户体检报告"
        subtitle="自动抓取官网健康度并向国内主流 AI 引擎实测品牌推荐情况。"
      >
        {generating ? (
          <div className="py-10">
            <AiPulseLoader
              title="正在抓站体检并询问各大 AI 引擎..."
              subtitle="约需 10–30 秒，完成后自动生成可分享报告与 30 天落地方案。"
            />
          </div>
        ) : (
          <form onSubmit={handleGenerate} className="space-y-5">
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">目标客户品牌名</label>
              <input
                required
                className="input-field"
                placeholder="例如：华创智造 / 美佳口腔"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
              />
            </div>

            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">客户官网地址</label>
              <input
                required
                className="input-field"
                placeholder="https://www.example.com"
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-ink">所属行业</label>
                <input
                  required
                  className="input-field"
                  placeholder="例如：企业财税代账"
                  value={industry}
                  onChange={(e) => setIndustry(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-ink">监测生态</label>
                <select className="input-field" value={region} onChange={(e) => setRegion(e.target.value)}>
                  <option value="cn">国内 AI 生态</option>
                  <option value="global">海外生态（预留）</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">
                核心竞品（选填，逗号分隔）
              </label>
              <input
                className="input-field"
                placeholder="留空则自动匹配行业竞品"
                value={competitorsText}
                onChange={(e) => setCompetitorsText(e.target.value)}
              />
            </div>

            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-hairline bg-subtle p-3.5 text-[13px] text-ink-muted">
              <input
                type="checkbox"
                checked={forceDemo}
                onChange={(e) => setForceDemo(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-accent"
              />
              <span>
                <strong className="font-medium text-ink">零成本演示模式</strong>
                <span className="block mt-0.5 text-[12px] text-ink-subtle">
                  不消耗大模型 API 额度，秒出谈单演示报告。
                </span>
              </span>
            </label>

            {error && (
              <div className="rounded-lg bg-danger-soft px-3.5 py-2.5 text-[13px] text-danger">
                {error}
              </div>
            )}

            <div className="pt-2">
              <button type="submit" className="btn-primary w-full py-2.5">
                立即生成客户报告
              </button>
            </div>
          </form>
        )}
      </SlideDrawer>
    </AppShell>
  );
}

export default function DiagnosisCenterPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-ink-muted">加载中...</div>}>
      <DiagnosisCenterContent />
    </Suspense>
  );
}

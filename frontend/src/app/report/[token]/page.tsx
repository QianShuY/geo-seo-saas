"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  Printer,
  Copy,
  Check,
  AlertTriangle,
  Phone,
  MessageCircle,
  Globe,
  XCircle,
  CheckCircle2,
  AlertCircle,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Sparkles,
  BookOpen,
  ShieldCheck,
} from "lucide-react";
import { apiFetch } from "@/lib/api";

function renderInlineMarkdown(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#111827]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function cleanDisplayAnswer(raw: string): string {
  return (raw || "")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function truncateSafeMarkdown(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  let cut = text.slice(0, maxLen).replace(/[\s，,、；;：:\-\*]+$/, "");
  // If truncation split a **bold** pair in half, strip the trailing unclosed **
  const starPairs = (cut.match(/\*\*/g) || []).length;
  if (starPairs % 2 === 1) {
    const lastIdx = cut.lastIndexOf("**");
    if (lastIdx >= 0) {
      cut = cut.slice(0, lastIdx) + cut.slice(lastIdx + 2);
    }
  }
  return `${cut.trimEnd()}...`;
}

function formatDateCN(iso?: string): string {
  if (!iso) return "2026";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "2026";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}.${m}.${day}`;
}

function getScoreTier(score: number) {
  if (score >= 75) {
    return {
      label: "表现领先",
      stroke: "#059669",
      textClass: "text-[#047857]",
      badgeClass: "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]",
    };
  }
  if (score >= 50) {
    return {
      label: "具备基础",
      stroke: "#D97706",
      textClass: "text-[#B45309]",
      badgeClass: "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]",
    };
  }
  return {
    label: "亟待突围",
    stroke: "#DC2626",
    textClass: "text-[#B91C1C]",
    badgeClass: "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]",
  };
}

function getVerificationBadge(ev: any) {
  const status = ev.verification_status || (ev.brand_mentioned ? "verified_match" : "not_mentioned");
  switch (status) {
    case "verified_match":
      return {
        label: ev.brand_rank ? `真实命中 · 第 ${ev.brand_rank} 位` : "真实命中",
        cls: "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]",
      };
    case "entity_confusion":
      return {
        label: "同名混淆",
        cls: "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]",
      };
    case "hallucinated":
      return {
        label: "AI 幻觉",
        cls: "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]",
      };
    case "brand_unknown":
      return {
        label: "尚未收录",
        cls: "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]",
      };
    case "error":
      return {
        label: "接口异常",
        cls: "bg-[#F3F4F6] text-[#6B7280] border-[#E5E7EB]",
      };
    default:
      return {
        label: "未进入推荐",
        cls: "bg-[#F5F4EF] text-[#57534E] border-[#E6E3DA]",
      };
  }
}

function EditorialScoreRing({ score, size = 108 }: { score: number; size?: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(score || 0)));
  const strokeWidth = 7;
  const radius = (size - strokeWidth - 4) / 2;
  const circ = 2 * Math.PI * radius;
  const offset = circ - (clamped / 100) * circ;
  const tier = getScoreTier(clamped);

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#E7E5DF"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={tier.stroke}
          strokeWidth={strokeWidth}
          strokeDasharray={circ}
          strokeDashoffset={offset}
          strokeLinecap="round"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-editorial text-[34px] font-bold leading-none tracking-tight text-[#111827] tabular-nums">
          {clamped}
        </span>
        <span className="mt-1 font-mono text-[10px] uppercase tracking-[0.12em] text-[#78716C]">
          / 100
        </span>
      </div>
    </div>
  );
}

function SectionHeading({
  num,
  title,
  subtitle,
  badge,
}: {
  num: string;
  title: string;
  subtitle?: string;
  badge?: string;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#EAE7DF] pb-4">
      <div className="flex items-baseline gap-3.5">
        <span className="font-editorial text-2xl font-semibold leading-none text-[#1D4ED8] tabular-nums">
          {num}
        </span>
        <div>
          <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-[#111827]">{title}</h2>
          {subtitle && <p className="mt-1 text-[13.5px] leading-relaxed text-[#6B7280]">{subtitle}</p>}
        </div>
      </div>
      {badge && (
        <span className="rounded-full border border-[#E6E3DA] bg-[#FAF9F6] px-3 py-1 text-[12px] font-medium text-[#57534E]">
          {badge}
        </span>
      )}
    </div>
  );
}

export default function PublicDiagnosisReportPage() {
  const params = useParams();
  const token = String(params?.token || "");
  const [report, setReport] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [expandedEv, setExpandedEv] = useState<Record<number, boolean>>({});

  useEffect(() => {
    if (!token) return;
    apiFetch(`/diagnosis/public/${token}`, {}, true)
      .then(setReport)
      .catch((e) => setError(e.message || "报告不存在"))
      .finally(() => setLoading(false));
  }, [token]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F4EF] text-sm text-[#6B7280]">
        <div className="flex items-center gap-3 rounded-2xl border border-[#E6E3DA] bg-white px-6 py-4 shadow-sm">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#1D4ED8]" />
          <span>正在加载 AI 搜索诊断白皮书...</span>
        </div>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F4EF] p-6">
        <div className="max-w-md rounded-2xl border border-[#E6E3DA] bg-white p-9 text-center shadow-sm">
          <XCircle className="mx-auto h-10 w-10 text-[#DC2626]" />
          <h1 className="mt-4 text-lg font-semibold text-[#111827]">无法打开该诊断报告</h1>
          <p className="mt-1.5 text-sm text-[#6B7280]">{error || "链接可能已失效或被删除"}</p>
        </div>
      </div>
    );
  }

  const rd = report.report_data || {};
  const wl = report.white_label || {};
  const compBoard = rd.competitor_board || [];
  const provBoard = rd.provider_breakdown || [];
  const citations = rd.top_citations || [];
  const seoChecks = rd.seo_checks || [];
  const evidences = rd.sample_evidences || [];
  const roadmap = rd.roadmap_30d || [];

  const totalProbes = rd.total_probes || 20;
  const organicProbes = rd.organic_probes ?? totalProbes;
  const organicMentions = rd.organic_mentions ?? rd.mentions ?? 0;
  const brandedProbes = rd.branded_probes ?? 0;
  const brandedVerified = rd.branded_verified ?? 0;
  const brandRecogRate = rd.brand_recognition_rate;
  const confusionCount = rd.confusion_count ?? 0;
  const unknownCount = rd.unknown_count ?? 0;
  const aiSiteScore = rd.ai_site_score ?? report.seo_score ?? 0;

  const overallTier = getScoreTier(report.overall_score || 0);
  const passChecks = seoChecks.filter((c: any) => c.status === "pass").length;
  const warnChecks = seoChecks.filter((c: any) => c.status === "warn").length;
  const failChecks = seoChecks.filter((c: any) => c.status !== "pass" && c.status !== "warn").length;

  const cleanDomain = (report.prospect_domain || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  const hrefDomain = /^https?:\/\//.test(report.prospect_domain || "")
    ? report.prospect_domain
    : `https://${report.prospect_domain}`;

  const providerShortNames = provBoard.map((p: any) =>
    String(p.provider_name || p.provider_key)
      .split("（")[0]
      .split("·")[0]
      .trim()
  );

  function copyLink() {
    navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const maxCompRate = Math.max(...compBoard.map((c: any) => Number(c.rate) || 0), 10);

  return (
    <div className="min-h-screen bg-[#F5F4EF] text-[#111827] pb-20 print:bg-white print:pb-0">
      {/* Slim Editorial Utility Bar (Hidden in Print/PDF) */}
      <header className="no-print sticky top-0 z-30 border-b border-[#E6E3DA] bg-[#F5F4EF]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[940px] items-center justify-between px-5 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#111827] text-white">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M12 3.2L14.3 9.7L20.8 12L14.3 14.3L12 20.8L9.7 14.3L3.2 12L9.7 9.7L12 3.2Z"
                  fill="currentColor"
                />
              </svg>
            </span>
            <div className="flex items-center gap-2.5">
              <span className="text-[13.5px] font-semibold tracking-tight text-[#111827]">
                {wl.brand_name || "星枢智搜 · GEO 增长实验室"}
              </span>
              <span className="hidden h-3.5 w-px bg-[#D6D3CB] sm:inline-block" />
              <span className="hidden font-mono text-[11.5px] text-[#78716C] sm:inline-block">
                DOSSIER #{String(report.id).padStart(3, "0")}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyLink}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD8CE] bg-white px-3 py-1.5 text-[13px] font-medium text-[#374151] transition hover:border-[#BDB8AC] hover:bg-[#FAF9F6] cursor-pointer"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-[#059669]" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-[#6B7280]" />
              )}
              <span>{copied ? "已复制链接" : "复制链接"}</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#111827] px-3.5 py-1.5 text-[13px] font-medium text-white transition hover:bg-[#1F2937] cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>导出 PDF</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main White-Paper Dossier Sheet */}
      <main className="mx-auto mt-7 max-w-[940px] px-4 sm:px-6 print:mt-0 print:max-w-none print:px-0">
        <article className="overflow-hidden rounded-[20px] border border-[#E5E2D9] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03),0_28px_70px_-32px_rgba(15,23,42,0.14)] print:rounded-none print:border-0 print:shadow-none">
          {/* Top Accent Rule */}
          <div className="h-1 w-full bg-gradient-to-r from-[#111827] via-[#1D4ED8] to-[#3B82F6]" />

          {/* ================= COVER & MASTHEAD ================= */}
          <div className="p-7 sm:p-11 print:p-6">
            {/* Publication Masthead */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#EAE7DF] pb-5">
              <div>
                <div className="text-[13px] font-semibold tracking-tight text-[#111827]">
                  {wl.brand_name || "星枢智搜 · GEO 增长实验室"}
                </div>
                <div className="mt-0.5 text-[12px] text-[#78716C]">
                  {wl.slogan || "AI 搜索时代品牌可见度与自然推荐份额诊断白皮书"}
                </div>
              </div>
              <div className="flex items-center gap-3 font-mono text-[11.5px] text-[#78716C] tabular-nums">
                <span className="rounded-md bg-[#F5F4EF] px-2 py-0.5 text-[#44403C]">
                  REPORT #{String(report.id).padStart(3, "0")}
                </span>
                <span>{formatDateCN(report.created_at)}</span>
              </div>
            </div>

            {/* Asymmetric Hero Split */}
            <div className="mt-8 grid gap-8 md:grid-cols-12 md:items-center">
              <div className="md:col-span-7">
                <div className="flex flex-wrap items-center gap-2 text-[12px]">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EFF6FF] px-3 py-1 font-medium text-[#1D4ED8]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#1D4ED8]" />
                    {report.industry}
                  </span>
                  <span className="rounded-full border border-[#E6E3DA] bg-[#FAF9F6] px-2.5 py-1 text-[#57534E]">
                    {report.region === "global" ? "海外 AI 生态" : "国内主流 AI 生态"}
                  </span>
                  {rd.is_demo && (
                    <span className="rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1 text-[#B45309]">
                      演示样本
                    </span>
                  )}
                </div>

                <h1 className="font-editorial mt-4 text-[34px] font-bold leading-[1.15] tracking-[-0.02em] text-[#111827] sm:text-[42px]">
                  {report.prospect_brand}
                </h1>

                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <a
                    href={hrefDomain}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E3DA] bg-[#FAF9F6] px-3 py-1 font-mono text-[12.5px] text-[#374151] transition hover:border-[#1D4ED8]/40 hover:text-[#1D4ED8]"
                  >
                    <Globe className="h-3.5 w-3.5 text-[#78716C]" />
                    <span>{cleanDomain}</span>
                    <ArrowUpRight className="h-3.5 w-3.5 text-[#9CA3AF]" />
                  </a>
                </div>

                <p className="mt-5 text-[14px] leading-[1.75] text-[#4B5563]">
                  本次诊断面向{" "}
                  <span className="font-medium text-[#111827]">
                    {providerShortNames.length > 0
                      ? providerShortNames.join("、")
                      : "DeepSeek、豆包、通义千问、腾讯混元"}
                  </span>{" "}
                  发起{" "}
                  <strong className="font-semibold text-[#111827] tabular-nums">
                    {totalProbes} 次
                  </strong>{" "}
                  真实买家提问实测（区分不含品牌名的自然选型与直接品牌核验），并结合官网全站 SEO 与 AI 爬虫可读性深度体检，输出可落地的 30 天增长方案。
                </p>
              </div>

              {/* Refined Executive Score Matrix */}
              <div className="md:col-span-5">
                <div className="rounded-2xl border border-[#E6E3DA] bg-[#FAF9F6] p-6">
                  <div className="flex items-center gap-5">
                    <EditorialScoreRing score={report.overall_score} size={102} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] font-medium text-[#78716C]">综合健康指数</div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[12px] font-semibold ${overallTier.badgeClass}`}
                        >
                          {overallTier.label}
                        </span>
                      </div>
                      <p className="mt-2 text-[11.5px] leading-relaxed text-[#78716C]">
                        按 AI 推荐 55% + AI 友好 25% + SEO 20% 加权核定
                      </p>
                    </div>
                  </div>

                  <div className="mt-5 grid grid-cols-3 divide-x divide-[#E6E3DA] border-t border-[#E6E3DA] pt-4 text-center">
                    <div className="px-2">
                      <div className="text-[11.5px] text-[#78716C]">AI 推荐分</div>
                      <div
                        className={`mt-1 font-mono text-[20px] font-semibold tabular-nums ${
                          (report.geo_score || 0) >= 50
                            ? "text-[#047857]"
                            : (report.geo_score || 0) > 0
                            ? "text-[#B45309]"
                            : "text-[#B91C1C]"
                        }`}
                      >
                        {report.geo_score ?? 0}
                      </div>
                    </div>
                    <div className="px-2">
                      <div className="text-[11.5px] text-[#78716C]">官网 SEO</div>
                      <div className="mt-1 font-mono text-[20px] font-semibold text-[#111827] tabular-nums">
                        {report.seo_score ?? 0}
                      </div>
                    </div>
                    <div className="px-2">
                      <div className="text-[11.5px] text-[#78716C]">AI 友好度</div>
                      <div className="mt-1 font-mono text-[20px] font-semibold text-[#111827] tabular-nums">
                        {aiSiteScore}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Executive Verdict Callout */}
            <div
              className={`mt-7 rounded-xl border-l-[3px] px-5 py-4 ${
                (report.visibility_rate || 0) >= 30
                  ? "border-l-[#059669] bg-[#ECFDF5]/60 border border-[#D1FAE5]"
                  : "border-l-[#D97706] bg-[#FFFBEB]/75 border border-[#FDE68A]/80"
              }`}
            >
              <div className="flex items-start gap-3">
                {(report.visibility_rate || 0) >= 30 ? (
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#059669]" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                )}
                <div>
                  <div className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[#92400E]">
                    核心诊断结论
                  </div>
                  <p className="mt-1 text-[14px] leading-[1.7] text-[#1F2937]">
                    {rd.executive_headline}
                  </p>
                </div>
              </div>
            </div>

            {/* 4-Column Honest KPI Ledger */}
            <div className="mt-6 grid grid-cols-2 divide-y divide-[#EAE7DF] rounded-xl border border-[#EAE7DF] bg-[#FCFCFA] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
              <div className="p-4">
                <div className="text-[12px] text-[#78716C]">自然推荐率</div>
                <div className="mt-1.5 flex items-baseline gap-1.5">
                  <span className="font-mono text-[22px] font-semibold text-[#111827] tabular-nums">
                    {report.visibility_rate ?? 0}%
                  </span>
                </div>
                <div className="mt-1 text-[11.5px] text-[#78716C] tabular-nums">
                  自然提问命中 {organicMentions} / {organicProbes} 次
                </div>
              </div>

              <div className="p-4">
                <div className="text-[12px] text-[#78716C]">品牌认知准确率</div>
                <div className="mt-1.5 flex items-baseline gap-1.5">
                  <span className="font-mono text-[22px] font-semibold text-[#111827] tabular-nums">
                    {brandRecogRate !== null && brandRecogRate !== undefined
                      ? `${brandRecogRate}%`
                      : "--"}
                  </span>
                </div>
                <div className="mt-1 text-[11.5px] text-[#78716C] tabular-nums">
                  {brandedProbes > 0
                    ? `直接问品牌核验 ${brandedVerified} / ${brandedProbes}`
                    : "本次未含品牌直问"}
                </div>
              </div>

              <div className="p-4">
                <div className="text-[12px] text-[#78716C]">AI 认知偏差 / 盲区</div>
                <div className="mt-1.5 flex items-baseline gap-1.5">
                  <span
                    className={`font-mono text-[22px] font-semibold tabular-nums ${
                      confusionCount > 0
                        ? "text-[#B91C1C]"
                        : unknownCount > 0
                        ? "text-[#B45309]"
                        : "text-[#047857]"
                    }`}
                  >
                    {confusionCount > 0
                      ? `${confusionCount} 次`
                      : unknownCount > 0
                      ? `${unknownCount} 次`
                      : "0 次"}
                  </span>
                </div>
                <div className="mt-1 text-[11.5px] text-[#78716C]">
                  {confusionCount > 0
                    ? "出现同名混淆或幻觉"
                    : unknownCount > 0
                    ? "AI 暂无可核实资料"
                    : "未检出明显误判"}
                </div>
              </div>

              <div className="p-4">
                <div className="text-[12px] text-[#78716C]">官网基建体检</div>
                <div className="mt-1.5 flex items-baseline gap-1.5">
                  <span className="font-mono text-[22px] font-semibold text-[#047857] tabular-nums">
                    {passChecks}/{seoChecks.length || 0}
                  </span>
                </div>
                <div className="mt-1 text-[11.5px] text-[#78716C]">
                  {failChecks > 0
                    ? `${failChecks} 项严重待修复`
                    : warnChecks > 0
                    ? `${warnChecks} 项可进一步优化`
                    : "SEO 与 AI 爬虫全部达标"}
                </div>
              </div>
            </div>
          </div>

          {/* ================= BODY SECTIONS ================= */}
          <div className="divide-y divide-[#EAE7DF] border-t border-[#EAE7DF]">
            {/* SECTION 01: Competitor Share of Voice */}
            <section className="print-break-avoid p-7 sm:p-11 print:p-6">
              <SectionHeading
                num="01"
                title="同赛道真实品牌 AI 推荐份额对比"
                subtitle={`当潜在用户在主流 AI 中提出不含品牌名的「${report.industry}」选型问题时，各产品实际进入推荐答案的频率。`}
                badge={
                  rd.competitors_auto_discovered
                    ? "已从 AI 实测回答自动识别真实参照品牌"
                    : "基于自然选型实测统计"
                }
              />

              <div className="mt-6 space-y-3">
                {compBoard.map((item: any, idx: number) => {
                  const pct = Number(item.rate) || 0;
                  const barWidth = pct > 0 ? Math.max(4, Math.min(100, Math.round((pct / maxCompRate) * 100))) : 0;
                  return (
                    <div
                      key={`${item.name}-${idx}`}
                      className={`rounded-xl px-4 py-3.5 transition ${
                        item.is_self
                          ? "border border-[#BFDBFE] bg-[#EFF6FF]/65"
                          : "border border-transparent bg-[#FAF9F6]/70"
                      }`}
                    >
                      <div className="mb-2 flex items-center justify-between gap-4">
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`font-mono text-[12px] font-semibold tabular-nums ${
                              item.is_self ? "text-[#1D4ED8]" : "text-[#9CA3AF]"
                            }`}
                          >
                            {String(idx + 1).padStart(2, "0")}
                          </span>
                          <span
                            className={`truncate text-[14.5px] ${
                              item.is_self
                                ? "font-semibold text-[#111827]"
                                : "font-medium text-[#374151]"
                            }`}
                          >
                            {item.name}
                          </span>
                          {item.is_self && (
                            <span className="shrink-0 rounded-md bg-[#1D4ED8] px-2 py-0.5 text-[11px] font-medium text-white">
                              贵司当前位置
                            </span>
                          )}
                        </div>

                        <div className="shrink-0 text-right tabular-nums">
                          <span
                            className={`font-mono text-[15px] font-semibold ${
                              item.is_self ? "text-[#1D4ED8]" : "text-[#111827]"
                            }`}
                          >
                            {pct}%
                          </span>
                          <span className="ml-2.5 text-[12px] text-[#78716C]">
                            推荐 {item.mentions} 次
                          </span>
                        </div>
                      </div>

                      <div className="h-2 w-full overflow-hidden rounded-full bg-[#E8E5DC]">
                        {barWidth > 0 && (
                          <div
                            className={`h-full rounded-full ${
                              item.is_self
                                ? "bg-gradient-to-r from-[#1D4ED8] to-[#3B82F6]"
                                : "bg-[#374151]"
                            }`}
                            style={{ width: `${barWidth}%` }}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* SECTION 02: Engine Breakdown & Citation Sources */}
            <section className="print-break-avoid p-7 sm:p-11 print:p-6">
              <SectionHeading
                num="02"
                title="各主流 AI 引擎表现与引用信源分布"
                subtitle="不同大模型依赖的联网索引渠道与内容权重差异明显，拆解平台表现有助于精准投放信源。"
              />

              <div className="mt-6 grid gap-8 md:grid-cols-12">
                {/* Engine Table */}
                <div className="md:col-span-7">
                  <div className="text-[12.5px] font-semibold uppercase tracking-[0.05em] text-[#78716C]">
                    主流 AI 平台自然推荐率
                  </div>
                  <div className="mt-3 divide-y divide-[#EAE7DF] rounded-xl border border-[#EAE7DF] bg-[#FCFCFA]">
                    {provBoard.map((p: any) => {
                      const oTotal = p.organic_total ?? p.total ?? 0;
                      const oMentions = p.organic_mentions ?? p.mentions ?? 0;
                      const vRate = Number(p.visibility_rate) || 0;
                      const pConf = p.confusion_count ?? 0;
                      return (
                        <div key={p.provider_key} className="px-4 py-3.5">
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="truncate text-[14px] font-medium text-[#111827]">
                                {p.provider_name}
                              </div>
                              <div className="mt-0.5 flex items-center gap-2 text-[12px] text-[#78716C] tabular-nums">
                                <span>
                                  自然命中 {oMentions} / {oTotal}
                                </span>
                                {pConf > 0 && (
                                  <span className="rounded bg-[#FEF2F2] px-1.5 py-0.5 text-[11px] font-medium text-[#B91C1C]">
                                    混淆 {pConf} 次
                                  </span>
                                )}
                              </div>
                            </div>
                            <span
                              className={`font-mono text-[16px] font-semibold tabular-nums ${
                                vRate >= 30
                                  ? "text-[#047857]"
                                  : vRate > 0
                                  ? "text-[#1D4ED8]"
                                  : "text-[#6B7280]"
                              }`}
                            >
                              {vRate}%
                            </span>
                          </div>
                          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#EAE7DF]">
                            {vRate > 0 && (
                              <div
                                className="h-full rounded-full bg-[#1D4ED8]"
                                style={{ width: `${Math.max(4, Math.min(100, vRate))}%` }}
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Citation Sources */}
                <div className="md:col-span-5">
                  <div className="text-[12.5px] font-semibold uppercase tracking-[0.05em] text-[#78716C]">
                    AI 高频参考信源类型
                  </div>
                  <div className="mt-3 rounded-xl border border-[#EAE7DF] bg-[#FAF9F6] p-5">
                    {citations.length > 0 ? (
                      <div className="space-y-4">
                        {citations.map((c: any, idx: number) => {
                          const maxV = Math.max(...citations.map((x: any) => x.value), 1);
                          const pct = Math.round((c.value / maxV) * 100);
                          return (
                            <div key={c.name}>
                              <div className="mb-1.5 flex items-center justify-between text-[13px]">
                                <span className="font-medium text-[#1F2937]">{c.name}</span>
                                <span className="font-mono text-[12px] text-[#6B7280] tabular-nums">
                                  {c.value} 次
                                </span>
                              </div>
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E5E2D9]">
                                <div
                                  className={`h-full rounded-full ${
                                    idx === 0 ? "bg-[#1D4ED8]" : "bg-[#64748B]"
                                  }`}
                                  style={{ width: `${Math.max(6, pct)}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="py-3">
                        <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#111827]">
                          <BookOpen className="h-4 w-4 text-[#1D4ED8]" />
                          <span>本次探测未附带可核实外链</span>
                        </div>
                        <p className="mt-2 text-[12.5px] leading-[1.7] text-[#6B7280]">
                          主流模型在本轮提问中主要依据内置训练语料作答。建议优先布局{" "}
                          <strong className="font-medium text-[#374151]">
                            知乎深度问答、微信公众号、小红书实测笔记与百家号
                          </strong>
                          ，提升联网检索时的外部引用命中率。
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </section>

            {/* SECTION 03: AI Answer Evidences */}
            <section className="p-7 sm:p-11 print:p-6">
              <SectionHeading
                num="03"
                title="AI 真实回答抽样证据"
                subtitle="以下为向主流大模型发起真实提问后返回的原话节选与事实核验结论。"
                badge={`抽样展示 ${Math.min(evidences.length, 4)} 条`}
              />

              <div className="mt-6 space-y-4">
                {evidences.slice(0, 4).map((ev: any, idx: number) => {
                  const badge = getVerificationBadge(ev);
                  const cleaned = cleanDisplayAnswer(ev.raw_answer || "");
                  const isLong = cleaned.length > 320;
                  const isExpanded = Boolean(expandedEv[idx]);
                  const shownText = isExpanded || !isLong ? cleaned : truncateSafeMarkdown(cleaned, 320);

                  return (
                    <div
                      key={idx}
                      className="print-break-avoid overflow-hidden rounded-xl border border-[#EAE7DF] bg-white"
                    >
                      {/* Transcript Header */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAE7DF] bg-[#FAF9F6] px-5 py-3">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="shrink-0 rounded border border-[#E6E3DA] bg-white px-2 py-0.5 text-[11px] font-medium text-[#57534E]">
                            {ev.is_branded_query ? "品牌体检" : "自然选型"}
                          </span>
                          <span className="text-[13.5px] font-semibold text-[#111827]">
                            {ev.question}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="text-[12px] text-[#78716C]">
                            {String(ev.provider_name || "").split("（")[0].trim()}
                          </span>
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                        </div>
                      </div>

                      {/* Transcript Body */}
                      <div className="px-5 py-4">
                        <div className="border-l-2 border-[#D6D3CB] pl-4 text-[13px] leading-[1.8] text-[#374151] whitespace-pre-line">
                          {renderInlineMarkdown(shownText)}
                        </div>

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#F3F1EB] pt-3">
                          <div className="text-[12px] text-[#6B7280]">
                            <span className="font-medium text-[#374151]">核验判因：</span>
                            {ev.judge_reason || "已完成事实核验。"}
                          </div>
                          {isLong && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedEv((prev) => ({ ...prev, [idx]: !prev[idx] }))
                              }
                              className="no-print inline-flex items-center gap-1 text-[12px] font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                            >
                              {isExpanded ? (
                                <>
                                  <span>收起全文</span>
                                  <ChevronUp className="h-3.5 w-3.5" />
                                </>
                              ) : (
                                <>
                                  <span>展开完整回答</span>
                                  <ChevronDown className="h-3.5 w-3.5" />
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* SECTION 04: Website SEO & AI Readiness */}
            <section className="print-break-avoid p-7 sm:p-11 print:p-6">
              <SectionHeading
                num="04"
                title="官网 SEO 与 AI 爬虫友好度体检"
                subtitle={rd.summary_plain || "逐项检查网站可访问性、结构化标记与大模型爬虫可读性。"}
                badge={`通过 ${passChecks} / ${seoChecks.length}`}
              />

              <div className="mt-6 grid gap-3.5 sm:grid-cols-2">
                {seoChecks.map((chk: any, idx: number) => {
                  const isPass = chk.status === "pass";
                  const isWarn = chk.status === "warn";
                  return (
                    <div
                      key={idx}
                      className={`rounded-xl border p-4 ${
                        isPass
                          ? "border-[#EAE7DF] bg-[#FCFCFA]"
                          : isWarn
                          ? "border-[#FDE68A] bg-[#FFFBEB]/50"
                          : "border-[#FECACA] bg-[#FEF2F2]/50"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5">
                          {isPass ? (
                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#059669]" />
                          ) : isWarn ? (
                            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                          ) : (
                            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
                          )}
                          <div className="text-[13.5px] font-semibold leading-snug text-[#111827]">
                            {chk.title}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                            chk.category === "geo"
                              ? "bg-[#EFF6FF] text-[#1D4ED8]"
                              : "bg-[#F3F1EB] text-[#57534E]"
                          }`}
                        >
                          {chk.category === "geo" ? "AI 专项" : "SEO"}
                        </span>
                      </div>

                      <p className="mt-2 pl-6 text-[12.5px] leading-[1.65] text-[#6B7280]">
                        {chk.plain_explanation}
                      </p>

                      {!isPass && chk.how_to_fix && (
                        <div className="mt-2.5 ml-6 rounded-lg bg-white/80 px-3 py-2 text-[12px] leading-relaxed text-[#374151] border border-[#E6E3DA]">
                          <span className="font-semibold text-[#1D4ED8]">修复建议：</span>
                          {chk.how_to_fix}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* SECTION 05: 30-Day Roadmap */}
            <section className="print-break-avoid p-7 sm:p-11 print:p-6">
              <SectionHeading
                num="05"
                title="30 天 SEO + GEO 增长落地路线图"
                subtitle="结合当前官网健康度与 AI 推荐现状定制的四阶段执行计划。"
              />

              <div className="mt-6 grid gap-4 md:grid-cols-2">
                {roadmap.map((step: any, idx: number) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-[#EAE7DF] bg-[#FAF9F6] p-5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#1D4ED8]">
                        PHASE 0{idx + 1}
                      </span>
                      <Sparkles className="h-3.5 w-3.5 text-[#A8A29E]" />
                    </div>
                    <h3 className="mt-1.5 text-[15px] font-semibold text-[#111827]">
                      {step.week}
                    </h3>
                    <p className="mt-1 text-[12.5px] font-medium text-[#4B5563]">{step.goal}</p>
                    <ul className="mt-3.5 space-y-2 border-t border-[#EAE7DF] pt-3.5 text-[13px] leading-[1.65] text-[#374151]">
                      {(step.actions || []).map((a: string, i: number) => (
                        <li key={i} className="flex items-start gap-2.5">
                          <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#1D4ED8]/70" />
                          <span>{a}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* ================= EXECUTIVE WHITE-LABEL FOOTER ================= */}
          <footer className="print-break-avoid bg-[#141820] px-7 py-8 text-white sm:px-11 sm:py-9 print:px-6 print:py-7">
            <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
              <div>
                <div className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#93C5FD]">
                  EXCLUSIVE ADVISORY · 一对一落地支持
                </div>
                <div className="font-editorial mt-1.5 text-[22px] font-semibold tracking-tight text-white">
                  {wl.brand_name || "星枢智搜 · GEO 增长实验室"}
                </div>
                {wl.footer_note && (
                  <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-[#9CA3AF]">
                    {wl.footer_note}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap gap-2.5">
                {wl.contact_name && (
                  <div className="rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2.5">
                    <div className="text-[11px] text-[#9CA3AF]">对接顾问</div>
                    <div className="mt-0.5 text-[13.5px] font-medium text-white">
                      {wl.contact_name}
                    </div>
                  </div>
                )}
                {wl.contact_wechat && (
                  <div className="rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2.5">
                    <div className="flex items-center gap-1 text-[11px] text-[#9CA3AF]">
                      <MessageCircle className="h-3 w-3" /> 微信
                    </div>
                    <div className="mt-0.5 font-mono text-[13.5px] font-medium text-white tabular-nums">
                      {wl.contact_wechat}
                    </div>
                  </div>
                )}
                {wl.contact_phone && (
                  <div className="rounded-xl bg-[#1D4ED8] px-4 py-2.5">
                    <div className="flex items-center gap-1 text-[11px] text-[#DBEAFE]">
                      <Phone className="h-3 w-3" /> 联系电话
                    </div>
                    <div className="mt-0.5 font-mono text-[13.5px] font-semibold text-white tabular-nums">
                      {wl.contact_phone}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </footer>
        </article>
      </main>
    </div>
  );
}

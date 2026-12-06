"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Sparkles } from "lucide-react";
import { apiFetch, setToken } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { LightRays } from "@/components/ui/LightRays";
import { PlasmaOrb } from "@/components/ui/PlasmaOrb";
import { BorderGlow } from "@/components/ui/BorderGlow";
import { TiltCard } from "@/components/ui/TiltCard";
import { ShimmerButton } from "@/components/ui/ShimmerButton";
import { ShinyText } from "@/components/ui/ShinyText";
import { AnimeStagger, KineticBar } from "@/components/ui/AnimeStagger";

const PREVIEW_BARS = [
  { name: "星枢云服（本品牌）", rate: 78, highlight: true },
  { name: "行业头部竞品 A", rate: 54, highlight: false },
  { name: "区域竞品 B", rate: 31, highlight: false },
];

export default function LoginPage() {
  const router = useRouter();
  const { refreshSession } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("admin@xingshu.cn");
  const [password, setPassword] = useState("admin123456");
  const [name, setName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const endpoint = mode === "login" ? "/auth/login" : "/auth/register";
      const body =
        mode === "login"
          ? { email, password }
          : { email, password, name: name || "运营负责人", company_name: companyName || "我的增长工作室" };
      const res = await apiFetch<{ access_token: string }>(
        endpoint,
        { method: "POST", body: JSON.stringify(body) },
        true
      );
      setToken(res.access_token);
      await refreshSession();
      router.replace("/");
    } catch (err: any) {
      setError(err.message || "登录失败，请检查账号和密码");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-[#05070D] text-slate-50 lg:flex-row">
      {/* MotionSites × React Bits Volumetric LightRays Backdrop */}
      <LightRays
        raysOrigin="top-center"
        raysColor="#38BDF8"
        raysSpeed={0.7}
        lightSpread={0.95}
        rayLength={1.6}
        mouseInfluence={0.08}
        className="opacity-70"
      />
      <div className="pointer-events-none absolute inset-0 bg-dot-grid opacity-20" aria-hidden="true" />

      {/* Left Cinematic Brand & Live 3D Telemetry Stage */}
      <div className="relative z-10 flex flex-1 flex-col justify-between p-8 sm:p-12 lg:p-16">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-sky-400 via-blue-500 to-indigo-600 shadow-[0_0_22px_-2px_rgba(56,189,248,0.75)] ring-1 ring-inset ring-white/30">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M12 3.6L14.2 9.8L20.4 12L14.2 14.2L12 20.4L9.8 14.2L3.6 12L9.8 9.8L12 3.6Z"
                fill="#FFFFFF"
              />
            </svg>
          </span>
          <span className="text-[16px] font-semibold tracking-tight text-white">星枢 GEO</span>
        </div>

        <AnimeStagger className="relative my-10 max-w-xl" staggerMs={75}>
          {/* Interactive 3D Liquid Plasma Orb floating behind telemetry */}
          <div
            className="pointer-events-none absolute -right-20 top-12 hidden h-[340px] w-[340px] opacity-65 xl:block"
            aria-hidden="true"
          >
            <PlasmaOrb hue={18} hoverIntensity={0.28} backgroundColor="#05070D" />
          </div>

          <div
            data-stagger
            className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-[12px] backdrop-blur-md"
          >
            <span className="relative flex h-2 w-2">
              <span className="beacon-ring absolute inline-flex h-full w-full rounded-full bg-sky-400" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-sky-400" />
            </span>
            <ShinyText text="生成式引擎优化 · 实时品牌可见度系统" className="font-medium" />
          </div>

          <h1
            data-stagger
            className="mt-6 text-4xl font-semibold leading-[1.12] tracking-[-0.03em] text-white sm:text-5xl"
          >
            让各大 AI 引擎，主动把你推为
            <span className="bg-gradient-to-r from-sky-300 via-blue-400 to-cyan-200 bg-clip-text text-transparent">
              第一选择
            </span>
            。
          </h1>

          <p data-stagger className="mt-5 max-w-lg text-[15px] leading-relaxed text-slate-400">
            覆盖 DeepSeek、豆包、通义千问与腾讯混元，监测品牌推荐率、逆向拆解竞品引文，三分钟产出高转化客户诊断报告。
          </p>

          {/* 3D Tilted BorderGlow Live Telemetry Card */}
          <div data-stagger className="mt-10 max-w-lg">
            <TiltCard maxTilt={4}>
              <BorderGlow
                animated
                borderRadius={20}
                backgroundColor="rgba(10, 15, 28, 0.84)"
                glowIntensity={0.95}
                className="shadow-[0_24px_60px_-20px_rgba(0,0,0,0.85)]"
              >
                <div className="p-6">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="flex items-center gap-2 font-medium text-slate-200">
                      <Sparkles className="h-3.5 w-3.5 text-sky-400" />
                      AI 推荐份额对比示例
                    </span>
                    <span className="font-mono text-[11.5px] tabular-nums text-sky-400/90">
                      5 大国内主流引擎
                    </span>
                  </div>

                  <div className="mt-5 space-y-4">
                    {PREVIEW_BARS.map((bar, idx) => (
                      <div key={bar.name}>
                        <div className="mb-1.5 flex items-center justify-between text-[13px]">
                          <span className={bar.highlight ? "font-semibold text-white" : "text-slate-400"}>
                            {bar.name}
                          </span>
                          <span
                            className={`tabular-nums font-semibold ${
                              bar.highlight ? "text-sky-400" : "text-slate-500"
                            }`}
                          >
                            {bar.rate}%
                          </span>
                        </div>
                        <KineticBar
                          percent={bar.rate}
                          highlight={bar.highlight}
                          delayMs={260 + idx * 140}
                          heightClass="h-1.5"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </BorderGlow>
            </TiltCard>
          </div>
        </AnimeStagger>

        <div className="flex items-center gap-4 text-[12.5px] text-slate-500">
          <span>多租户 SEO + GEO 商业增长工作台</span>
          <span className="text-slate-700">·</span>
          <span>支持自建站自动发布与白标地推报告</span>
        </div>
      </div>

      {/* Right Frosted Obsidian Auth Vault */}
      <div className="relative z-10 flex w-full items-center justify-center border-t border-white/[0.08] bg-[#090D16]/85 p-8 backdrop-blur-2xl sm:p-12 lg:w-[490px] lg:border-l lg:border-t-0">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-sky-400/50 to-transparent"
        />

        <div className="w-full max-w-[365px]">
          <h2 className="text-2xl font-semibold tracking-tight text-white">
            {mode === "login" ? "进入工作台" : "创建企业工作台"}
          </h2>
          <p className="mt-2 text-sm text-slate-400">
            {mode === "login" ? "已预置示范账号，一键登录即可体验完整链路。" : "注册后自动生成独立站点与引擎配置。"}
          </p>

          <div className="mt-6 grid grid-cols-2 rounded-xl border border-white/[0.09] bg-white/[0.03] p-1">
            <button
              type="button"
              onClick={() => setMode("login")}
              className={`rounded-lg py-2 text-[13px] font-medium cursor-pointer ${
                mode === "login"
                  ? "bg-gradient-to-b from-slate-700/90 to-slate-800/95 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
                  : "text-slate-400 hover:text-white"
              }`}
              style={{ transition: "background-color 150ms ease, color 150ms ease" }}
            >
              账号登录
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("register");
                setEmail("");
                setPassword("");
              }}
              className={`rounded-lg py-2 text-[13px] font-medium cursor-pointer ${
                mode === "register"
                  ? "bg-gradient-to-b from-slate-700/90 to-slate-800/95 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
                  : "text-slate-400 hover:text-white"
              }`}
              style={{ transition: "background-color 150ms ease, color 150ms ease" }}
            >
              新租户注册
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === "register" && (
              <>
                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-slate-300">
                    公司或工作室名称
                  </label>
                  <input
                    required
                    placeholder="例如：星辰数字营销"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.10] bg-white/[0.04] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/20"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-slate-300">你的称呼</label>
                  <input
                    required
                    placeholder="例如：张经理"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.10] bg-white/[0.04] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/20"
                  />
                </div>
              </>
            )}

            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-slate-300">邮箱</label>
              <input
                type="email"
                required
                placeholder="admin@xingshu.cn"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl border border-white/[0.10] bg-white/[0.04] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/20"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-slate-300">密码</label>
              <input
                type="password"
                required
                placeholder="至少 6 位密码"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-white/[0.10] bg-white/[0.04] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/20"
              />
            </div>

            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-[13px] text-rose-300">
                {error}
              </div>
            )}

            <div className="pt-2">
              <ShimmerButton type="submit" disabled={submitting} size="lg" className="w-full">
                <span>{submitting ? "正在进入..." : mode === "login" ? "立即登录" : "创建并进入"}</span>
                <ArrowRight className="h-4 w-4 text-sky-400" />
              </ShimmerButton>
            </div>
          </form>

          {mode === "login" && (
            <div className="mt-6 rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3 text-[12.5px] text-slate-400">
              示范账号：<span className="font-mono text-slate-200">admin@xingshu.cn</span> /{" "}
              <span className="font-mono text-slate-200">admin123456</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

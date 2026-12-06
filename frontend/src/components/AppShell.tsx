"use client";

import React, { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  FileBarChart2,
  Radar,
  ShieldCheck,
  PenTool,
  Share2,
  Settings,
  LogOut,
  ChevronsUpDown,
  Bot,
  Search,
  Menu,
  X,
  Plus,
  Check,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { CommandPalette } from "@/components/ui/CommandPalette";
import { GlobalTaskDock } from "@/components/GlobalTaskDock";
import { ShimmerButton } from "@/components/ui/ShimmerButton";
import { ThemeTogglePill } from "@/components/ui/ThemeTogglePill";

const NAV_PRIMARY = [
  { href: "/", label: "总览", icon: LayoutDashboard },
  { href: "/diagnosis", label: "客户报告", icon: FileBarChart2 },
  { href: "/autopilot", label: "自动托管", icon: Bot },
  { href: "/geo", label: "AI 雷达", icon: Radar },
  { href: "/seo", label: "网站体检", icon: ShieldCheck },
];

const NAV_SECONDARY = [
  { href: "/content", label: "内容工厂", icon: PenTool },
  { href: "/citations", label: "外部信源", icon: Share2 },
  { href: "/settings", label: "系统设置", icon: Settings },
];

const ALL_NAV = [...NAV_PRIMARY, ...NAV_SECONDARY];

function BrandMark() {
  return (
    <span className="relative inline-flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-sky-400 via-blue-500 to-indigo-600 shadow-[0_0_18px_-2px_rgba(56,189,248,0.65)] ring-1 ring-inset ring-white/30">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M12 3.6L14.2 9.8L20.4 12L14.2 14.2L12 20.4L9.8 14.2L3.6 12L9.8 9.8L12 3.6Z"
          fill="#FFFFFF"
        />
      </svg>
    </span>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { loading, user, tenant, projects, activeProject, setActiveProjectId, logout } = useAuth();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [siteMenuOpen, setSiteMenuOpen] = useState(false);
  const siteMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (siteMenuRef.current && !siteMenuRef.current.contains(e.target as Node)) {
        setSiteMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  useEffect(() => {
    if (!loading && !user) {
      router.replace("/login");
    }
  }, [loading, user, router]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-shell">
        <div className="flex items-center gap-3 text-sm text-ink-muted">
          <div className="h-4 w-4 animate-spin rounded-full border-2 border-hairline-strong border-t-accent" />
          <span>正在点亮星枢工作台...</span>
        </div>
      </div>
    );
  }

  if (!user) return null;

  const q = tenant?.quotas;
  const probePct = q
    ? Math.min(100, Math.round((q.used_probes_month / (q.monthly_probe_quota || 1)) * 100))
    : 0;
  const currentNav = ALL_NAV.find((n) => (n.href === "/" ? pathname === "/" : pathname.startsWith(n.href)));

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between px-3 py-4">
      <div>
        {/* Brand Wordmark */}
        <div className="flex items-center justify-between px-2 pb-4">
          <Link href="/" className="group flex items-center gap-2.5">
            <BrandMark />
            <div className="flex items-baseline gap-1.5">
              <span className="text-[15px] font-semibold tracking-tight text-ink">星枢</span>
              <span className="font-mono text-[11px] font-semibold tracking-wider text-accent">GEO</span>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="关闭导航"
            className="rounded-lg p-1 text-ink-subtle hover:text-ink lg:hidden cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tactile Obsidian Site Switcher */}
        <div className="mb-3 px-1" ref={siteMenuRef}>
          <div className="relative">
            <button
              type="button"
              onClick={() => setSiteMenuOpen((v) => !v)}
              aria-label="切换操作站点"
              aria-expanded={siteMenuOpen}
              className="flex w-full items-center justify-between gap-2 rounded-xl border border-hairline bg-canvas/85 px-3 py-2 text-left text-[13px] font-medium text-ink shadow-soft hover:border-accent/40 cursor-pointer"
              style={{ transition: "border-color 160ms ease, box-shadow 160ms ease" }}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="h-2 w-2 shrink-0 rounded-full bg-accent shadow-[0_0_8px_rgba(56,189,248,0.8)]" />
                <span className="truncate">{activeProject?.brand_name || "选择站点"}</span>
              </span>
              <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
            </button>

            {siteMenuOpen && (
              <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 rounded-xl border border-hairline-strong bg-canvas/95 p-1.5 shadow-pop backdrop-blur-xl">
                {projects.map((p) => {
                  const selected = activeProject?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setActiveProjectId(p.id);
                        setSiteMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left cursor-pointer ${
                        selected ? "bg-subtle text-ink" : "text-ink-muted hover:bg-subtle/60 hover:text-ink"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium">{p.brand_name}</div>
                        <div className="truncate text-[11px] text-ink-subtle">
                          {p.domain.replace(/^https?:\/\//, "")}
                        </div>
                      </div>
                      {selected && <Check className="h-3.5 w-3.5 shrink-0 text-accent" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Command Palette Trigger */}
        <div className="mb-5 px-1">
          <button
            type="button"
            onClick={() => setCmdOpen(true)}
            className="flex w-full items-center justify-between rounded-xl border border-hairline bg-subtle/60 px-3 py-1.5 text-[12.5px] text-ink-subtle hover:border-hairline-strong hover:text-ink cursor-pointer"
            style={{ transition: "border-color 150ms ease, color 150ms ease" }}
          >
            <span className="flex items-center gap-2">
              <Search className="h-3.5 w-3.5" />
              <span>快捷命令</span>
            </span>
            <kbd className="rounded border border-hairline bg-canvas/70 px-1.5 py-0.5 font-mono text-[10px] text-ink-subtle">
              Ctrl K
            </kbd>
          </button>
        </div>

        {/* Primary Nav with Optical Active Rail */}
        <nav className="space-y-0.5" aria-label="主导航">
          <div className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wide text-ink-subtle">核心工作</div>
          {NAV_PRIMARY.map((item) => {
            const Icon = item.icon;
            const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`relative flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] font-medium ${
                  active
                    ? "bg-elevated/90 text-ink shadow-soft ring-1 ring-hairline"
                    : "text-ink-muted hover:bg-subtle/60 hover:text-ink"
                }`}
                style={{ transition: "background-color 150ms ease, color 150ms ease" }}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-accent shadow-[0_0_12px_rgba(56,189,248,0.95)]"
                  />
                )}
                <Icon className={`h-4 w-4 shrink-0 ${active ? "text-accent" : "text-ink-subtle"}`} />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}

          <div className="px-2.5 pb-1.5 pt-5 text-[11px] font-medium tracking-wide text-ink-subtle">内容与配置</div>
          {NAV_SECONDARY.map((item) => {
            const Icon = item.icon;
            const active = pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`relative flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] font-medium ${
                  active
                    ? "bg-elevated/90 text-ink shadow-soft ring-1 ring-hairline"
                    : "text-ink-muted hover:bg-subtle/60 hover:text-ink"
                }`}
                style={{ transition: "background-color 150ms ease, color 150ms ease" }}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-accent shadow-[0_0_12px_rgba(56,189,248,0.95)]"
                  />
                )}
                <Icon className={`h-4 w-4 shrink-0 ${active ? "text-accent" : "text-ink-subtle"}`} />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Tactile Footer: Luminous Quota + Uiverse Theme Pill + Account */}
      <div className="space-y-3 pt-4">
        <div className="panel-subtle px-3 py-2.5">
          <div className="flex items-center justify-between text-[12px]">
            <span className="font-medium text-ink">{tenant?.plan_name || "工作台"}</span>
            <span className="tabular-nums text-ink-subtle">
              {q?.used_probes_month || 0}/{q?.monthly_probe_quota || 0}
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-canvas/80 ring-1 ring-inset ring-hairline">
            <div
              className="h-full rounded-full bg-gradient-to-r from-blue-600 to-sky-400 shadow-[0_0_10px_rgba(56,189,248,0.65)]"
              style={{ width: `${Math.max(4, probePct)}%`, transition: "width 400ms ease" }}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 px-1">
          <div className="min-w-0">
            <div className="truncate text-[13px] font-medium text-ink">{user.name}</div>
            <div className="truncate text-[11px] text-ink-subtle">{user.email}</div>
          </div>
          <div className="flex items-center gap-1.5">
            <ThemeTogglePill />
            <button
              type="button"
              onClick={logout}
              title="退出登录"
              aria-label="退出登录"
              className="rounded-lg p-1.5 text-ink-muted hover:bg-subtle hover:text-ink cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-shell text-ink">
      {/* Desktop Slim Quiet Obsidian Sidebar */}
      <aside className="sticky top-0 hidden h-screen w-[240px] shrink-0 lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/55 backdrop-blur-sm"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 h-full w-[260px] bg-shell shadow-pop border-r border-hairline">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Floating Inset Glass Workspace Sheet */}
      <div className="flex min-w-0 flex-1 p-0 lg:py-2.5 lg:pr-2.5">
        <div className="sheet-atmosphere flex min-h-screen w-full flex-col bg-canvas lg:min-h-[calc(100vh-20px)] lg:rounded-sheet lg:border lg:border-hairline lg:shadow-sheet">
          {/* Minimalist Frosted Topbar */}
          <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-hairline bg-canvas/80 px-5 backdrop-blur-xl lg:rounded-t-sheet lg:px-8">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="打开导航"
                className="rounded-lg p-1.5 text-ink-muted hover:bg-subtle hover:text-ink lg:hidden cursor-pointer"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="flex items-center gap-2 text-[13.5px] min-w-0">
                <span className="font-semibold text-ink">{currentNav?.label || "工作台"}</span>
                {activeProject && (
                  <>
                    <span className="text-hairline-strong">/</span>
                    <span className="truncate font-mono text-[12.5px] text-ink-muted">
                      {activeProject.domain.replace(/^https?:\/\//, "")}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {pathname !== "/diagnosis" && (
                <ShimmerButton href="/diagnosis?new=1">
                  <Plus className="h-3.5 w-3.5 text-sky-400" />
                  <span>客户报告</span>
                </ShimmerButton>
              )}
            </div>
          </header>

          {/* Breathable Main Content Canvas */}
          <main className="relative z-10 flex-1 px-5 py-7 lg:px-10 lg:py-9">
            <div className="mx-auto max-w-[1120px] animate-reveal">{children}</div>
          </main>
        </div>
      </div>

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
      <GlobalTaskDock />
    </div>
  );
}

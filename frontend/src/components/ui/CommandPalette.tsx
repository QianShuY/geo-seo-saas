"use client";

import React, { useEffect, useState, useMemo } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  Search,
  LayoutDashboard,
  FileBarChart2,
  Bot,
  Radar,
  ShieldCheck,
  PenTool,
  Share2,
  Settings,
  Globe,
  Sun,
  Moon,
  ArrowRight,
  Send,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useTheme } from "@/lib/theme-context";

const ROUTES = [
  { href: "/", label: "增长总览", group: "导航", icon: LayoutDashboard },
  { href: "/diagnosis", label: "客户体检报告", group: "导航", icon: FileBarChart2 },
  { href: "/autopilot", label: "AI 自动托管与竞品拆解", group: "导航", icon: Bot },
  { href: "/geo", label: "AI 可见度雷达", group: "导航", icon: Radar },
  { href: "/seo", label: "网站体检与 llms.txt", group: "导航", icon: ShieldCheck },
  { href: "/seo?tab=indexing", label: "搜索引擎收录直推（百度 / Bing / IndexNow）", group: "导航", icon: Send },
  { href: "/content", label: "内容工厂与发布", group: "导航", icon: PenTool },
  { href: "/citations", label: "外部高权重信源与平台直达", group: "导航", icon: Share2 },
  { href: "/settings", label: "引擎与系统设置", group: "导航", icon: Settings },
];

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const { projects, activeProject, setActiveProjectId } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [query, setQuery] = useState("");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const filteredRoutes = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ROUTES;
    return ROUTES.filter((r) => r.label.toLowerCase().includes(q) || r.href.includes(q));
  }, [query]);

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.brand_name.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.domain.toLowerCase().includes(q)
    );
  }, [query, projects]);

  if (!open || !mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] px-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="animate-reveal relative z-10 w-full max-w-lg overflow-hidden rounded-2xl border border-hairline-strong bg-canvas/95 shadow-pop backdrop-blur-2xl">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent/70 to-transparent"
        />
        <div className="flex items-center gap-3 border-b border-hairline px-4 py-3.5">
          <Search className="h-4 w-4 text-accent" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索页面、切换站点或快捷操作..."
            className="w-full bg-transparent text-sm text-ink placeholder:text-ink-subtle focus:outline-none"
          />
          <kbd className="rounded-md border border-hairline bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-subtle">
            ESC
          </kbd>
        </div>

        <div className="max-h-[360px] overflow-y-auto p-2">
          {filteredRoutes.length > 0 && (
            <div className="mb-2">
              <div className="px-2.5 py-1.5 text-[11px] font-medium text-ink-subtle">页面跳转</div>
              {filteredRoutes.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.href}
                    type="button"
                    onClick={() => {
                      router.push(item.href);
                      onClose();
                    }}
                    className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-sm text-ink hover:bg-subtle cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4 text-ink-muted" />
                      {item.label}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-ink-subtle" />
                  </button>
                );
              })}
            </div>
          )}

          {filteredProjects.length > 0 && (
            <div className="mb-2 border-t border-hairline pt-2">
              <div className="px-2.5 py-1.5 text-[11px] font-medium text-ink-subtle">切换操作站点</div>
              {filteredProjects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setActiveProjectId(p.id);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-sm text-ink hover:bg-subtle cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Globe className="h-4 w-4 shrink-0 text-ink-muted" />
                    <span className="truncate font-medium">{p.brand_name}</span>
                    <span className="truncate text-[13px] text-ink-subtle">
                      {p.domain.replace(/^https?:\/\//, "")}
                    </span>
                  </span>
                  {activeProject?.id === p.id && (
                    <span className="text-[12px] font-medium text-accent">当前</span>
                  )}
                </button>
              ))}
            </div>
          )}

          <div className="border-t border-hairline pt-2">
            <div className="px-2.5 py-1.5 text-[11px] font-medium text-ink-subtle">外观切换</div>
            <button
              type="button"
              onClick={() => {
                toggleTheme();
                onClose();
              }}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-sm text-ink hover:bg-subtle cursor-pointer"
            >
              <span className="flex items-center gap-2.5">
                {theme === "dark" ? (
                  <Sun className="h-4 w-4 text-amber-400" />
                ) : (
                  <Moon className="h-4 w-4 text-accent" />
                )}
                切换为{theme === "dark" ? "浅色光学模式" : "黑曜石暗夜模式"}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

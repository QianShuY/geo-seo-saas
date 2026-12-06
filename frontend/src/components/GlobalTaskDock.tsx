"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  Loader2,
  CheckCircle2,
  AlertCircle,
  X,
  ChevronDown,
  ChevronUp,
  ArrowRight,
} from "lucide-react";
import { useTasks } from "@/lib/task-context";

export function GlobalTaskDock() {
  const { dockVisibleJobs, runningJobs, dismissDockJob } = useTasks();
  const [collapsed, setCollapsed] = useState(false);

  if (dockVisibleJobs.length === 0) return null;

  return (
    <div
      className="fixed bottom-5 right-5 z-40 w-[340px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-hairline-strong bg-canvas/95 shadow-pop backdrop-blur-2xl"
      role="status"
      aria-live="polite"
    >
      {/* Top optical hairline */}
      <div
        aria-hidden="true"
        className="pointer-events-none h-px w-full bg-gradient-to-r from-transparent via-accent/70 to-transparent"
      />

      {/* Header bar */}
      <button
        type="button"
        onClick={() => setCollapsed((v) => !v)}
        className="flex w-full items-center justify-between gap-2 border-b border-hairline px-4 py-2.5 text-left cursor-pointer hover:bg-subtle/40"
      >
        <div className="flex items-center gap-2 min-w-0">
          {runningJobs.length > 0 ? (
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="beacon-ring absolute inline-flex h-full w-full rounded-full bg-accent" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
            </span>
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-positive" />
          )}
          <span className="truncate text-[13px] font-semibold text-ink">
            {runningJobs.length > 0
              ? `${runningJobs.length} 个后台任务运行中 · 切页不中断`
              : "后台任务已完成"}
          </span>
        </div>
        {collapsed ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-ink-subtle" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-ink-subtle" />
        )}
      </button>

      {/* Task items */}
      {!collapsed && (
        <div className="max-h-[280px] divide-y divide-hairline overflow-y-auto">
          {dockVisibleJobs.slice(0, 6).map((job) => (
            <div key={job.id} className="px-4 py-3 text-[12.5px]">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  {job.status === "running" ? (
                    <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                  ) : job.status === "completed" ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-positive" />
                  ) : (
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" />
                  )}
                  <div className="min-w-0">
                    <div className="truncate font-medium text-ink">{job.title}</div>
                    <p className="mt-0.5 line-clamp-2 leading-relaxed text-ink-muted">
                      {job.status === "completed"
                        ? job.result_summary || job.progress_text
                        : job.status === "failed"
                        ? job.error_message || "执行失败"
                        : job.progress_text}
                    </p>
                  </div>
                </div>

                {job.status !== "running" && (
                  <button
                    type="button"
                    onClick={() => dismissDockJob(job.id)}
                    aria-label="关闭通知"
                    className="rounded p-0.5 text-ink-subtle hover:bg-subtle hover:text-ink cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {job.status !== "running" && job.target_href && (
                <div className="mt-2 flex justify-end">
                  <Link
                    href={job.target_href}
                    onClick={() => dismissDockJob(job.id)}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline"
                  >
                    <span>去查看结果</span>
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

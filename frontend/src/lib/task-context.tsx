"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { apiFetch } from "./api";
import { useAuth } from "./auth-context";

export interface BackgroundJob {
  id: number;
  project_id: number | null;
  job_type: string;
  title: string;
  target_href: string;
  status: "running" | "completed" | "failed";
  progress_text: string;
  result_id: number | null;
  result_summary: string;
  error_message: string;
  created_at: string | null;
  updated_at: string | null;
  finished_at: string | null;
}

interface TaskContextValue {
  jobs: BackgroundJob[];
  runningJobs: BackgroundJob[];
  dockVisibleJobs: BackgroundJob[];
  lastCompletedTick: Record<string, number>;
  lastFinishedJob: Record<string, BackgroundJob>;
  launchJob: (
    jobType: string,
    projectId: number | null,
    payload?: Record<string, any>
  ) => Promise<BackgroundJob>;
  isJobRunning: (jobTypes: string | string[], projectId?: number | null) => boolean;
  getRunningJob: (jobTypes: string | string[], projectId?: number | null) => BackgroundJob | undefined;
  dismissDockJob: (jobId: number) => void;
  refreshJobs: () => Promise<void>;
}

const TaskContext = createContext<TaskContextValue | null>(null);

export function TaskProvider({ children }: { children: React.ReactNode }) {
  const { user, refreshSession } = useAuth();
  const [jobs, setJobs] = useState<BackgroundJob[]>([]);
  const [lastCompletedTick, setLastCompletedTick] = useState<Record<string, number>>({});
  const [lastFinishedJob, setLastFinishedJob] = useState<Record<string, BackgroundJob>>({});
  const [dismissedIds, setDismissedIds] = useState<number[]>([]);
  const [seenOnMountIds, setSeenOnMountIds] = useState<Set<number> | null>(null);

  const prevStatusRef = useRef<Map<number, string>>(new Map());
  const initializedRef = useRef(false);

  const applyJobList = useCallback(
    (list: BackgroundJob[]) => {
      setJobs(list);

      if (!initializedRef.current) {
        initializedRef.current = true;
        const alreadyFinished = new Set<number>();
        for (const j of list) {
          prevStatusRef.current.set(j.id, j.status);
          if (j.status !== "running") {
            alreadyFinished.add(j.id);
          }
        }
        setSeenOnMountIds(alreadyFinished);
        return;
      }

      const newlyFinished: BackgroundJob[] = [];
      for (const j of list) {
        const prev = prevStatusRef.current.get(j.id);
        if (prev === "running" && j.status !== "running") {
          newlyFinished.push(j);
        }
        prevStatusRef.current.set(j.id, j.status);
      }

      if (newlyFinished.length > 0) {
        setLastCompletedTick((prev) => {
          const next = { ...prev };
          for (const j of newlyFinished) {
            next[j.job_type] = (next[j.job_type] || 0) + 1;
          }
          return next;
        });
        setLastFinishedJob((prev) => {
          const next = { ...prev };
          for (const j of newlyFinished) {
            next[j.job_type] = j;
          }
          return next;
        });
        refreshSession().catch(() => {});
      }
    },
    [refreshSession]
  );

  const refreshJobs = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiFetch<{ running: BackgroundJob[]; jobs: BackgroundJob[] }>("/jobs");
      applyJobList(res.jobs || []);
    } catch {
      // Ignore transient network errors during polling
    }
  }, [user, applyJobList]);

  // Initial load on sign-in
  useEffect(() => {
    if (!user) {
      setJobs([]);
      initializedRef.current = false;
      prevStatusRef.current.clear();
      return;
    }
    refreshJobs();
  }, [user, refreshJobs]);

  const runningJobs = jobs.filter((j) => j.status === "running");

  // Smart polling: poll every 2.5s ONLY while at least one background job is running
  useEffect(() => {
    if (!user || runningJobs.length === 0) return;
    const timer = setInterval(() => {
      refreshJobs();
    }, 2500);
    return () => clearInterval(timer);
  }, [user, runningJobs.length, refreshJobs]);

  const launchJob = useCallback(
    async (jobType: string, projectId: number | null, payload: Record<string, any> = {}) => {
      const created = await apiFetch<BackgroundJob>("/jobs/dispatch", {
        method: "POST",
        body: JSON.stringify({ job_type: jobType, project_id: projectId, payload }),
      });
      prevStatusRef.current.set(created.id, created.status);
      setJobs((prev) => [created, ...prev.filter((x) => x.id !== created.id)].slice(0, 15));
      setDismissedIds((prev) => prev.filter((id) => id !== created.id));
      return created;
    },
    []
  );

  const isJobRunning = useCallback(
    (jobTypes: string | string[], projectId?: number | null) => {
      const types = Array.isArray(jobTypes) ? jobTypes : [jobTypes];
      return runningJobs.some(
        (j) =>
          types.includes(j.job_type) &&
          (projectId === undefined || projectId === null || j.project_id === projectId)
      );
    },
    [runningJobs]
  );

  const getRunningJob = useCallback(
    (jobTypes: string | string[], projectId?: number | null) => {
      const types = Array.isArray(jobTypes) ? jobTypes : [jobTypes];
      return runningJobs.find(
        (j) =>
          types.includes(j.job_type) &&
          (projectId === undefined || projectId === null || j.project_id === projectId)
      );
    },
    [runningJobs]
  );

  const dismissDockJob = useCallback((jobId: number) => {
    setDismissedIds((prev) => (prev.includes(jobId) ? prev : [...prev, jobId]));
  }, []);

  // Show all currently running jobs + jobs that finished during this session (not yet dismissed)
  const dockVisibleJobs = jobs.filter((j) => {
    if (dismissedIds.includes(j.id)) return false;
    if (j.status === "running") return true;
    if (seenOnMountIds && seenOnMountIds.has(j.id)) return false;
    return true;
  });

  return (
    <TaskContext.Provider
      value={{
        jobs,
        runningJobs,
        dockVisibleJobs,
        lastCompletedTick,
        lastFinishedJob,
        launchJob,
        isJobRunning,
        getRunningJob,
        dismissDockJob,
        refreshJobs,
      }}
    >
      {children}
    </TaskContext.Provider>
  );
}

export function useTasks() {
  const ctx = useContext(TaskContext);
  if (!ctx) throw new Error("useTasks must be used within TaskProvider");
  return ctx;
}

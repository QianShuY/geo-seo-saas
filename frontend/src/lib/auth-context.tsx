"use client";

import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import { apiFetch, clearToken, getToken } from "./api";

export interface ProjectItem {
  id: number;
  name: string;
  brand_name: string;
  domain: string;
  industry: string;
  region: string;
  description: string;
  target_audience: string;
  competitors: string[];
  brand_keywords: string[];
  brand_aliases?: string[];
  auto_probe_enabled: boolean;
  autopilot_enabled?: boolean;
  autopilot_interval_days?: number;
  autopilot_auto_publish?: boolean;
}

export interface TenantInfo {
  id: number;
  name: string;
  plan_code: string;
  plan_name: string;
  quotas: {
    max_projects: number;
    used_projects: number;
    monthly_probe_quota: number;
    used_probes_month: number;
    monthly_content_quota: number;
    used_contents_month: number;
    monthly_report_quota: number;
    used_reports_month: number;
    allow_white_label: boolean;
    allow_auto_publish: boolean;
  };
  white_label: {
    wl_brand_name: string;
    wl_slogan: string;
    wl_logo_url: string;
    wl_contact_name: string;
    wl_contact_phone: string;
    wl_contact_wechat: string;
    wl_footer_note: string;
  };
}

interface AuthContextValue {
  loading: boolean;
  user: { id: number; email: string; name: string; role: string } | null;
  tenant: TenantInfo | null;
  projects: ProjectItem[];
  activeProject: ProjectItem | null;
  setActiveProjectId: (id: number) => void;
  refreshSession: () => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue>({
  loading: true,
  user: null,
  tenant: null,
  projects: [],
  activeProject: null,
  setActiveProjectId: () => {},
  refreshSession: async () => {},
  logout: () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<AuthContextValue["user"]>(null);
  const [tenant, setTenant] = useState<TenantInfo | null>(null);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);

  const refreshSession = useCallback(async () => {
    const token = getToken();
    if (!token) {
      setUser(null);
      setTenant(null);
      setProjects([]);
      setLoading(false);
      return;
    }
    try {
      const [me, projList] = await Promise.all([
        apiFetch<any>("/auth/me"),
        apiFetch<ProjectItem[]>("/projects"),
      ]);
      setUser(me.user);
      setTenant(me.tenant);
      setProjects(projList);

      const saved = typeof window !== "undefined" ? Number(localStorage.getItem("xingshu_active_project")) : 0;
      const found = projList.find((p) => p.id === saved) || projList[0] || null;
      if (found) {
        setActiveId(found.id);
        if (typeof window !== "undefined") {
          localStorage.setItem("xingshu_active_project", String(found.id));
        }
      }
    } catch {
      setUser(null);
      setTenant(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const setActiveProjectId = (id: number) => {
    setActiveId(id);
    if (typeof window !== "undefined") {
      localStorage.setItem("xingshu_active_project", String(id));
    }
  };

  const logout = () => {
    clearToken();
    setUser(null);
    setTenant(null);
    setProjects([]);
    if (typeof window !== "undefined") {
      window.location.href = "/login";
    }
  };

  const activeProject = projects.find((p) => p.id === activeId) || projects[0] || null;

  return (
    <AuthContext.Provider
      value={{
        loading,
        user,
        tenant,
        projects,
        activeProject,
        setActiveProjectId,
        refreshSession,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

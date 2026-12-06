"use client";

import React, { useEffect, useState } from "react";
import { ExternalLink, Plus, Trash2, Check, ChevronRight } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SlideDrawer } from "@/components/ui/SlideDrawer";
import { BorderGlow } from "@/components/ui/BorderGlow";
import { TiltCard } from "@/components/ui/TiltCard";
import { ShimmerButton } from "@/components/ui/ShimmerButton";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

export default function SettingsPage() {
  const { tenant, projects, activeProject, refreshSession } = useAuth();
  const [tab, setTab] = useState<"providers" | "projects" | "whitelabel" | "plans">("providers");

  const [providers, setProviders] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [kbDocs, setKbDocs] = useState<any[]>([]);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [toast, setToast] = useState("");

  // Provider Config Drawer (replaces 24 open inputs!)
  const [editingProvider, setEditingProvider] = useState<any>(null);
  const [provKey, setProvKey] = useState("");
  const [provModel, setProvModel] = useState("");
  const [provBase, setProvBase] = useState("");
  const [provEnabled, setProvEnabled] = useState(true);

  // Project Drawer
  const [projDrawerOpen, setProjDrawerOpen] = useState(false);
  const [editingProjId, setEditingProjId] = useState<number | null>(null);
  const [pName, setPName] = useState("");
  const [pBrand, setPBrand] = useState("");
  const [pDomain, setPDomain] = useState("");
  const [pIndustry, setPIndustry] = useState("");
  const [pRegion, setPRegion] = useState("cn");
  const [pComps, setPComps] = useState("");
  const [pKeywords, setPKeywords] = useState("");
  const [pAliases, setPAliases] = useState("");
  const [pDesc, setPDesc] = useState("");

  // KB Drawer
  const [kbDrawerOpen, setKbDrawerOpen] = useState(false);
  const [editingKbId, setEditingKbId] = useState<number | null>(null);
  const [kbTitle, setKbTitle] = useState("");
  const [kbContent, setKbContent] = useState("");

  // White-label form
  const [wl, setWl] = useState({
    wl_brand_name: "",
    wl_slogan: "",
    wl_contact_name: "",
    wl_contact_phone: "",
    wl_contact_wechat: "",
    wl_footer_note: "",
  });

  async function loadProviders() {
    const list = await apiFetch<any[]>("/providers");
    setProviders(list);
  }

  async function loadPlans() {
    const list = await apiFetch<any[]>("/auth/plans", {}, true);
    setPlans(list);
  }

  async function loadKb() {
    if (!activeProject) return;
    const list = await apiFetch<any[]>(`/projects/${activeProject.id}/knowledge`);
    setKbDocs(list);
  }

  useEffect(() => {
    loadProviders().catch(console.error);
    loadPlans().catch(console.error);
  }, []);

  useEffect(() => {
    if (tenant?.white_label) {
      setWl({
        wl_brand_name: tenant.white_label.wl_brand_name || "",
        wl_slogan: tenant.white_label.wl_slogan || "",
        wl_contact_name: tenant.white_label.wl_contact_name || "",
        wl_contact_phone: tenant.white_label.wl_contact_phone || "",
        wl_contact_wechat: tenant.white_label.wl_contact_wechat || "",
        wl_footer_note: tenant.white_label.wl_footer_note || "",
      });
    }
  }, [tenant]);

  useEffect(() => {
    loadKb().catch(console.error);
  }, [activeProject]);

  function openProviderDrawer(p: any) {
    setEditingProvider(p);
    setProvKey(p.api_key_masked || "");
    setProvModel(p.model_name || "");
    setProvBase(p.api_base || "");
    setProvEnabled(Boolean(p.is_enabled));
  }

  async function saveProviderDrawer(e: React.FormEvent) {
    e.preventDefault();
    if (!editingProvider) return;
    await apiFetch(`/providers/${editingProvider.id}`, {
      method: "PUT",
      body: JSON.stringify({
        api_key: provKey,
        model_name: provModel,
        api_base: provBase,
        is_enabled: provEnabled,
      }),
    });
    setToast(`已更新 ${editingProvider.display_name} 配置。`);
    setEditingProvider(null);
    await loadProviders();
  }

  async function testProvider(id: number) {
    setTestingId(id);
    try {
      // Auto-save unsaved drawer inputs first so users don't accidentally test stale DB values
      if (editingProvider && editingProvider.id === id) {
        await apiFetch(`/providers/${id}`, {
          method: "PUT",
          body: JSON.stringify({
            api_key: provKey,
            model_name: provModel,
            api_base: provBase,
            is_enabled: provEnabled,
          }),
        });
      }
      const res = await apiFetch<any>(`/providers/${id}/test`, { method: "POST" });
      setToast(res.message);
      await loadProviders();
      setEditingProvider((prev: any) =>
        prev && prev.id === id ? { ...prev, last_test_message: res.message, last_test_status: res.status } : prev
      );
    } catch (err: any) {
      setToast(`测试失败：${err.message || "网络异常"}`);
    } finally {
      setTestingId(null);
    }
  }

  function openNewProject() {
    setEditingProjId(null);
    setPName("");
    setPBrand("");
    setPDomain("");
    setPIndustry("");
    setPRegion("cn");
    setPComps("");
    setPKeywords("");
    setPAliases("");
    setPDesc("");
    setProjDrawerOpen(true);
  }

  function openEditProject(proj: any) {
    setEditingProjId(proj.id);
    setPName(proj.name);
    setPBrand(proj.brand_name);
    setPDomain(proj.domain);
    setPIndustry(proj.industry);
    setPRegion(proj.region);
    setPComps((proj.competitors || []).join(", "));
    setPKeywords((proj.brand_keywords || []).join(", "));
    setPAliases((proj.brand_aliases || []).join(", "));
    setPDesc(proj.description || "");
    setProjDrawerOpen(true);
  }

  async function saveProject(e: React.FormEvent) {
    e.preventDefault();
    const payload = {
      name: pName,
      brand_name: pBrand,
      domain: pDomain,
      industry: pIndustry || "互联网服务",
      region: pRegion,
      description: pDesc,
      competitors: pComps.split(/[,，、]/).map((s) => s.trim()).filter(Boolean),
      brand_keywords: pKeywords.split(/[,，、]/).map((s) => s.trim()).filter(Boolean),
      brand_aliases: pAliases.split(/[,，、]/).map((s) => s.trim()).filter(Boolean),
    };
    if (editingProjId) {
      await apiFetch(`/projects/${editingProjId}`, { method: "PUT", body: JSON.stringify(payload) });
      setToast("站点信息已更新。");
    } else {
      await apiFetch("/projects", { method: "POST", body: JSON.stringify(payload) });
      setToast("新站点已创建，并自动生成默认 GEO 监测词。");
    }
    setProjDrawerOpen(false);
    await refreshSession();
  }

  async function deleteProject(id: number) {
    if (projects.length <= 1) {
      setToast("至少需要保留 1 个站点项目。");
      return;
    }
    await apiFetch(`/projects/${id}`, { method: "DELETE" });
    await refreshSession();
  }

  function openNewKbDoc() {
    setEditingKbId(null);
    setKbTitle("");
    setKbContent("");
    setKbDrawerOpen(true);
  }

  function openEditKbDoc(doc: any) {
    setEditingKbId(doc.id);
    setKbTitle(doc.title || "");
    setKbContent(doc.content || "");
    setKbDrawerOpen(true);
  }

  async function addKbDoc(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProject) return;
    if (editingKbId) {
      await apiFetch(`/projects/${activeProject.id}/knowledge/${editingKbId}`, {
        method: "PUT",
        body: JSON.stringify({ title: kbTitle, content: kbContent, doc_type: "product" }),
      });
      setToast("知识库资料已更新。");
    } else {
      await apiFetch(`/projects/${activeProject.id}/knowledge`, {
        method: "POST",
        body: JSON.stringify({ title: kbTitle, content: kbContent, doc_type: "product" }),
      });
      setToast("已存入品牌知识库，AI 写文章时会自动参考。");
    }
    setEditingKbId(null);
    setKbTitle("");
    setKbContent("");
    setKbDrawerOpen(false);
    await loadKb();
  }

  async function deleteKbDoc(docId: number) {
    if (!activeProject) return;
    await apiFetch(`/projects/${activeProject.id}/knowledge/${docId}`, { method: "DELETE" });
    setToast("已删除该条知识库资料。");
    await loadKb();
  }

  async function saveWhiteLabel(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch("/auth/white-label", { method: "PUT", body: JSON.stringify(wl) });
    setToast("地推白标配置已保存。");
    await refreshSession();
  }

  async function switchPlan(code: string) {
    const res = await apiFetch<any>("/auth/plans/switch", {
      method: "POST",
      body: JSON.stringify({ plan_code: code }),
    });
    setToast(res.message);
    await refreshSession();
  }

  const cnProviders = providers.filter((p) => p.region === "cn");
  const globalProviders = providers.filter((p) => p.region === "global");

  return (
    <AppShell>
      {/* Clean Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-ink">系统设置</h1>
          <p className="mt-1 text-sm text-ink-muted">
            管理大模型 API、你的 3 个站点与品牌知识库、报告白标和订阅套餐。
          </p>
        </div>

        <div className="segmented self-start sm:self-auto">
          {[
            { k: "providers", l: "AI 引擎" },
            { k: "projects", l: "我的站点" },
            { k: "whitelabel", l: "地推白标" },
            { k: "plans", l: "SaaS 套餐" },
          ].map((t) => (
            <button
              key={t.k}
              type="button"
              onClick={() => setTab(t.k as any)}
              className={`segmented-item ${tab === t.k ? "segmented-item-active" : ""}`}
            >
              {t.l}
            </button>
          ))}
        </div>
      </div>

      {toast && (
        <div className="mt-6 rounded-xl border border-hairline bg-subtle px-4 py-3 text-[13px] text-ink">
          {toast}
        </div>
      )}

      {/* TAB 1: Clean Compact Provider Rows (Zero 24-input Wall!) */}
      {tab === "providers" && (
        <div className="mt-7 space-y-8">
          <section className="panel overflow-hidden">
            <div className="border-b border-hairline px-6 py-4">
              <h2 className="text-base font-semibold text-ink">国内主流 AI 引擎</h2>
              <p className="mt-0.5 text-[13px] text-ink-muted">
                已优先精选高性价比国内引擎（未填 Key 自动走零成本演示模式）
              </p>
            </div>
            <div className="divide-y divide-hairline">
              {cnProviders.map((p) => (
                <div
                  key={p.id}
                  onClick={() => openProviderDrawer(p)}
                  className="flex cursor-pointer items-center justify-between gap-4 px-6 py-4 hover:bg-subtle/40"
                  style={{ transition: "background-color 140ms ease" }}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          p.is_enabled && p.has_api_key
                            ? "bg-positive"
                            : p.is_enabled
                            ? "bg-accent"
                            : "bg-ink-subtle/40"
                        }`}
                      />
                      <span className="text-sm font-semibold text-ink">{p.display_name}</span>
                      <span className="text-[12px] text-ink-subtle">{p.cost_tier}</span>
                    </div>
                    <p className="mt-1 pl-4 text-[13px] text-ink-muted truncate">{p.notes}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-3 text-[13px]">
                    <span className="text-ink-subtle">
                      {p.has_api_key ? "已配 Key" : p.is_enabled ? "演示模式" : "已关闭"}
                    </span>
                    <ChevronRight className="h-4 w-4 text-ink-subtle" />
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="panel overflow-hidden">
            <div className="border-b border-hairline px-6 py-4">
              <h2 className="text-base font-semibold text-ink">海外引擎（出海预留）</h2>
              <p className="mt-0.5 text-[13px] text-ink-muted">
                未来扩展外贸或海外客户时填入 Key 即可一键启用
              </p>
            </div>
            <div className="divide-y divide-hairline">
              {globalProviders.map((p) => (
                <div
                  key={p.id}
                  onClick={() => openProviderDrawer(p)}
                  className="flex cursor-pointer items-center justify-between gap-4 px-6 py-4 hover:bg-subtle/40"
                  style={{ transition: "background-color 140ms ease" }}
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-ink">{p.display_name}</div>
                    <p className="mt-0.5 text-[13px] text-ink-subtle truncate">{p.notes}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-3 text-[13px]">
                    <span className="text-ink-subtle">{p.is_enabled ? "已启用" : "未启用"}</span>
                    <ChevronRight className="h-4 w-4 text-ink-subtle" />
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: Sites & Brand Knowledge Base */}
      {tab === "projects" && (
        <div className="mt-7 space-y-8">
          <section className="panel overflow-hidden">
            <div className="flex items-center justify-between border-b border-hairline px-6 py-4">
              <div>
                <h2 className="text-base font-semibold text-ink">站点列表</h2>
                <p className="mt-0.5 text-[13px] text-ink-muted">
                  点击任意站点即可修改为你自己的官网域名、竞品与品牌别名
                </p>
              </div>
              <button type="button" onClick={openNewProject} className="btn-primary text-[13px]">
                <Plus className="h-4 w-4" />
                <span>新增站点</span>
              </button>
            </div>
            <div className="divide-y divide-hairline">
              {projects.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-6 py-4 hover:bg-subtle/40"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-ink">{p.brand_name}</span>
                      <span className="text-[13px] text-ink-subtle">{p.name}</span>
                    </div>
                    <div className="mt-1 text-[13px] text-ink-muted">
                      {p.domain} · {p.industry}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditProject(p)}
                      className="btn-ghost py-1.5 px-3 text-[13px]"
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteProject(p.id)}
                      aria-label="删除站点"
                      className="rounded-lg p-2 text-ink-subtle hover:bg-danger-soft hover:text-danger cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="panel overflow-hidden">
            <div className="flex items-center justify-between border-b border-hairline px-6 py-4">
              <div>
                <h2 className="text-base font-semibold text-ink">
                  品牌知识库（{activeProject?.brand_name}）
                </h2>
                <p className="mt-0.5 text-[13px] text-ink-muted">
                  录入真实卖点与报价，防止 AI 写作编造数据
                </p>
              </div>
              <button
                type="button"
                onClick={openNewKbDoc}
                className="btn-ghost text-[13px]"
              >
                <Plus className="h-4 w-4" />
                <span>录入资料</span>
              </button>
            </div>
            {kbDocs.length === 0 ? (
              <div className="px-6 py-10 text-center text-sm text-ink-muted">
                尚未录入知识库资料
              </div>
            ) : (
              <div className="divide-y divide-hairline">
                {kbDocs.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-start justify-between gap-4 px-6 py-4 hover:bg-subtle/40"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-ink">{d.title}</div>
                      <p className="mt-1 line-clamp-2 text-[13px] text-ink-muted">{d.content}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditKbDoc(d)}
                        className="btn-ghost py-1.5 px-3 text-[13px]"
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteKbDoc(d.id)}
                        aria-label="删除知识库资料"
                        className="rounded-lg p-2 text-ink-subtle hover:bg-danger-soft hover:text-danger cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: White-label */}
      {tab === "whitelabel" && (
        <div className="panel mt-7 max-w-2xl p-6 lg:p-8">
          <h2 className="text-base font-semibold text-ink">地推报告白标定制</h2>
          <p className="mt-1 text-[13px] text-ink-muted">
            客户打开诊断报告与 PDF 时，页眉和底部联系区将自动展示你的品牌与微信。
          </p>
          <form onSubmit={saveWhiteLabel} className="mt-6 space-y-4">
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">你的机构或品牌名称</label>
              <input
                className="input-field"
                value={wl.wl_brand_name}
                onChange={(e) => setWl({ ...wl, wl_brand_name: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">报告标语</label>
              <input
                className="input-field"
                value={wl.wl_slogan}
                onChange={(e) => setWl({ ...wl, wl_slogan: e.target.value })}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-ink">顾问称呼</label>
                <input
                  className="input-field"
                  value={wl.wl_contact_name}
                  onChange={(e) => setWl({ ...wl, wl_contact_name: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-ink">微信号</label>
                <input
                  className="input-field"
                  value={wl.wl_contact_wechat}
                  onChange={(e) => setWl({ ...wl, wl_contact_wechat: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-ink">联系电话</label>
                <input
                  className="input-field"
                  value={wl.wl_contact_phone}
                  onChange={(e) => setWl({ ...wl, wl_contact_phone: e.target.value })}
                />
              </div>
            </div>
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">底部声明</label>
              <input
                className="input-field"
                value={wl.wl_footer_note}
                onChange={(e) => setWl({ ...wl, wl_footer_note: e.target.value })}
              />
            </div>
            <div className="pt-2">
              <button type="submit" className="btn-primary">
                保存白标配置
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 4: Commercial Plans */}
      {tab === "plans" && (
        <div className="mt-7 grid gap-6 md:grid-cols-3">
          {plans.map((p) => {
            const active = tenant?.plan_code === p.code;
            const innerCard = (
              <div className="flex h-full flex-col justify-between p-6">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-base font-semibold text-ink">{p.name}</span>
                    {active && (
                      <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-[11.5px] font-medium text-accent">
                        当前方案
                      </span>
                    )}
                  </div>
                  <div className="mt-4 flex items-baseline gap-1 tabular-nums">
                    <span className="text-3xl font-semibold tracking-tight text-ink">
                      ¥{p.price_monthly}
                    </span>
                    <span className="text-[13px] text-ink-subtle">/ 月</span>
                  </div>
                  <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">{p.description}</p>

                  <ul className="mt-5 space-y-2.5 border-t border-hairline pt-5 text-[13px] text-ink-muted">
                    <li className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 text-accent" /> 最多 {p.max_projects} 个网站
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 text-accent" /> 每月 {p.monthly_probe_quota} 次 AI 探测
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 text-accent" /> 每月 {p.monthly_content_quota} 篇内容
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 text-accent" /> 每月 {p.monthly_report_quota} 份地推报告
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 text-accent" /> 白标定制：
                      {p.allow_white_label ? "支持" : "不支持"}
                    </li>
                  </ul>
                </div>

                {active ? (
                  <button
                    type="button"
                    disabled
                    className="btn-ghost mt-7 w-full py-2 text-[13px]"
                  >
                    当前正在使用
                  </button>
                ) : (
                  <ShimmerButton
                    onClick={() => switchPlan(p.code)}
                    className="mt-7 w-full"
                  >
                    <span>切换此方案（演示）</span>
                  </ShimmerButton>
                )}
              </div>
            );

            return (
              <TiltCard key={p.code} maxTilt={3.5} className="h-full">
                {active ? (
                  <BorderGlow animated borderRadius={18} glowIntensity={0.9} className="h-full">
                    {innerCard}
                  </BorderGlow>
                ) : (
                  <div className="panel h-full">{innerCard}</div>
                )}
              </TiltCard>
            );
          })}
        </div>
      )}

      {/* Drawer 1: Configure LLM Provider */}
      <SlideDrawer
        open={Boolean(editingProvider)}
        onClose={() => setEditingProvider(null)}
        title={editingProvider?.display_name || "引擎配置"}
        subtitle={editingProvider?.notes}
      >
        {editingProvider && (
          <form onSubmit={saveProviderDrawer} className="space-y-5">
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-hairline bg-subtle px-4 py-3 text-sm font-medium text-ink">
              <span>启用该引擎</span>
              <input
                type="checkbox"
                checked={provEnabled}
                onChange={(e) => setProvEnabled(e.target.checked)}
                className="h-4 w-4 accent-accent"
              />
            </label>

            <div>
              <div className="mb-1.5 flex items-center justify-between text-[13px]">
                <label className="font-medium text-ink">API Key</label>
                {editingProvider.apply_url && (
                  <a
                    href={editingProvider.apply_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-accent hover:underline"
                  >
                    <span>去官网申请</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              <input
                className="input-field font-mono text-[13px]"
                placeholder="留空则使用模拟演示数据"
                value={provKey}
                onChange={(e) => setProvKey(e.target.value)}
              />
            </div>

            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">模型 / Endpoint ID</label>
              <input
                className="input-field font-mono text-[13px]"
                value={provModel}
                onChange={(e) => setProvModel(e.target.value)}
              />
            </div>

            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">Base URL</label>
              <input
                className="input-field font-mono text-[13px]"
                value={provBase}
                onChange={(e) => setProvBase(e.target.value)}
              />
            </div>

            {editingProvider.last_test_message && (
              <p className="text-[13px] text-ink-muted">
                最近检测：{editingProvider.last_test_message}
              </p>
            )}

            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => testProvider(editingProvider.id)}
                disabled={testingId === editingProvider.id}
                className="btn-ghost flex-1"
              >
                {testingId === editingProvider.id ? "测试中..." : "测试联通"}
              </button>
              <button type="submit" className="btn-primary flex-1">
                保存配置
              </button>
            </div>
          </form>
        )}
      </SlideDrawer>

      {/* Drawer 2: Create / Edit Website Project */}
      <SlideDrawer
        open={projDrawerOpen}
        onClose={() => setProjDrawerOpen(false)}
        title={editingProjId ? "编辑站点信息" : "新增站点项目"}
        subtitle="配置官网地址、品牌别名与核心竞品。"
      >
        <form onSubmit={saveProject} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink">项目备注名</label>
            <input
              required
              className="input-field"
              placeholder="例如：我的主站"
              value={pName}
              onChange={(e) => setPName(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink">品牌名（AI 搜索识别词）</label>
            <input
              required
              className="input-field"
              placeholder="例如：星枢云服"
              value={pBrand}
              onChange={(e) => setPBrand(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink">官网地址</label>
            <input
              required
              className="input-field"
              placeholder="https://www.yoursite.com"
              value={pDomain}
              onChange={(e) => setPDomain(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">所属行业</label>
              <input
                className="input-field"
                placeholder="例如：AI 工具"
                value={pIndustry}
                onChange={(e) => setPIndustry(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-ink">目标生态</label>
              <select className="input-field" value={pRegion} onChange={(e) => setPRegion(e.target.value)}>
                <option value="cn">国内生态</option>
                <option value="global">海外预留</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink">品牌别名 / 简称（防漏算）</label>
            <input
              className="input-field"
              placeholder="逗号分隔，例如：星枢, XingShu"
              value={pAliases}
              onChange={(e) => setPAliases(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink">核心竞品（逗号分隔）</label>
            <input
              className="input-field"
              placeholder="竞品A, 竞品B"
              value={pComps}
              onChange={(e) => setPComps(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink">核心业务词</label>
            <input
              className="input-field"
              placeholder="关键词1, 关键词2"
              value={pKeywords}
              onChange={(e) => setPKeywords(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink">业务简介</label>
            <textarea
              rows={3}
              className="input-field"
              placeholder="一句话说明你的核心优势"
              value={pDesc}
              onChange={(e) => setPDesc(e.target.value)}
            />
          </div>
          <button type="submit" className="btn-primary w-full py-2.5">
            {editingProjId ? "保存修改" : "创建站点"}
          </button>
        </form>
      </SlideDrawer>

      {/* Drawer 3: Add / Edit Knowledge Base Doc */}
      <SlideDrawer
        open={kbDrawerOpen}
        onClose={() => setKbDrawerOpen(false)}
        title={editingKbId ? "编辑品牌知识库" : "录入品牌知识库"}
        subtitle="AI 生成文章与反幻觉核验时会自动参照这份资料。"
      >
        <form onSubmit={addKbDoc} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink">资料标题</label>
            <input
              required
              className="input-field"
              placeholder="例如：核心产品优势与报价区间"
              value={kbTitle}
              onChange={(e) => setKbTitle(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink">详细内容</label>
            <textarea
              required
              rows={6}
              className="input-field"
              placeholder="粘贴真实产品卖点、案例数据、服务承诺..."
              value={kbContent}
              onChange={(e) => setKbContent(e.target.value)}
            />
          </div>
          <button type="submit" className="btn-primary w-full py-2.5">
            {editingKbId ? "保存修改" : "存入知识库"}
          </button>
        </form>
      </SlideDrawer>
    </AppShell>
  );
}

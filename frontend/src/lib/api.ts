export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api/v1";

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("xingshu_token");
}

export function setToken(token: string) {
  if (typeof window !== "undefined") {
    localStorage.setItem("xingshu_token", token);
  }
}

export function clearToken() {
  if (typeof window !== "undefined") {
    localStorage.removeItem("xingshu_token");
  }
}

export async function apiFetch<T = any>(
  path: string,
  options: RequestInit = {},
  skipAuth = false
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };

  if (!skipAuth) {
    const token = getToken();
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    cache: "no-store",
  });

  if (res.status === 401 && !skipAuth && typeof window !== "undefined") {
    clearToken();
    if (!window.location.pathname.startsWith("/login") && !window.location.pathname.startsWith("/report/")) {
      window.location.href = "/login";
    }
    throw new Error("登录已过期，请重新登录");
  }

  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { detail: text };
  }

  if (!res.ok) {
    throw new Error(data.detail || `请求失败 (${res.status})`);
  }
  return data as T;
}

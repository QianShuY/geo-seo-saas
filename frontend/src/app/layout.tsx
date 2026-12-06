import type { Metadata } from "next";
import "./globals.css";
import { AuthProvider } from "@/lib/auth-context";
import { TaskProvider } from "@/lib/task-context";
import { ThemeProvider } from "@/lib/theme-context";

export const metadata: Metadata = {
  title: "星枢 GEO · AI 搜索与品牌增长工作台",
  description: "企业级多租户 SEO + GEO 一体化增长平台：AI 品牌可见度监测、网站体检、内容自动发布与地推诊断报告",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" className="dark" suppressHydrationWarning>
      <body className="min-h-screen bg-shell text-ink antialiased selection:bg-accent/25 selection:text-ink">
        <ThemeProvider>
          <AuthProvider>
            <TaskProvider>{children}</TaskProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}

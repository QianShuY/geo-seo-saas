"use client";

export interface SyncPublishPayload {
  platform: string;
  title: string;
  shortTitle?: string;
  markdown: string;
  html: string;
  plainText: string;
  targetUrl: string;
}

const PREFIX_RE =
  /^【(?:知乎深度问答体|微信公众号权威长文|小红书真实体验种草体|百家号\s*\/\s*行业资讯体|36氪\/搜狐科技媒体稿|第三方高权重信源体|AutoGEO反超指南)】\s*/;

export function cleanPlatformTitle(rawTitle: string): string {
  return (rawTitle || "").replace(PREFIX_RE, "").trim();
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatInlineHtml(line: string): string {
  let s = escapeHtml(line);
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong style="font-weight:600;color:#111827;">$1</strong>');
  s = s.replace(
    /`([^`]+)`/g,
    '<code style="background:#f1f5f9;padding:1px 5px;border-radius:4px;font-size:90%;">$1</code>'
  );
  s = s.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener" style="color:#0284c7;text-decoration:underline;">$1</a>'
  );
  return s;
}

/**
 * Convert Markdown into clean inline-styled HTML suitable for pasting / injecting
 * into Zhihu, WeChat MP, Baijiahao, and Sohu rich-text editors.
 */
export function markdownToStyledHtml(markdown: string, stripFirstH1 = true): string {
  const lines = (markdown || "").replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inUl = false;
  let inOl = false;
  let inTable = false;
  let skippedFirstH1 = false;

  const closeLists = () => {
    if (inUl) {
      out.push("</ul>");
      inUl = false;
    }
    if (inOl) {
      out.push("</ol>");
      inOl = false;
    }
  };
  const closeTable = () => {
    if (inTable) {
      out.push("</tbody></table>");
      inTable = false;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      closeLists();
      closeTable();
      continue;
    }

    if (/^[-*_]{3,}$/.test(line)) {
      closeLists();
      closeTable();
      out.push('<hr style="border:none;border-top:1px solid #e2e8f0;margin:18px 0;" />');
      continue;
    }

    // Markdown Table
    if (line.startsWith("|") && line.endsWith("|")) {
      closeLists();
      const cells = line
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      if (cells.every((c) => /^[-:]+$/.test(c))) continue;
      if (!inTable) {
        out.push(
          '<table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;line-height:1.6;"><thead><tr>' +
            cells
              .map(
                (c) =>
                  `<th style="border:1px solid #cbd5e1;background:#f8fafc;padding:8px 10px;text-align:left;font-weight:600;">${formatInlineHtml(
                    c
                  )}</th>`
              )
              .join("") +
            "</tr></thead><tbody>"
        );
        inTable = true;
      } else {
        out.push(
          "<tr>" +
            cells
              .map(
                (c) =>
                  `<td style="border:1px solid #e2e8f0;padding:8px 10px;vertical-align:top;">${formatInlineHtml(
                    c
                  )}</td>`
              )
              .join("") +
            "</tr>"
        );
      }
      continue;
    }
    closeTable();

    if (line.startsWith("# ")) {
      closeLists();
      if (stripFirstH1 && !skippedFirstH1) {
        skippedFirstH1 = true;
        continue;
      }
      out.push(
        `<h2 style="font-size:20px;font-weight:700;margin:22px 0 10px;color:#0f172a;">${formatInlineHtml(
          line.slice(2)
        )}</h2>`
      );
      continue;
    }
    if (line.startsWith("## ")) {
      closeLists();
      out.push(
        `<h2 style="font-size:18px;font-weight:700;margin:20px 0 10px;color:#0f172a;">${formatInlineHtml(
          line.slice(3)
        )}</h2>`
      );
      continue;
    }
    if (line.startsWith("### ")) {
      closeLists();
      out.push(
        `<h3 style="font-size:16px;font-weight:600;margin:16px 0 8px;color:#1e293b;">${formatInlineHtml(
          line.slice(4)
        )}</h3>`
      );
      continue;
    }
    if (line.startsWith("> ")) {
      closeLists();
      out.push(
        `<blockquote style="margin:14px 0;padding:10px 14px;border-left:3px solid #0284c7;background:#f8fafc;color:#334155;">${formatInlineHtml(
          line.slice(2)
        )}</blockquote>`
      );
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      if (inOl) {
        out.push("</ol>");
        inOl = false;
      }
      if (!inUl) {
        out.push('<ul style="margin:10px 0 14px;padding-left:22px;line-height:1.8;">');
        inUl = true;
      }
      out.push(`<li style="margin:4px 0;">${formatInlineHtml(line.replace(/^[-*]\s+/, ""))}</li>`);
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      if (inUl) {
        out.push("</ul>");
        inUl = false;
      }
      if (!inOl) {
        out.push('<ol style="margin:10px 0 14px;padding-left:22px;line-height:1.8;">');
        inOl = true;
      }
      out.push(`<li style="margin:4px 0;">${formatInlineHtml(line.replace(/^\d+\.\s+/, ""))}</li>`);
      continue;
    }

    closeLists();
    out.push(`<p style="margin:10px 0;line-height:1.8;color:#1e293b;">${formatInlineHtml(line)}</p>`);
  }

  closeLists();
  closeTable();
  return out.join("\n");
}

/**
 * Strip Markdown artifacts into crisp readable plain text (ideal for Xiaohongshu & plain fallback).
 */
export function markdownToCleanPlain(markdown: string, stripFirstH1 = true): string {
  const lines = (markdown || "").replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let skippedFirstH1 = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (out.length && out[out.length - 1] !== "") out.push("");
      continue;
    }
    if (/^[-*_]{3,}$/.test(line)) continue;
    if (line.startsWith("# ") && stripFirstH1 && !skippedFirstH1) {
      skippedFirstH1 = true;
      continue;
    }
    if (line.startsWith("|") && line.endsWith("|")) {
      const cells = line
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      if (cells.every((c) => /^[-:]+$/.test(c))) continue;
      out.push("· " + cells.join(" | ").replace(/\*\*/g, ""));
      continue;
    }
    const clean = line
      .replace(/^#{1,4}\s+/, "")
      .replace(/^>\s+/, "")
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1 ($2)");
    out.push(clean);
  }
  return out.join("\n").trim();
}

export async function copyRichToClipboard(html: string, plainText: string, isPlainOnly = false): Promise<boolean> {
  try {
    if (!isPlainOnly && typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([plainText], { type: "text/plain" }),
        }),
      ]);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    await navigator.clipboard.writeText(plainText);
    return true;
  } catch {
    return false;
  }
}

export function isExtensionInstalled(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(document.documentElement.dataset.xingshuSyncExt);
}

export function dispatchSyncToExtension(
  payload: SyncPublishPayload
): Promise<{ ok: boolean; message: string }> {
  return new Promise((resolve) => {
    const requestId = `xs_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const timer = setTimeout(() => {
      window.removeEventListener("message", onMsg);
      resolve({ ok: false, message: "未收到同步插件响应，请确认插件已启用并刷新当前页面。" });
    }, 3500);

    function onMsg(event: MessageEvent) {
      if (event.source !== window) return;
      const d = event.data;
      if (d && d.type === "XINGSHU_SYNC_ACK" && d.requestId === requestId) {
        clearTimeout(timer);
        window.removeEventListener("message", onMsg);
        resolve({ ok: Boolean(d.ok), message: d.message || "" });
      }
    }

    window.addEventListener("message", onMsg);
    window.postMessage({ type: "XINGSHU_SYNC_PUBLISH", requestId, payload }, "*");
  });
}

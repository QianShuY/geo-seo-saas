// 星枢 GEO 一键同步助手 — Platform Draft Injector (Shadow DOM + Smart Editor Fill)

(() => {
  const MAX_AGE_MS = 12 * 60 * 1000; // 12 minutes
  const HOST = window.location.hostname.toLowerCase();

  function detectCurrentPlatform() {
    if (HOST.includes("zhihu.com")) return "zhihu";
    if (HOST.includes("mp.weixin.qq.com")) return "wechat";
    if (HOST.includes("baijiahao.baidu.com")) return "baijiahao";
    if (HOST.includes("xiaohongshu.com")) return "xiaohongshu";
    if (HOST.includes("sohu.com")) return "media";
    if (HOST.includes("reddit.com")) return "reddit";
    return "";
  }

  const CURRENT_PLATFORM = detectCurrentPlatform();
  if (!CURRENT_PLATFORM) return;

  // React/Vue controlled input/textarea native value setter
  function setNativeValue(el, value) {
    if (!el) return false;
    el.focus();
    const proto =
      el.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  // Dispatch realistic paste event into modern rich-text editors (Draft.js, ProseMirror, Quill, TipTap, Slate)
  function pasteIntoContentEditable(el, html, plainText) {
    if (!el) return false;
    el.focus();

    // Clear existing placeholder / empty draft if needed
    try {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (_e) {
      // ignore
    }

    // Method 1: Synthetic ClipboardEvent('paste') — cleanly handled by Draft.js (Zhihu), ProseMirror (WeChat/XHS), Quill
    let pasted = false;
    try {
      const dt = new DataTransfer();
      if (html) dt.setData("text/html", html);
      dt.setData("text/plain", plainText || "");
      const pasteEvent = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      el.dispatchEvent(pasteEvent);
      // Verify editor accepted content
      const len = (el.innerText || el.textContent || "").trim().length;
      if (len >= Math.min(20, (plainText || "").trim().length)) {
        pasted = true;
      }
    } catch (_e) {
      pasted = false;
    }

    // Method 2: execCommand insertHTML / insertText fallback
    if (!pasted) {
      try {
        document.execCommand("selectAll", false, null);
        if (html && CURRENT_PLATFORM !== "xiaohongshu") {
          pasted = document.execCommand("insertHTML", false, html);
        } else {
          pasted = document.execCommand("insertText", false, plainText || "");
        }
      } catch (_e) {
        pasted = false;
      }
    }

    // Method 3: Direct DOM fallback
    if (!pasted || (el.innerText || "").trim().length < 10) {
      if (html && CURRENT_PLATFORM !== "xiaohongshu") {
        el.innerHTML = html;
      } else {
        el.innerText = plainText || "";
      }
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    return true;
  }

  function findFirst(selectors, root = document) {
    for (const sel of selectors) {
      try {
        const el = root.querySelector(sel);
        if (el && isVisible(el)) return el;
      } catch (_e) {
        // ignore invalid selector
      }
    }
    return null;
  }

  function isVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      (rect.width > 0 || rect.height > 0)
    );
  }

  function findIframeEditorBody() {
    const iframes = Array.from(document.querySelectorAll("iframe"));
    for (const frame of iframes) {
      try {
        const doc = frame.contentDocument || frame.contentWindow?.document;
        if (!doc || !doc.body) continue;
        if (
          doc.body.isContentEditable ||
          doc.body.getAttribute("contenteditable") === "true" ||
          (frame.id || "").toLowerCase().includes("ueditor") ||
          (frame.id || "").toLowerCase().includes("edui")
        ) {
          return doc.body;
        }
      } catch (_e) {
        // cross-origin iframe
      }
    }
    return null;
  }

  function tryFillEditor(task) {
    const cleanTitle = (task.title || "").trim();
    const html = task.html || "";
    const plain = task.plainText || task.markdown || "";

    if (CURRENT_PLATFORM === "zhihu") {
      const titleEl = findFirst([
        'textarea[placeholder*="请输入标题"]',
        'textarea[placeholder*="标题"]',
        ".WriteIndex-titleInput textarea",
        "textarea.Input",
      ]);
      const bodyEl = findFirst([
        '.public-DraftEditor-content[contenteditable="true"]',
        '.ProseMirror[contenteditable="true"]',
        '.RichText[contenteditable="true"]',
        '[contenteditable="true"][role="textbox"]',
        '[contenteditable="true"]',
      ]);
      if (!titleEl && !bodyEl) return { ok: false, reason: "等待知乎编辑器加载（如未登录请先登录）..." };
      if (titleEl && cleanTitle) setNativeValue(titleEl, cleanTitle.slice(0, 100));
      if (bodyEl) pasteIntoContentEditable(bodyEl, html, plain);
      return { ok: true, filledTitle: Boolean(titleEl), filledBody: Boolean(bodyEl) };
    }

    if (CURRENT_PLATFORM === "wechat") {
      const titleEl = findFirst([
        "#title",
        'input[name="title"]',
        'textarea[placeholder*="标题"]',
        'input[placeholder*="请在这里输入标题"]',
      ]);
      const bodyEl =
        findFirst([
          '.ProseMirror[contenteditable="true"]',
          '#edui1_contentplaceholder [contenteditable="true"]',
          '.js_pmEditorArea [contenteditable="true"]',
          '[contenteditable="true"]',
        ]) || findIframeEditorBody();
      if (!titleEl && !bodyEl) {
        return {
          ok: false,
          reason: "当前在公众号后台首页，点击「草稿箱 → 新的创作」进入编辑页后将自动填入（或点「立即填入」）。",
        };
      }
      if (titleEl && cleanTitle) setNativeValue(titleEl, cleanTitle.slice(0, 64));
      if (bodyEl) pasteIntoContentEditable(bodyEl, html, plain);
      return { ok: true, filledTitle: Boolean(titleEl), filledBody: Boolean(bodyEl) };
    }

    if (CURRENT_PLATFORM === "baijiahao") {
      const titleEl = findFirst([
        'input[placeholder*="请输入标题"]',
        'textarea[placeholder*="请输入标题"]',
        'input[placeholder*="标题"]',
        'textarea[placeholder*="标题"]',
      ]);
      const bodyEl =
        findIframeEditorBody() ||
        findFirst([
          '.ProseMirror[contenteditable="true"]',
          '.ql-editor[contenteditable="true"]',
          '[contenteditable="true"]',
        ]);
      if (!titleEl && !bodyEl) {
        return { ok: false, reason: "等待百家号编辑器加载（如未登录请先登录账号）..." };
      }
      if (titleEl && cleanTitle) setNativeValue(titleEl, cleanTitle.slice(0, 64));
      if (bodyEl) pasteIntoContentEditable(bodyEl, html, plain);
      return { ok: true, filledTitle: Boolean(titleEl), filledBody: Boolean(bodyEl) };
    }

    if (CURRENT_PLATFORM === "xiaohongshu") {
      const titleEl = findFirst([
        'input[placeholder*="填写标题"]',
        'input[placeholder*="标题"]',
        'input.d-text',
      ]);
      const bodyEl = findFirst([
        "#post-textarea",
        '.ql-editor[contenteditable="true"]',
        '.tiptap.ProseMirror[contenteditable="true"]',
        '[contenteditable="true"][data-placeholder]',
        '[contenteditable="true"]',
      ]);
      if (!titleEl && !bodyEl) {
        return {
          ok: false,
          reason: "小红书需先切换「上传图文」并选一张封面图，出现输入框后将自动填入标题与正文！",
        };
      }
      const xhsTitle = (task.shortTitle || cleanTitle).slice(0, 20);
      if (titleEl && xhsTitle) setNativeValue(titleEl, xhsTitle);
      if (bodyEl) pasteIntoContentEditable(bodyEl, "", plain);
      return { ok: true, filledTitle: Boolean(titleEl), filledBody: Boolean(bodyEl) };
    }

    if (CURRENT_PLATFORM === "media") {
      const titleEl = findFirst([
        'input[placeholder*="请输入标题"]',
        'input[placeholder*="标题"]',
        'textarea[placeholder*="标题"]',
      ]);
      const bodyEl =
        findFirst([
          '.ql-editor[contenteditable="true"]',
          '.ProseMirror[contenteditable="true"]',
          '[contenteditable="true"]',
        ]) || findIframeEditorBody();
      if (!titleEl && !bodyEl) {
        return { ok: false, reason: "请登录搜狐号并进入「发布文章」编辑页，出现输入框后将自动填入。" };
      }
      if (titleEl && cleanTitle) setNativeValue(titleEl, cleanTitle.slice(0, 60));
      if (bodyEl) pasteIntoContentEditable(bodyEl, html, plain);
      return { ok: true, filledTitle: Boolean(titleEl), filledBody: Boolean(bodyEl) };
    }

    if (CURRENT_PLATFORM === "reddit") {
      const titleEl = findFirst([
        'textarea[name="title"]',
        'input[name="title"]',
        'textarea[placeholder*="Title"]',
      ]);
      const bodyEl = findFirst([
        'div[role="textbox"][contenteditable="true"]',
        'textarea[name="body"]',
        '[contenteditable="true"]',
      ]);
      if (!titleEl && !bodyEl) return { ok: false, reason: "等待 Reddit 发帖表单加载..." };
      if (titleEl && cleanTitle) setNativeValue(titleEl, cleanTitle.slice(0, 300));
      if (bodyEl) {
        if (bodyEl.tagName === "TEXTAREA") setNativeValue(bodyEl, task.markdown || plain);
        else pasteIntoContentEditable(bodyEl, html, plain);
      }
      return { ok: true, filledTitle: Boolean(titleEl), filledBody: Boolean(bodyEl) };
    }

    return { ok: false, reason: "暂未识别当前页面编辑器" };
  }

  async function copyRichContent(task) {
    const html = task.html || "";
    const plain = task.plainText || task.markdown || "";
    try {
      if (window.ClipboardItem && html && CURRENT_PLATFORM !== "xiaohongshu") {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([html], { type: "text/html" }),
            "text/plain": new Blob([plain], { type: "text/plain" }),
          }),
        ]);
        return true;
      }
    } catch (_e) {
      // fallback to plain text
    }
    try {
      await navigator.clipboard.writeText(plain);
      return true;
    } catch (_e) {
      return false;
    }
  }

  // Mount isolated Shadow DOM floating assistant dock
  function mountAssistantBar(task) {
    const EXISTING = document.getElementById("xingshu-sync-host");
    if (EXISTING) EXISTING.remove();

    const host = document.createElement("div");
    host.id = "xingshu-sync-host";
    host.style.cssText =
      "position:fixed;right:20px;bottom:20px;z-index:2147483647;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'PingFang SC','Microsoft YaHei',sans-serif;";
    const shadow = host.attachShadow({ mode: "open" });

    shadow.innerHTML = `
      <style>
        .card {
          width: 340px;
          background: rgba(9, 13, 24, 0.94);
          color: #f8fafc;
          border: 1px solid rgba(56, 189, 248, 0.35);
          border-radius: 14px;
          box-shadow: 0 20px 50px rgba(0,0,0,0.45);
          backdrop-filter: blur(14px);
          padding: 14px 16px;
          box-sizing: border-box;
        }
        .head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }
        .brand {
          display: flex;
          align-items: center;
          gap: 7px;
          font-size: 13px;
          font-weight: 600;
          letter-spacing: -0.01em;
        }
        .dot {
          width: 8px;
          height: 8px;
          border-radius: 999px;
          background: #38bdf8;
          box-shadow: 0 0 10px rgba(56,189,248,0.85);
        }
        .dot.ok { background: #34d399; box-shadow: 0 0 10px rgba(52,211,153,0.85); }
        .dot.warn { background: #fbbf24; box-shadow: 0 0 10px rgba(251,191,36,0.85); }
        .close {
          background: transparent;
          border: none;
          color: #94a3b8;
          cursor: pointer;
          font-size: 16px;
          line-height: 1;
          padding: 2px 4px;
          border-radius: 6px;
        }
        .close:hover { color: #fff; background: rgba(255,255,255,0.08); }
        .title {
          margin-top: 8px;
          font-size: 12.5px;
          color: #e2e8f0;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .status {
          margin-top: 6px;
          font-size: 12px;
          line-height: 1.5;
          color: #94a3b8;
        }
        .status.ok { color: #6ee7b7; }
        .status.warn { color: #fde68a; }
        .actions {
          margin-top: 12px;
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
        }
        button.btn {
          border-radius: 8px;
          border: 1px solid rgba(148,163,184,0.22);
          background: rgba(255,255,255,0.06);
          color: #f1f5f9;
          font-size: 12px;
          font-weight: 500;
          padding: 6px 10px;
          cursor: pointer;
          transition: background 120ms ease;
        }
        button.btn:hover { background: rgba(255,255,255,0.14); }
        button.btn.primary {
          background: linear-gradient(135deg, #0284c7, #38bdf8);
          border-color: transparent;
          color: #041322;
          font-weight: 600;
        }
        button.btn.primary:hover { filter: brightness(1.06); }
      </style>
      <div class="card">
        <div class="head">
          <div class="brand"><span class="dot" id="xs-dot"></span><span>星枢 GEO 同步助手</span></div>
          <button class="close" id="xs-close" title="关闭并清除本次任务">×</button>
        </div>
        <div class="title" id="xs-title"></div>
        <div class="status" id="xs-status">正在检测编辑器并自动填入草稿...</div>
        <div class="actions">
          <button class="btn primary" id="xs-fill">立即填入草稿</button>
          <button class="btn" id="xs-copy-title">复制标题</button>
          <button class="btn" id="xs-copy-body">复制排版正文</button>
        </div>
      </div>
    `;

    document.documentElement.appendChild(host);

    const dotEl = shadow.getElementById("xs-dot");
    const titleEl = shadow.getElementById("xs-title");
    const statusEl = shadow.getElementById("xs-status");
    titleEl.textContent = `待同步：${task.title || "未命名文案"}`;

    function setStatus(text, tone = "") {
      statusEl.textContent = text;
      statusEl.className = "status" + (tone ? " " + tone : "");
      dotEl.className = "dot" + (tone ? " " + tone : "");
    }

    shadow.getElementById("xs-close").addEventListener("click", () => {
      chrome.runtime.sendMessage({ action: "CLEAR_PENDING_SYNC" });
      host.remove();
    });

    shadow.getElementById("xs-fill").addEventListener("click", () => {
      const r = tryFillEditor(task);
      if (r.ok) {
        setStatus("已自动填入标题与排版正文！请检查格式与配图无误后手动点击发布。", "ok");
      } else {
        setStatus(r.reason || "暂未找到输入框，请进入发稿编辑页后重试。", "warn");
      }
    });

    shadow.getElementById("xs-copy-title").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(
          CURRENT_PLATFORM === "xiaohongshu"
            ? (task.shortTitle || task.title || "").slice(0, 20)
            : task.title || ""
        );
        setStatus("已复制标题到剪贴板。", "ok");
      } catch (_e) {
        setStatus("复制失败，请检查浏览器剪贴板权限。", "warn");
      }
    });

    shadow.getElementById("xs-copy-body").addEventListener("click", async () => {
      const ok = await copyRichContent(task);
      setStatus(
        ok
          ? "已复制带排版正文！在编辑框里按 Ctrl+V 即可无损还原格式。"
          : "复制失败，请点一下页面任意处后重试。",
        ok ? "ok" : "warn"
      );
    });

    return { setStatus, host };
  }

  function bootstrap() {
    chrome.storage.local.get("xingshu_pending_sync", (res) => {
      const task = res?.xingshu_pending_sync;
      if (!task || !task.createdAt) return;
      if (Date.now() - task.createdAt > MAX_AGE_MS) {
        chrome.runtime.sendMessage({ action: "CLEAR_PENDING_SYNC" });
        return;
      }
      if (task.platform && task.platform !== CURRENT_PLATFORM) return;

      const ui = mountAssistantBar(task);
      let filled = false;
      let attempts = 0;

      const attemptFill = () => {
        if (filled) return;
        attempts += 1;
        const r = tryFillEditor(task);
        if (r.ok) {
          filled = true;
          ui.setStatus(
            "已自动填入标题与排版正文！请检查无误后手动点击发布（如需重填可点下方按钮）。",
            "ok"
          );
          clearInterval(timer);
        } else if (attempts >= 3) {
          ui.setStatus(r.reason || "等待进入发文编辑页...", "warn");
        }
        if (attempts >= 40) {
          clearInterval(timer);
        }
      };

      // Poll every 1s for up to 40s to catch SPA editor mount or user switching to "上传图文"
      setTimeout(attemptFill, 900);
      const timer = setInterval(attemptFill, 1200);
    });
  }

  bootstrap();
})();

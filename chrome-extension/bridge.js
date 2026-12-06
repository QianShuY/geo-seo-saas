// 星枢 GEO 一键同步助手 — Dashboard Bridge Script (runs on localhost:3000)

(() => {
  const EXT_VERSION = "1.0.0";

  function announceReady() {
    try {
      document.documentElement.dataset.xingshuSyncExt = EXT_VERSION;
      window.postMessage(
        { type: "XINGSHU_EXT_READY", version: EXT_VERSION },
        "*"
      );
    } catch (_e) {
      // ignore
    }
  }

  announceReady();

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || typeof data !== "object") return;

    if (data.type === "XINGSHU_EXT_PING") {
      announceReady();
      return;
    }

    if (data.type === "XINGSHU_SYNC_PUBLISH" && data.payload) {
      try {
        chrome.runtime.sendMessage(
          { action: "SYNC_PUBLISH", payload: data.payload },
          (resp) => {
            const err = chrome.runtime.lastError?.message;
            window.postMessage(
              {
                type: "XINGSHU_SYNC_ACK",
                requestId: data.requestId || "",
                ok: Boolean(!err && resp?.ok),
                message: err || resp?.error || "已打开目标平台创作页，正在自动填入草稿...",
              },
              "*"
            );
          }
        );
      } catch (e) {
        window.postMessage(
          {
            type: "XINGSHU_SYNC_ACK",
            requestId: data.requestId || "",
            ok: false,
            message: String(e?.message || e || "插件通信失败，请刷新页面重试"),
          },
          "*"
        );
      }
    }
  });
})();

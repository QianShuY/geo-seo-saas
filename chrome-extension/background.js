// 星枢 GEO 一键同步助手 — Manifest V3 Background Service Worker

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.action === "SYNC_PUBLISH" && message.payload) {
    const task = {
      ...message.payload,
      createdAt: Date.now(),
    };
    chrome.storage.local.set({ xingshu_pending_sync: task }, () => {
      if (chrome.runtime.lastError) {
        sendResponse({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      const targetUrl = task.targetUrl || "https://zhuanlan.zhihu.com/write";
      chrome.tabs.create({ url: targetUrl, active: true }, (tab) => {
        if (chrome.runtime.lastError) {
          sendResponse({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          sendResponse({ ok: true, tabId: tab?.id || null });
        }
      });
    });
    return true; // keep async channel open
  }

  if (message.action === "CLEAR_PENDING_SYNC") {
    chrome.storage.local.remove("xingshu_pending_sync", () => {
      sendResponse({ ok: true });
    });
    return true;
  }

  return false;
});

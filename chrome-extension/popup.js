const PLATFORM_NAMES = {
  zhihu: "知乎专栏",
  wechat: "微信公众号",
  baijiahao: "百家号",
  xiaohongshu: "小红书",
  media: "搜狐号/媒体",
  reddit: "Reddit",
};

function refreshPopup() {
  chrome.storage.local.get("xingshu_pending_sync", (res) => {
    const box = document.getElementById("task-box");
    const task = res?.xingshu_pending_sync;
    if (task && task.title) {
      const pName = PLATFORM_NAMES[task.platform] || task.platform || "外部平台";
      box.textContent = `待同步平台：${pName}\n标题：${task.title}`;
      box.style.whiteSpace = "pre-line";
    } else {
      box.textContent = "当前无待同步任务。请在星枢「外部信源与分发」点击「一键同步到平台草稿箱」。";
    }
  });
}

document.getElementById("open-app").addEventListener("click", () => {
  chrome.tabs.create({ url: "http://localhost:3000/citations", active: true });
});

document.getElementById("clear-task").addEventListener("click", () => {
  chrome.runtime.sendMessage({ action: "CLEAR_PENDING_SYNC" }, () => {
    refreshPopup();
  });
});

refreshPopup();

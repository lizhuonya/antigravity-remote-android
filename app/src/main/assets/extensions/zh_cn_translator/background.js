let zhEnabled = true;
let nativePort = null;

// 在扩展独立后台上下文中维护完成防抖计时器，不受网页切后台定时器节流影响
let completionTimer = null;
let lastActivityTitle = "反重力远程控制";
let lastActivitySnippet = "";
let hasActiveGeneration = false;
let lastNotifyTime = 0;

function broadcastState() {
  browser.tabs.query({}).then((tabs) => {
    for (const tab of tabs) {
      if (tab.id !== undefined) {
        browser.tabs.sendMessage(tab.id, {
          type: "TRANSLATOR_STATE",
          enabled: zhEnabled
        }).catch(() => {});
      }
    }
  }).catch(() => {});
}

function postNative(payload) {
  if (!nativePort) return;
  try {
    nativePort.postMessage(payload);
  } catch (_) {}
}

function scheduleCompletionCheck(delayMs) {
  if (completionTimer) {
    clearTimeout(completionTimer);
    completionTimer = null;
  }
  completionTimer = setTimeout(() => {
    completionTimer = null;
    if (!hasActiveGeneration) return;
    hasActiveGeneration = false;
    const now = Date.now();
    if (now - lastNotifyTime < 6000) return;
    lastNotifyTime = now;

    const body = lastActivitySnippet
      ? lastActivitySnippet
      : "当前会话任务已执行完成，点击查看结果";
    postNative({
      type: "TASK_EVENT",
      event: "COMPLETED",
      title: lastActivityTitle || "反重力远程控制",
      body: body
    });
  }, delayMs);
}

function connectNativeHost() {
  try {
    nativePort = browser.runtime.connectNative("antigravity_translator");
    nativePort.onMessage.addListener((msg) => {
      if (msg && msg.type === "SET_ENABLED") {
        zhEnabled = Boolean(msg.enabled);
        broadcastState();
      }
    });
    nativePort.onDisconnect.addListener(() => {
      nativePort = null;
      setTimeout(connectNativeHost, 2000);
    });
    nativePort.postMessage({ type: "READY" });
  } catch (_) {}
}

browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return false;
  if (msg.type === "GET_STATE") {
    sendResponse({ enabled: zhEnabled });
    return true;
  }
  if (msg.type === "AGENT_ACTIVITY") {
    hasActiveGeneration = true;
    if (msg.title) lastActivityTitle = msg.title;
    if (msg.snippet) lastActivitySnippet = msg.snippet;
    // 如果仍检测到明显运行中（如停止按钮/加载动画），延长等待窗口；否则 3.5 秒静默即判定完成
    const delay = msg.stillWorking ? 6500 : 3500;
    scheduleCompletionCheck(delay);
    return false;
  }
  if (msg.type === "AGENT_STOPPED") {
    if (hasActiveGeneration) {
      if (msg.title) lastActivityTitle = msg.title;
      if (msg.snippet) lastActivitySnippet = msg.snippet;
      scheduleCompletionCheck(2000);
    }
    return false;
  }
  if ((msg.type === "STATS" || msg.type === "TASK_EVENT") && nativePort) {
    postNative(msg);
  }
  return false;
});

connectNativeHost();

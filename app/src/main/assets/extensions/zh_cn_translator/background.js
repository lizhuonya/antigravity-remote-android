let zhEnabled = true;
let nativePort = null;
let hotDictVersion = "";
let hotDictData = null;
let currentTheme = null;

// 严格状态机：仅在真实运行态结束后稳定空闲时触发 1 次完成通知，绝不因文字变动误报
let completionTimer = null;
let armedExpireTimer = null;
let lastActivityTitle = "反重力远程控制";
let lastActivitySnippet = "";
let isAgentWorking = false;
let nativeWakeActive = false;
let lastCompletedNotifyAt = 0;
let lastApprovalNotifyAt = 0;

function broadcastMessage(payload) {
  browser.tabs.query({}).then((tabs) => {
    for (const tab of tabs) {
      if (tab.id !== undefined) {
        browser.tabs.sendMessage(tab.id, payload).catch(() => {});
      }
    }
  }).catch(() => {});
}

function broadcastState() {
  broadcastMessage({
    type: "TRANSLATOR_STATE",
    enabled: zhEnabled
  });
}

function broadcastHotDict() {
  if (!hotDictData) return;
  broadcastMessage({
    type: "HOT_DICT_UPDATE",
    version: hotDictVersion,
    data: hotDictData
  });
}

function broadcastTheme() {
  if (!currentTheme) return;
  broadcastMessage({
    type: "THEME_UPDATE",
    theme: currentTheme
  });
}

function postNative(payload) {
  if (!nativePort) return;
  try {
    nativePort.postMessage(payload);
  } catch (_) {}
}

function setNativeWorkingState(working, title) {
  if (nativeWakeActive === working) return;
  nativeWakeActive = working;
  postNative({
    type: "AGENT_RUNTIME_STATE",
    working: working,
    title: title || lastActivityTitle || "反重力远程控制"
  });
}

function cancelArmedExpireTimer() {
  if (armedExpireTimer) {
    clearTimeout(armedExpireTimer);
    armedExpireTimer = null;
  }
}

function cancelCompletionTimer() {
  if (completionTimer) {
    clearTimeout(completionTimer);
    completionTimer = null;
  }
}

function scheduleCompletionConfirm(delayMs) {
  cancelCompletionTimer();
  completionTimer = setTimeout(() => {
    completionTimer = null;
    if (!isAgentWorking) return;
    isAgentWorking = false;
    setNativeWorkingState(false, lastActivityTitle);
    const now = Date.now();
    if (now - lastCompletedNotifyAt < 12000) return;
    lastCompletedNotifyAt = now;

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

function loadStoredState() {
  if (!browser.storage || !browser.storage.local) return Promise.resolve();
  return browser.storage.local.get(["hotDictVersion", "hotDictData", "currentTheme"]).then((res) => {
    if (res && res.hotDictData && typeof res.hotDictData === "object") {
      hotDictVersion = String(res.hotDictVersion || "");
      hotDictData = res.hotDictData;
    }
    if (res && res.currentTheme && typeof res.currentTheme === "object") {
      currentTheme = res.currentTheme;
    }
  }).catch(() => {});
}

function saveAndApplyHotDict(version, dictJsonStr) {
  try {
    const parsed = typeof dictJsonStr === "string" ? JSON.parse(dictJsonStr) : dictJsonStr;
    if (!parsed || !parsed.exact) return;
    hotDictVersion = String(version || parsed.releaseTag || parsed.version || "");
    hotDictData = parsed;
    if (browser.storage && browser.storage.local) {
      browser.storage.local.set({
        hotDictVersion: hotDictVersion,
        hotDictData: hotDictData
      }).catch(() => {});
    }
    broadcastHotDict();
  } catch (_) {}
}

function connectNativeHost() {
  try {
    nativePort = browser.runtime.connectNative("antigravity_translator");
    nativePort.onMessage.addListener((msg) => {
      if (!msg) return;
      if (msg.type === "SET_ENABLED") {
        zhEnabled = Boolean(msg.enabled);
        broadcastState();
      } else if (msg.type === "APPLY_HOT_DICT") {
        saveAndApplyHotDict(msg.version, msg.dictJson);
      } else if (msg.type === "SET_THEME" && msg.theme) {
        currentTheme = msg.theme;
        if (browser.storage && browser.storage.local) {
          browser.storage.local.set({ currentTheme: currentTheme }).catch(() => {});
        }
        broadcastTheme();
      } else if (msg.type === "INSERT_VOICE_TEXT" && msg.text) {
        broadcastMessage({
          type: "INSERT_VOICE_TEXT",
          requestId: msg.requestId || "",
          text: String(msg.text)
        });
      }
    });
    nativePort.onDisconnect.addListener(() => {
      nativePort = null;
      setTimeout(connectNativeHost, 2000);
    });
    nativePort.postMessage({
      type: "READY",
      hotDictVersion: hotDictVersion
    });
  } catch (_) {}
}

browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return false;
  if (msg.type === "GET_STATE") {
    sendResponse({
      enabled: zhEnabled,
      hotDictVersion: hotDictVersion,
      hasHotDict: Boolean(hotDictData)
    });
    return true;
  }
  if (msg.type === "GET_HOT_DICT") {
    sendResponse({
      version: hotDictVersion,
      data: hotDictData
    });
    return true;
  }
  if (msg.type === "GET_THEME") {
    sendResponse({
      theme: currentTheme
    });
    return true;
  }
  if (msg.type === "AGENT_RESET" || msg.type === "AGENT_CANCELLED") {
    cancelCompletionTimer();
    cancelArmedExpireTimer();
    isAgentWorking = false;
    setNativeWorkingState(false, lastActivityTitle);
    return false;
  }
  if (msg.type === "AGENT_ARMED") {
    // 用户点击发送后提前唤醒锁屏保活（最多 15 秒等待真正进入 WORKING，防止秒锁屏漏接任务）
    if (msg.title) lastActivityTitle = msg.title;
    setNativeWorkingState(true, lastActivityTitle);
    cancelArmedExpireTimer();
    armedExpireTimer = setTimeout(() => {
      armedExpireTimer = null;
      if (!isAgentWorking) {
        setNativeWorkingState(false, lastActivityTitle);
      }
    }, 15000);
    return false;
  }
  if (msg.type === "AGENT_WORKING") {
    cancelCompletionTimer();
    cancelArmedExpireTimer();
    isAgentWorking = true;
    if (msg.title) lastActivityTitle = msg.title;
    setNativeWorkingState(true, lastActivityTitle);
    return false;
  }
  if (msg.type === "AGENT_IDLE_CANDIDATE") {
    if (isAgentWorking) {
      if (msg.title) lastActivityTitle = msg.title;
      if (msg.snippet) lastActivitySnippet = msg.snippet;
      // 稳定空闲 2.2~2.8 秒确认（过滤多轮工具调用之间停止按钮偶发闪烁）
      scheduleCompletionConfirm(msg.sendReady ? 2200 : 2800);
    }
    return false;
  }
  if (msg.type === "TASK_EVENT" && nativePort) {
    if (msg.event === "APPROVAL") {
      // 等待审批时取消完成确认计时器，释放锁屏唤醒并避免同时弹出两条通知
      cancelCompletionTimer();
      cancelArmedExpireTimer();
      isAgentWorking = false;
      setNativeWorkingState(false, lastActivityTitle);
      const now = Date.now();
      if (now - lastApprovalNotifyAt < 15000) return false;
      lastApprovalNotifyAt = now;
    }
    postNative(msg);
    return false;
  }
  if (msg.type === "STATS" && nativePort) {
    postNative(msg);
  }
  if (msg.type === "VOICE_TEXT_ACK" && msg.handled && nativePort) {
    postNative({
      type: "VOICE_TEXT_RESULT",
      requestId: msg.requestId || "",
      handled: true
    });
  }
  return false;
});

loadStoredState().then(() => {
  connectNativeHost();
});

let zhEnabled = true;
let nativePort = null;
let hotDictVersion = "";
let hotDictData = null;
let currentTheme = null;
const appliedCssByTab = new Map();

// 在扩展独立后台上下文中维护完成防抖计时器，不受网页切后台定时器节流影响
let completionTimer = null;
let lastActivityTitle = "反重力远程控制";
let lastActivitySnippet = "";
let hasActiveGeneration = false;
let lastNotifyTime = 0;

function isExcludedUrl(url) {
  if (!url) return true;
  try {
    const u = new URL(url);
    const h = u.hostname || "";
    if (
      h === "accounts.google.com" ||
      h === "myaccount.google.com" ||
      h === "gds.google.com" ||
      h === "accounts.youtube.com"
    ) {
      return true;
    }
    return u.protocol !== "https:" && u.protocol !== "http:";
  } catch (_) {
    return true;
  }
}

function buildEngineThemeCss(cfg) {
  if (!cfg || typeof cfg !== "object") return "";
  const bg = cfg.bg || "#0D1118";
  const surface = cfg.surface || "#151C28";
  const border = cfg.border || "#253143";
  const accent = cfg.accent || "#7AA8F8";
  const isLight = Boolean(cfg.isLight);
  const scaleMode = cfg.fontScaleMode || "standard";
  const rootPct = scaleMode === "compact" ? "88%" : scaleMode === "comfortable" ? "116%" : "100%";

  const paletteRules = isLight
    ? `
      html {
        color-scheme: light !important;
        filter: invert(0.925) hue-rotate(180deg) brightness(1.04) contrast(0.96) !important;
        background-color: #0a0c10 !important;
      }
      img, video, picture, canvas, [style*="background-image"] {
        filter: invert(1) hue-rotate(180deg) !important;
      }
    `
    : `
      html, body, #root, #app, main, [role="main"] {
        color-scheme: dark !important;
        background-color: ${bg} !important;
      }
      [data-agy-bg="base"] {
        background-color: ${bg} !important;
      }
      [data-agy-bg="surface"] {
        background-color: ${surface} !important;
        border-color: ${border} !important;
      }
      header, nav, aside, [role="dialog"], [role="menu"] {
        border-color: ${border} !important;
      }
    `;

  return `
    html {
      font-size: ${rootPct} !important;
      -webkit-font-smoothing: antialiased !important;
    }
    ${paletteRules}
    pre {
      border-radius: 14px !important;
      border: 1px solid ${border} !important;
      background-color: ${isLight ? "rgba(0,0,0,0.06)" : surface} !important;
      overflow-x: auto !important;
      -webkit-overflow-scrolling: touch !important;
    }
    textarea, [contenteditable="true"] {
      caret-color: ${accent} !important;
    }
    ::-webkit-scrollbar {
      width: 4px !important;
      height: 4px !important;
    }
    ::-webkit-scrollbar-thumb {
      background: ${border} !important;
      border-radius: 999px !important;
    }
    ::selection {
      background: ${accent}44 !important;
    }
  `;
}

async function applyThemeCssToTab(tabId, url) {
  if (tabId === undefined || tabId === null) return;
  const prevCss = appliedCssByTab.get(tabId);
  if (prevCss && browser.tabs && browser.tabs.removeCSS) {
    try {
      await browser.tabs.removeCSS(tabId, { code: prevCss, allFrames: true });
    } catch (_) {}
    appliedCssByTab.delete(tabId);
  }
  if (!currentTheme || isExcludedUrl(url)) return;
  const css = buildEngineThemeCss(currentTheme);
  if (!css || !browser.tabs || !browser.tabs.insertCSS) return;
  try {
    await browser.tabs.insertCSS(tabId, {
      code: css,
      allFrames: true,
      runAt: "document_start"
    });
    appliedCssByTab.set(tabId, css);
  } catch (_) {}
}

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
  browser.tabs.query({}).then((tabs) => {
    for (const tab of tabs) {
      if (tab.id !== undefined) {
        applyThemeCssToTab(tab.id, tab.url);
        browser.tabs.sendMessage(tab.id, {
          type: "THEME_UPDATE",
          theme: currentTheme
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

// 每次标签页加载或刷新时自动通过引擎级 insertCSS 应用当前主题（100% 绕过页面 CSP）
if (browser.tabs && browser.tabs.onUpdated) {
  browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === "loading" || changeInfo.status === "complete") {
      const url = changeInfo.url || (tab && tab.url) || "";
      if (currentTheme && !isExcludedUrl(url)) {
        applyThemeCssToTab(tabId, url);
      }
    }
  });
}

if (browser.tabs && browser.tabs.onRemoved) {
  browser.tabs.onRemoved.addListener((tabId) => {
    appliedCssByTab.delete(tabId);
  });
}

browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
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
    if (sender && sender.tab && sender.tab.id !== undefined) {
      applyThemeCssToTab(sender.tab.id, sender.tab.url);
    }
    sendResponse({
      theme: currentTheme
    });
    return true;
  }
  if (msg.type === "AGENT_ACTIVITY") {
    hasActiveGeneration = true;
    if (msg.title) lastActivityTitle = msg.title;
    if (msg.snippet) lastActivitySnippet = msg.snippet;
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

loadStoredState().then(() => {
  connectNativeHost();
});

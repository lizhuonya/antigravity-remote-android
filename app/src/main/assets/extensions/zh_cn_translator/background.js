let zhEnabled = true;
let nativePort = null;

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
  } catch (e) {
    // 忽略连接失败，默认开启汉化
  }
}

browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "GET_STATE") {
    sendResponse({ enabled: zhEnabled });
    return true;
  }
  return false;
});

connectNativeHost();

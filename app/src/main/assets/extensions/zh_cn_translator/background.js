let zhEnabled = true;
let nativePort = null;
const memCache = new Map();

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
    // 忽略连接失败，content.js 默认开启汉化
  }
}

async function fetchGoogleTranslate(text) {
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=" +
    encodeURIComponent(text);
  const resp = await fetch(url);
  if (!resp.ok) throw new Error("HTTP " + resp.status);
  const data = await resp.json();
  if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
  let out = "";
  for (const seg of data[0]) {
    if (Array.isArray(seg) && typeof seg[0] === "string") {
      out += seg[0];
    }
  }
  return out.trim() || null;
}

async function translateBatch(items) {
  const results = {};
  const pending = [];

  for (const item of items) {
    if (typeof item !== "string" || !item.trim()) continue;
    if (memCache.has(item)) {
      results[item] = memCache.get(item);
    } else {
      pending.push(item);
    }
  }

  if (pending.length === 0) return results;

  // 合并批量请求加速（用极少冲突的标记分隔），失败或条目数不匹配时降级逐条翻译
  const SEP = "\n|||AG_SEP|||\n";
  if (pending.length > 1) {
    try {
      const joined = pending.join(SEP);
      if (joined.length <= 1600) {
        const translated = await fetchGoogleTranslate(joined);
        if (translated) {
          const parts = translated.split(/\s*\|\|\|\s*AG_SEP\s*\|\|\|\s*/i);
          if (parts.length === pending.length) {
            for (let i = 0; i < pending.length; i++) {
              const t = parts[i].trim();
              if (t && t !== pending[i]) {
                memCache.set(pending[i], t);
                results[pending[i]] = t;
              }
            }
            return results;
          }
        }
      }
    } catch (_) {
      // 降级逐条翻译
    }
  }

  // 逐条并发（限流 4 个并发）
  const queue = pending.slice();
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length > 0) {
      const orig = queue.shift();
      try {
        const t = await fetchGoogleTranslate(orig);
        if (t && t !== orig) {
          memCache.set(orig, t);
          results[orig] = t;
        }
      } catch (_) {
        // 网络不可用时忽略
      }
    }
  });
  await Promise.all(workers);
  return results;
}

browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return false;
  if (msg.type === "GET_STATE") {
    sendResponse({ enabled: zhEnabled });
    return true;
  }
  if (msg.type === "TRANSLATE_BATCH" && Array.isArray(msg.items)) {
    translateBatch(msg.items)
      .then((translations) => sendResponse({ translations }))
      .catch(() => sendResponse({ translations: {} }));
    return true;
  }
  if ((msg.type === "STATS" || msg.type === "TASK_EVENT") && nativePort) {
    try {
      nativePort.postMessage(msg);
    } catch (_) {}
  }
  return false;
});

connectNativeHost();

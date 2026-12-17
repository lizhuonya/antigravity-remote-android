(() => {
  "use strict";
  if (window.__AGY_NET_DEDUP_INSTALLED__) return;
  window.__AGY_NET_DEDUP_INSTALLED__ = true;

  const DEDUP_WINDOW_MS = 25000;
  const recentSends = new Map(); // key -> { ts, status, contentType, bodyBytes }

  // 仅针对可能携带“发送用户消息”的 POST 接口生效，绝不误伤轮询/轨迹拉取/状态同步
  const SEND_URL_RE = /(SendUserCascadeMessage|SendMessage|UserCascadeMessage|QueueMessage|SubmitMessage|batchexecute|StartCascade)/i;
  const SAFE_IGNORE_URL_RE = /(GetCascade|ListCascade|StreamCascade|Heartbeat|Telemetry|LogEvent|Metrics|Auth|Token|Upload|Media)/i;

  function pruneOld(now) {
    for (const [k, v] of recentSends.entries()) {
      if (now - v.ts > DEDUP_WINDOW_MS) {
        recentSends.delete(k);
      }
    }
  }

  function getLastComposerAnchor(now) {
    try {
      const ds = document.documentElement && document.documentElement.dataset;
      if (!ds) return "";
      const at = parseInt(ds.agyLastSendAt || "0", 10);
      const txt = (ds.agyLastSendText || "").trim();
      if (txt && at > 0 && now - at <= DEDUP_WINDOW_MS) {
        return txt;
      }
    } catch (_) {}
    return "";
  }

  function extractBodyText(body) {
    try {
      if (!body) return "";
      if (typeof body === "string") return body;
      if (body instanceof URLSearchParams) return body.toString();
      if (body instanceof ArrayBuffer) {
        return new TextDecoder("utf-8", { fatal: false }).decode(new Uint8Array(body));
      }
      if (ArrayBuffer.isView(body)) {
        return new TextDecoder("utf-8", { fatal: false }).decode(
          new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
        );
      }
    } catch (_) {}
    return "";
  }

  function simpleHash(str) {
    let h = 2166136261;
    const len = Math.min(str.length, 4096);
    for (let i = 0; i < len; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16) + "_" + str.length;
  }

  function normalizeUrlBase(url) {
    try {
      const u = new URL(url, window.location.href);
      return u.origin + u.pathname;
    } catch (_) {
      return String(url || "").split("?")[0];
    }
  }

  function computeSendDedupKey(method, url, body) {
    if (!method || method.toUpperCase() !== "POST") return null;
    if (!url || SAFE_IGNORE_URL_RE.test(url)) return null;

    const now = Date.now();
    const urlMatched = SEND_URL_RE.test(url);
    const anchorText = getLastComposerAnchor(now);

    if (!urlMatched && !anchorText) return null;

    const bodyText = extractBodyText(body);
    if (!bodyText || bodyText.length < 4) return null;

    const urlBase = normalizeUrlBase(url);

    // 优先用用户刚发出的真实文本作为去重锚点（即使重试请求更换了 requestId/timestamp 也能 100% 命中）
    if (anchorText) {
      const probe = anchorText.length > 24 ? anchorText.slice(0, 24) : anchorText;
      const encodedProbe = encodeURIComponent(probe);
      if (bodyText.includes(probe) || (encodedProbe !== probe && bodyText.includes(encodedProbe))) {
        return urlBase + "::TXT::" + simpleHash(anchorText);
      }
    }

    // 兜底：命中明确发消息接口 URL 时，按请求体哈希去重
    if (urlMatched && !/batchexecute/i.test(url)) {
      return urlBase + "::RAW::" + simpleHash(bodyText);
    }

    return null;
  }

  function buildSyntheticFetchResponse(cached) {
    const ct = (cached && cached.contentType) || "application/json; charset=utf-8";
    const status = (cached && cached.status) || 200;
    const payload = cached && cached.bodyBytes ? cached.bodyBytes.slice(0) : "{}";
    return new Response(payload, {
      status: status,
      statusText: "OK",
      headers: { "content-type": ct, "x-agy-dedup": "1" }
    });
  }

  // ==================== 1. Hook window.fetch ====================
  if (typeof window.fetch === "function") {
    const origFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      try {
        const url = typeof input === "string" ? input : (input && input.url) || "";
        const method = (init && init.method) || (input && typeof input !== "string" && input.method) || "GET";
        const body = init && init.body !== undefined ? init.body : null;
        const dedupKey = computeSendDedupKey(method, url, body);

        if (dedupKey) {
          const now = Date.now();
          pruneOld(now);
          const existing = recentSends.get(dedupKey);
          if (existing && now - existing.ts <= DEDUP_WINDOW_MS) {
            return Promise.resolve(buildSyntheticFetchResponse(existing));
          }
          const entry = { ts: now, status: 200, contentType: "application/json", bodyBytes: null };
          recentSends.set(dedupKey, entry);

          return origFetch(input, init).then((res) => {
            try {
              if (res && res.ok) {
                entry.status = res.status;
                entry.contentType = res.headers.get("content-type") || entry.contentType;
                res.clone().arrayBuffer().then((buf) => {
                  if (buf && buf.byteLength <= 262144) {
                    entry.bodyBytes = new Uint8Array(buf);
                  }
                }).catch(() => {});
              }
            } catch (_) {}
            return res;
          });
        }
      } catch (_) {}
      return origFetch(input, init);
    };
  }

  // ==================== 2. Hook XMLHttpRequest ====================
  if (typeof XMLHttpRequest !== "undefined" && XMLHttpRequest.prototype) {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function (method, url) {
      try {
        this.__agyMethod = method;
        this.__agyUrl = typeof url === "string" ? url : String(url || "");
      } catch (_) {}
      return origOpen.apply(this, arguments);
    };

    XMLHttpRequest.prototype.send = function (body) {
      try {
        const dedupKey = computeSendDedupKey(this.__agyMethod, this.__agyUrl, body);
        if (dedupKey) {
          const now = Date.now();
          pruneOld(now);
          const existing = recentSends.get(dedupKey);
          if (existing && now - existing.ts <= DEDUP_WINDOW_MS) {
            const xhr = this;
            setTimeout(() => {
              try {
                Object.defineProperty(xhr, "readyState", { configurable: true, get: () => 4 });
                Object.defineProperty(xhr, "status", { configurable: true, get: () => existing.status || 200 });
                Object.defineProperty(xhr, "statusText", { configurable: true, get: () => "OK" });
                Object.defineProperty(xhr, "responseText", { configurable: true, get: () => "{}" });
                Object.defineProperty(xhr, "response", { configurable: true, get: () => "{}" });
                if (typeof xhr.onreadystatechange === "function") xhr.onreadystatechange(new Event("readystatechange"));
                if (typeof xhr.onload === "function") xhr.onload(new ProgressEvent("load"));
                if (typeof xhr.onloadend === "function") xhr.onloadend(new ProgressEvent("loadend"));
                xhr.dispatchEvent(new Event("readystatechange"));
                xhr.dispatchEvent(new ProgressEvent("load"));
                xhr.dispatchEvent(new ProgressEvent("loadend"));
              } catch (_) {}
            }, 20);
            return;
          }
          recentSends.set(dedupKey, { ts: now, status: 200, contentType: "application/json", bodyBytes: null });
        }
      } catch (_) {}
      return origSend.apply(this, arguments);
    };
  }
})();

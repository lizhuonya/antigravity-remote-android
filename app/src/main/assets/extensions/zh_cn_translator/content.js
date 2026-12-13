(() => {
  "use strict";

  const host = (window.location && window.location.hostname) || "";
  if (
    host === "accounts.google.com" ||
    host === "myaccount.google.com" ||
    host === "gds.google.com" ||
    host === "accounts.youtube.com"
  ) {
    return;
  }

  // ==================== 1. 专业汉化引擎开关同步与状态上报 ====================
  function syncDisabledFlag(enabled) {
    try {
      const prevDisabled = localStorage.getItem("agy_zh_disabled") === "1";
      const nextDisabled = !enabled;
      localStorage.setItem("agy_zh_disabled", nextDisabled ? "1" : "0");
      if (prevDisabled !== nextDisabled) {
        window.location.reload();
      }
    } catch (_) {}
  }

  function applyHotDictData(data) {
    if (!data || !data.exact) return;
    try {
      const dbg = window.__AGY_ZH_DEBUG__;
      if (dbg && typeof dbg.reloadData === "function") {
        dbg.reloadData(data);
        setTimeout(reportEngineStats, 300);
      }
    } catch (_) {}
  }

  function reportEngineStats() {
    if (typeof browser === "undefined" || !browser.runtime) return;
    try {
      const dbg = window.__AGY_ZH_DEBUG__;
      if (dbg && typeof dbg.stats === "function") {
        const s = dbg.stats();
        browser.runtime.sendMessage({
          type: "STATS",
          dictSize: s.dictSize || 0,
          count: s.cacheSize || 0,
          dictVersion: s.dictVersion || "",
          host: host
        }).catch(() => {});
      }
    } catch (_) {}
  }

  if (typeof browser !== "undefined" && browser.runtime) {
    browser.runtime.onMessage.addListener((msg) => {
      if (!msg) return;
      if (msg.type === "TRANSLATOR_STATE") {
        syncDisabledFlag(Boolean(msg.enabled));
      } else if (msg.type === "HOT_DICT_UPDATE" && msg.data) {
        applyHotDictData(msg.data);
      }
    });

    browser.runtime.sendMessage({ type: "GET_STATE" })
      .then((res) => {
        if (res && typeof res.enabled === "boolean") {
          syncDisabledFlag(res.enabled);
        }
        if (res && res.hasHotDict) {
          return browser.runtime.sendMessage({ type: "GET_HOT_DICT" });
        }
        return null;
      })
      .then((dictRes) => {
        if (dictRes && dictRes.data) {
          applyHotDictData(dictRes.data);
        }
      })
      .catch(() => {});
  }

  setTimeout(reportEngineStats, 1200);
  setInterval(reportEngineStats, 5000);

  // ==================== 2. 高可靠流式内容增量 + 状态监测（通知 background.js 独立计时） ====================
  const pageBootTime = Date.now();
  let lastUrl = window.location.href;
  let routeIgnoreUntil = pageBootTime + 4500;
  let lastSentActivityAt = 0;
  let prevHasApproval = false;
  let prevStillWorking = false;

  const STOP_ARIA_RE = /(stop|cancel|abort|停止|取消|中止)/i;
  const APPROVAL_BTN_RE = /^(approve|allow|allow once|allow always|proceed|accept|批准|允许|仅允许本次|始终允许|继续执行|接受)$/i;

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function detectControlSignals() {
    let stillWorking = false;
    let hasApproval = false;
    if (!document.body) return { stillWorking, hasApproval };

    const buttons = document.body.querySelectorAll("button, [role='button']");
    for (const btn of buttons) {
      if (!isElementVisible(btn)) continue;
      const aria = (btn.getAttribute("aria-label") || btn.getAttribute("title") || "").trim();
      const txt = (btn.textContent || "").trim();
      if (
        (aria && STOP_ARIA_RE.test(aria) && /(generat|response|agent|stream|停止|中止)/i.test(aria)) ||
        (txt && txt.length <= 16 && /^(stop|stop generating|停止|停止生成)$/i.test(txt))
      ) {
        stillWorking = true;
      }
      if (txt && txt.length <= 20 && APPROVAL_BTN_RE.test(txt)) {
        hasApproval = true;
      }
    }

    if (!stillWorking) {
      const spinners = document.body.querySelectorAll("[class*='animate-spin'], [class*='spinner'], [role='progressbar']");
      for (const sp of spinners) {
        if (isElementVisible(sp)) {
          stillWorking = true;
          break;
        }
      }
    }
    return { stillWorking, hasApproval };
  }

  function extractSnippetFromMutations(mutations) {
    let best = "";
    for (let i = mutations.length - 1; i >= 0; i--) {
      const m = mutations[i];
      if (m.type === "characterData" && m.target && m.target.nodeValue) {
        const s = m.target.nodeValue.trim();
        if (s.length >= 6) {
          best = s;
          break;
        }
      }
      if (m.type === "childList" && m.addedNodes && m.addedNodes.length > 0) {
        for (let j = m.addedNodes.length - 1; j >= 0; j--) {
          const n = m.addedNodes[j];
          const txt = (n.textContent || "").trim();
          if (txt.length >= 6) {
            best = txt;
            break;
          }
        }
        if (best) break;
      }
    }
    if (!best) return "";
    const singleLine = best.replace(/\s+/g, " ").trim();
    return singleLine.length > 72 ? singleLine.slice(0, 72) + "..." : singleLine;
  }

  function sendMsg(payload) {
    if (typeof browser !== "undefined" && browser.runtime) {
      browser.runtime.sendMessage(payload).catch(() => {});
    }
  }

  function startStreamObserver() {
    if (!document.body) {
      setTimeout(startStreamObserver, 300);
      return;
    }

    const mo = new MutationObserver((mutations) => {
      const now = Date.now();
      if (window.location.href !== lastUrl) {
        lastUrl = window.location.href;
        routeIgnoreUntil = now + 3500;
        return;
      }
      if (now < routeIgnoreUntil) return;

      // 忽略用户自己在输入框里打字引起的 DOM 变动
      const activeEl = document.activeElement;
      const isUserTyping =
        activeEl &&
        (activeEl.tagName === "TEXTAREA" ||
          activeEl.tagName === "INPUT" ||
          activeEl.isContentEditable);

      let addedChars = 0;
      for (const m of mutations) {
        if (isUserTyping && activeEl && activeEl.contains(m.target)) continue;
        if (m.type === "characterData" && m.target && m.target.nodeValue) {
          addedChars += m.target.nodeValue.trim().length;
        } else if (m.type === "childList" && m.addedNodes.length > 0) {
          for (const n of m.addedNodes) {
            if (n.nodeType === Node.ELEMENT_NODE) {
              const tag = n.tagName;
              if (tag === "SCRIPT" || tag === "STYLE") continue;
            }
            const t = (n.textContent || "").trim();
            if (t.length > 0) addedChars += t.length;
          }
        }
      }

      if (addedChars < 4) return;

      // 节流：每 800ms 最多上报一次活跃心跳给 background.js
      if (now - lastSentActivityAt < 800) return;
      lastSentActivityAt = now;

      const sig = detectControlSignals();
      const snippet = extractSnippetFromMutations(mutations);

      if (sig.hasApproval && !prevHasApproval) {
        sendMsg({
          type: "TASK_EVENT",
          event: "APPROVAL",
          title: document.title || "反重力远程控制",
          body: "智能体正在等待你的审批或权限确认，点击立即处理"
        });
      }
      prevHasApproval = sig.hasApproval;
      prevStillWorking = sig.stillWorking;

      sendMsg({
        type: "AGENT_ACTIVITY",
        title: document.title || "反重力远程控制",
        snippet: snippet,
        stillWorking: sig.stillWorking
      });
    });

    mo.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });

    // 额外辅助：如果之前处于 stillWorking，当停止按钮消失时立刻告知 background 缩短判定时间
    setInterval(() => {
      if (Date.now() < routeIgnoreUntil) return;
      const sig = detectControlSignals();
      if (sig.hasApproval && !prevHasApproval) {
        sendMsg({
          type: "TASK_EVENT",
          event: "APPROVAL",
          title: document.title || "反重力远程控制",
          body: "智能体正在等待你的审批或权限确认，点击立即处理"
        });
      }
      if (prevStillWorking && !sig.stillWorking) {
        sendMsg({
          type: "AGENT_STOPPED",
          title: document.title || "反重力远程控制"
        });
      }
      prevHasApproval = sig.hasApproval;
      prevStillWorking = sig.stillWorking;
    }, 1500);
  }

  startStreamObserver();
})();

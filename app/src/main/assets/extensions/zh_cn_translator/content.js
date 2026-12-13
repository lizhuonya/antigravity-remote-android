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
          host: host
        }).catch(() => {});
      }
    } catch (_) {}
  }

  if (typeof browser !== "undefined" && browser.runtime) {
    browser.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === "TRANSLATOR_STATE") {
        syncDisabledFlag(Boolean(msg.enabled));
      }
    });

    browser.runtime.sendMessage({ type: "GET_STATE" })
      .then((res) => {
        if (res && typeof res.enabled === "boolean") {
          syncDisabledFlag(res.enabled);
        }
      })
      .catch(() => {});
  }

  setTimeout(reportEngineStats, 1200);
  setInterval(reportEngineStats, 5000);

  // ==================== 2. 会话任务完成 / 待审批状态监测（切后台仍持续运行） ====================
  const STOP_BTN_RE = /^(stop|stop generating|stop this agent|cancel|停止|停止生成|停止此智能体)$/i;
  const STOP_ARIA_RE = /(stop generating|stop response|stop this agent|cancel generation|停止生成|停止)/i;
  const APPROVAL_BTN_RE = /^(approve|allow|allow once|allow always|proceed|批准|允许|仅允许本次|始终允许|继续执行|接受)$/i;
  const WORKING_TEXT_RE = /^(thinking\.{0,3}|working\.{0,3}|running\.{0,3}|正在思考\.{0,3}|思考中\.{0,3}|正在执行\.{0,3}|正在运行\.{0,3}|运行中\.{0,3})$/i;

  let workingSince = 0;
  let idleSince = 0;
  let wasWorkingLongEnough = false;
  let prevHasApproval = false;

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function collectStateInRoot(root, state) {
    if (!root) return;
    const buttons = root.querySelectorAll("button, [role='button']");
    for (const btn of buttons) {
      if (!isElementVisible(btn)) continue;
      const aria = (btn.getAttribute("aria-label") || btn.getAttribute("title") || "").trim();
      const txt = (btn.textContent || "").trim();
      if (
        (txt.length > 0 && txt.length <= 24 && STOP_BTN_RE.test(txt)) ||
        (aria.length > 0 && STOP_ARIA_RE.test(aria))
      ) {
        state.hasStop = true;
      }
      if (txt.length > 0 && txt.length <= 24 && APPROVAL_BTN_RE.test(txt)) {
        state.hasApproval = true;
      }
    }

    if (!state.hasStop) {
      const statusNodes = root.querySelectorAll("span, div, p");
      let checked = 0;
      for (const el of statusNodes) {
        if (++checked > 400) break;
        if (el.children.length > 0) continue;
        const txt = (el.textContent || "").trim();
        if (txt.length > 0 && txt.length <= 20 && WORKING_TEXT_RE.test(txt) && isElementVisible(el)) {
          state.hasWorkingText = true;
          break;
        }
      }
    }
  }

  function sendTaskEvent(event, body) {
    if (typeof browser !== "undefined" && browser.runtime) {
      browser.runtime.sendMessage({
        type: "TASK_EVENT",
        event: event,
        title: document.title || "反重力远程控制",
        body: body
      }).catch(() => {});
    }
  }

  function tickAgentMonitor() {
    if (!document.body) return;
    const state = { hasStop: false, hasWorkingText: false, hasApproval: false };
    collectStateInRoot(document.body, state);

    const now = Date.now();
    const isWorking = state.hasStop || state.hasWorkingText;

    if (state.hasApproval && !prevHasApproval) {
      sendTaskEvent("APPROVAL", "智能体正在等待你的审批或权限确认，点击立即处理");
    }
    prevHasApproval = state.hasApproval;

    if (isWorking) {
      if (workingSince === 0) workingSince = now;
      idleSince = 0;
      if (now - workingSince >= 1800) {
        wasWorkingLongEnough = true;
      }
    } else {
      if (wasWorkingLongEnough) {
        if (idleSince === 0) {
          idleSince = now;
        } else if (now - idleSince >= 2500) {
          wasWorkingLongEnough = false;
          workingSince = 0;
          idleSince = 0;
          sendTaskEvent("COMPLETED", "当前会话任务已执行完成，点击查看结果");
        }
      } else {
        workingSince = 0;
      }
    }
  }

  setInterval(tickAgentMonitor, 1000);
})();

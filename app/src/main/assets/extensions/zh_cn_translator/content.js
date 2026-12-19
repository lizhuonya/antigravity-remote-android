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

  // ==================== 0. 注入主世界网络层发送去重护盾（拦截 7~15 秒后官方自动重试导致的双发） ====================
  function injectNetDedupScript() {
    try {
      if (typeof browser === "undefined" || !browser.runtime || !browser.runtime.getURL) return;
      if (document.getElementById("agy-net-dedup-script")) return;
      const script = document.createElement("script");
      script.id = "agy-net-dedup-script";
      script.src = browser.runtime.getURL("net_dedup.js");
      script.async = false;
      (document.head || document.documentElement).appendChild(script);
    } catch (_) {}
  }
  injectNetDedupScript();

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

  let voiceToastEl = null;
  let voiceToastTimer = null;

  function showVoiceMiniToast(text) {
    if (!document.body || !text) return;
    if (!voiceToastEl || !voiceToastEl.isConnected) {
      const existing = document.getElementById("agy-mini-toast");
      if (existing) {
        voiceToastEl = existing;
      } else {
        const el = document.createElement("div");
        el.id = "agy-mini-toast";
        el.style.setProperty("position", "fixed", "important");
        el.style.setProperty("left", "50%", "important");
        el.style.setProperty("bottom", "124px", "important");
        el.style.setProperty("transform", "translateX(-50%)", "important");
        el.style.setProperty("z-index", "2147483641", "important");
        el.style.setProperty("pointer-events", "none", "important");
        el.style.setProperty("padding", "7px 14px", "important");
        el.style.setProperty("border-radius", "999px", "important");
        el.style.setProperty("font-size", "12px", "important");
        el.style.setProperty("font-weight", "600", "important");
        el.style.setProperty("max-width", "86vw", "important");
        el.style.setProperty("overflow", "hidden", "important");
        el.style.setProperty("text-overflow", "ellipsis", "important");
        el.style.setProperty("white-space", "nowrap", "important");
        el.style.setProperty("box-shadow", "0 6px 20px rgba(0, 0, 0, 0.24)", "important");
        el.style.setProperty("transition", "opacity 180ms ease", "important");
        document.body.appendChild(el);
        voiceToastEl = el;
      }
    }
    const rootStyle = document.documentElement.style;
    const isLight = rootStyle.getPropertyValue("color-scheme") === "light";
    const bg = rootStyle.getPropertyValue("--mat-sys-primary") || (isLight ? "#2A63C8" : "#7AA8F8");
    const fg = rootStyle.getPropertyValue("--mat-sys-on-primary") || (isLight ? "#FFFFFF" : "#0D1B33");
    voiceToastEl.textContent = text;
    voiceToastEl.style.setProperty("background-color", bg, "important");
    voiceToastEl.style.setProperty("color", fg, "important");
    voiceToastEl.style.setProperty("opacity", "0.96", "important");
    if (voiceToastTimer) clearTimeout(voiceToastTimer);
    voiceToastTimer = setTimeout(() => {
      if (voiceToastEl) voiceToastEl.style.setProperty("opacity", "0", "important");
    }, 1600);
  }

  function findVisibleComposerEditor() {
    if (!document.body) return null;
    const selectors = [
      ".surface-composer [contenteditable='true']",
      "[data-testid='agent-input-box'] [contenteditable='true']",
      "[contenteditable='true']",
      ".surface-composer textarea",
      "textarea",
      "input[type='text']",
      "input:not([type])"
    ];
    for (let s = 0; s < selectors.length; s++) {
      const list = document.body.querySelectorAll(selectors[s]);
      for (let i = 0; i < list.length; i++) {
        const el = list[i];
        if (!el || el.disabled || el.readOnly) continue;
        if (isElementVisible(el)) return el;
      }
    }
    return null;
  }

  function insertVoiceTextIntoComposer(rawText) {
    const text = String(rawText || "").trim();
    if (!text) return false;
    const editor = findVisibleComposerEditor();
    if (!editor) return false;

    try {
      editor.focus({ preventScroll: false });
    } catch (_) {
      try { editor.focus(); } catch (__) {}
    }

    const tag = (editor.tagName || "").toUpperCase();
    if (tag === "TEXTAREA" || tag === "INPUT") {
      const proto = tag === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      const prev = editor.value || "";
      const needSpace = prev.length > 0 && /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(text);
      const next = prev + (needSpace ? " " : "") + text;
      if (setter) {
        setter.call(editor, next);
      } else {
        editor.value = next;
      }
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      editor.dispatchEvent(new Event("change", { bubbles: true }));
      try { editor.setSelectionRange(next.length, next.length); } catch (_) {}
    } else {
      const prev = editor.textContent || "";
      const needSpace = prev.length > 0 && /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(text);
      const finalText = (needSpace ? " " : "") + text;

      try {
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(editor);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
      } catch (_) {}

      const beforeLen = prev.length;
      let inserted = false;
      try {
        inserted = document.execCommand("insertText", false, finalText);
      } catch (_) {}

      const afterLen = (editor.textContent || "").length;
      if (!inserted || afterLen <= beforeLen) {
        try {
          editor.dispatchEvent(new InputEvent("beforeinput", {
            bubbles: true,
            cancelable: true,
            inputType: "insertText",
            data: finalText
          }));
        } catch (_) {}
        try {
          editor.appendChild(document.createTextNode(finalText));
        } catch (_) {
          editor.textContent = prev + finalText;
        }
        editor.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }

    // 输入框强调色微光反馈
    const composer = editor.closest ? editor.closest(".surface-composer") : null;
    if (composer) {
      const accent = document.documentElement.style.getPropertyValue("--mat-sys-primary") || "#7AA8F8";
      composer.style.setProperty("box-shadow", `0 0 0 2px ${accent}`, "important");
      setTimeout(() => {
        composer.style.removeProperty("box-shadow");
      }, 750);
    }
    showVoiceMiniToast("已填入语音文字");
    return true;
  }

  if (typeof browser !== "undefined" && browser.runtime) {
    browser.runtime.onMessage.addListener((msg) => {
      if (!msg) return;
      if (msg.type === "TRANSLATOR_STATE") {
        syncDisabledFlag(Boolean(msg.enabled));
      } else if (msg.type === "HOT_DICT_UPDATE" && msg.data) {
        applyHotDictData(msg.data);
      } else if (msg.type === "INSERT_VOICE_TEXT" && msg.text) {
        if (insertVoiceTextIntoComposer(msg.text)) {
          browser.runtime.sendMessage({
            type: "VOICE_TEXT_ACK",
            requestId: msg.requestId || "",
            handled: true
          }).catch(() => {});
        }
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

  // ==================== 2. 官方对齐的精准状态机监测（与反重力原版通知逻辑一致） ====================
  // 严格规则：
  // 1) 仅以官方运行态标识（.agy-stop-button / input-cancel-button / status-kind="working"）判定正在工作；
  //    普通文字变动（如“1分钟前→2分钟前”、汉化替换、历史消息渲染）绝不触发通知。
  // 2) 运行中（停止按钮可见）哪怕停顿数分钟执行编译/命令，绝不提前误报“已完成”。
  // 3) 仅当从真实运行态（持续 >=1.2s）平滑回到空闲态（停止按钮消失且发送按钮恢复或稳定空闲），
  //    且非用户手动点停、非等待审批时，才触发 1 次“已完成”通知。
  // 4) 等待审批/计划确认/提问（status-kind="blocked" / .proceed-button / 审批按钮）仅在首次出现时响 1 次。
  let lastUrl = window.location.href;
  let routeIgnoreUntil = Date.now() + 4000;
  let wasWorking = false;
  let workingEnteredAt = 0;
  let prevHasApproval = false;
  let userCancelledAt = 0;
  let lastEvalAt = 0;
  let microtaskQueued = false;

  const WORKING_SELECTORS = [
    ".agy-stop-button",
    "[data-testid='input-cancel-button']",
    "[data-testid='chat-composer-stop']",
    "[data-testid='send-button-loading']",
    "[data-floating-composer-status='true'][data-status-kind='working']",
    "[data-floating-composer-status='true'][data-status-kind='canceling']"
  ].join(",");

  const SEND_READY_SELECTORS = [
    ".agy-send-button",
    "[data-testid='send-button']",
    "[data-testid='chat-composer-send']"
  ].join(",");

  const APPROVAL_BTN_RE = /^(approve|allow|allow once|allow always|proceed|accept all|批准|允许|仅允许本次|始终允许|继续执行|全部接受)$/i;
  const APPROVAL_TEXT_RE = /(waiting for your approval|waiting for approval to|等待你的批准|等待批准)/i;

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
    const cs = window.getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity || "1") <= 0.05) {
      return false;
    }
    // 后台/锁屏时 GeckoView 可能挂起布局尺寸（rect 为 0x0），改为检查祖先是否被 display:none 隐藏
    if (document.hidden) {
      let p = el.parentElement;
      let depth = 0;
      while (p && p !== document.body && depth < 12) {
        if (p.hidden) return false;
        const pcs = window.getComputedStyle(p);
        if (pcs.display === "none" || pcs.visibility === "hidden") return false;
        p = p.parentElement;
        depth++;
      }
      return true;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function hasVisibleMatch(selector) {
    if (!document.body) return false;
    const list = document.body.querySelectorAll(selector);
    for (let i = 0; i < list.length; i++) {
      if (isElementVisible(list[i])) return true;
    }
    return false;
  }

  function detectOfficialAgentState() {
    if (!document.body) {
      return { isWorking: false, isSendReady: false, hasApproval: false, approvalReason: "" };
    }

    const isWorking = hasVisibleMatch(WORKING_SELECTORS);
    const isSendReady = hasVisibleMatch(SEND_READY_SELECTORS);

    let hasApproval = false;
    let approvalReason = "";

    // 1. 官方浮动状态胶囊直接给出的 blocked 状态
    if (hasVisibleMatch("[data-floating-composer-status='true'][data-status-kind='blocked']")) {
      hasApproval = true;
      approvalReason = "智能体正在等待你的确认或输入，点击查看";
    }

    // 2. 官方计划/产物确认按钮 (.proceed-button)
    if (!hasApproval && hasVisibleMatch(".proceed-button")) {
      hasApproval = true;
      approvalReason = "计划已生成，等待你点击「继续执行」确认";
    }

    // 3. 权限审批 / ask_question 按钮
    if (!hasApproval) {
      const buttons = document.body.querySelectorAll("button, [role='button']");
      const limit = Math.min(buttons.length, 300);
      for (let i = 0; i < limit; i++) {
        const btn = buttons[i];
        if (btn.disabled || btn.getAttribute("aria-disabled") === "true") continue;
        if (!isElementVisible(btn)) continue;
        const txt = (btn.textContent || "").trim();
        if (txt && txt.length <= 20 && APPROVAL_BTN_RE.test(txt)) {
          hasApproval = true;
          approvalReason = "智能体正在等待你的审批确认（" + txt + "），点击处理";
          break;
        }
      }
    }

    // 4. 审批状态提示文本兜底
    if (!hasApproval) {
      const waitSteps = document.body.querySelectorAll("[data-testid='run-command-step']");
      for (let i = 0; i < waitSteps.length; i++) {
        const step = waitSteps[i];
        if (!isElementVisible(step)) continue;
        const txt = (step.textContent || "").slice(0, 200);
        if (APPROVAL_TEXT_RE.test(txt)) {
          hasApproval = true;
          approvalReason = "终端命令正在等待你的运行审批，点击查看";
          break;
        }
      }
    }

    return { isWorking, isSendReady, hasApproval, approvalReason };
  }

  function extractLatestReplySnippet() {
    try {
      if (!document.body) return "";
      const candidates = document.body.querySelectorAll("article, [class*='markdown'], [class*='prose'], p");
      for (let i = candidates.length - 1; i >= Math.max(0, candidates.length - 25); i--) {
        const el = candidates[i];
        if (!isElementVisible(el)) continue;
        if (el.closest(".surface-composer, header, nav")) continue;
        const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
        if (txt.length >= 8 && !/^(\d+\s*(秒|分钟|小时|天)前|\d+[smhd]\s*ago)$/i.test(txt)) {
          return txt.length > 72 ? txt.slice(0, 72) + "..." : txt;
        }
      }
    } catch (_) {}
    return "";
  }

  function sendMsg(payload) {
    if (typeof browser !== "undefined" && browser.runtime) {
      browser.runtime.sendMessage(payload).catch(() => {});
    }
  }

  function evaluateAgentState() {
    const now = Date.now();
    const href = window.location.href;
    if (href !== lastUrl) {
      lastUrl = href;
      routeIgnoreUntil = now + 3500;
      // 切换会话时静默重置状态，避免把刚打开的旧会话当成新完成/新审批
      const snap = detectOfficialAgentState();
      wasWorking = snap.isWorking;
      workingEnteredAt = snap.isWorking ? now : 0;
      prevHasApproval = snap.hasApproval;
      sendMsg({ type: "AGENT_RESET", conversationKey: href });
      return;
    }

    const sig = detectOfficialAgentState();
    const title = document.title || "反重力远程控制";

    // 1. 审批/阻塞态检测（仅在 false -> true 跃迁时触发一次）
    if (sig.hasApproval && !prevHasApproval && now >= routeIgnoreUntil) {
      sendMsg({
        type: "TASK_EVENT",
        event: "APPROVAL",
        conversationKey: href,
        title: title,
        body: sig.approvalReason || "智能体正在等待你的审批或确认，点击立即处理"
      });
    }
    prevHasApproval = sig.hasApproval;

    // 2. 运行态检测
    if (sig.isWorking) {
      if (!wasWorking) {
        wasWorking = true;
        workingEnteredAt = now;
      }
      sendMsg({
        type: "AGENT_WORKING",
        conversationKey: href,
        title: title
      });
      return;
    }

    // 3. 从运行态退出到空闲态
    if (wasWorking && !sig.isWorking) {
      wasWorking = false;
      const workedMs = now - workingEnteredAt;
      const manuallyCancelled = now - userCancelledAt < 5000;

      if (manuallyCancelled || sig.hasApproval || workedMs < 400 || now < routeIgnoreUntil) {
        sendMsg({ type: "AGENT_CANCELLED", conversationKey: href });
      } else {
        sendMsg({
          type: "AGENT_IDLE_CANDIDATE",
          conversationKey: href,
          title: title,
          snippet: extractLatestReplySnippet(),
          sendReady: sig.isSendReady
        });
      }
    }
  }

  function startStateObserver() {
    if (!document.body) {
      setTimeout(startStateObserver, 300);
      return;
    }

    // 发送防重护盾：拦截 GeckoView/网络延迟空窗期内的按钮连点或同文本重复提交
    let lastSendAt = 0;
    let lastSendText = "";

    function readComposerText() {
      try {
        const ed =
          document.querySelector(".surface-composer [contenteditable='true']") ||
          document.querySelector("[data-testid='agent-input-box'] [contenteditable='true']");
        return ed ? (ed.textContent || "").replace(/\s+/g, " ").trim() : "";
      } catch (_) {
        return "";
      }
    }

    function shouldBlockDuplicateSend(text) {
      const now = Date.now();
      const elapsed = now - lastSendAt;
      if (elapsed < 700) {
        return true;
      }
      if (text && text === lastSendText && elapsed < 2500) {
        return true;
      }
      lastSendAt = now;
      lastSendText = text;
      // 同步锚点给主世界 net_dedup.js，用于拦截 7~25 秒内网络波动引发的官方自动重试双发
      try {
        if (document.documentElement) {
          document.documentElement.dataset.agyLastSendAt = String(now);
          document.documentElement.dataset.agyLastSendText = text.slice(0, 120);
        }
      } catch (_) {}
      return false;
    }

    // 捕获用户主动点击停止按钮，手动停止时不发“已完成”通知；点击发送按钮时防重并提前武装运行态
    document.addEventListener("click", (ev) => {
      const stopTarget = ev.target && ev.target.closest ? ev.target.closest(WORKING_SELECTORS) : null;
      if (stopTarget) {
        userCancelledAt = Date.now();
        sendMsg({ type: "AGENT_CANCELLED", conversationKey: window.location.href });
        return;
      }
      const sendTarget = ev.target && ev.target.closest ? ev.target.closest(SEND_READY_SELECTORS) : null;
      if (sendTarget && !sendTarget.disabled && sendTarget.getAttribute("aria-disabled") !== "true") {
        const text = readComposerText();
        if (shouldBlockDuplicateSend(text)) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          return;
        }
        sendMsg({
          type: "AGENT_ARMED",
          conversationKey: window.location.href,
          title: document.title || "反重力远程控制"
        });
      }
    }, true);

    // 同步防护软键盘/物理键盘 Enter 重复触发提交
    document.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter" || ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing) {
        return;
      }
      const editor = ev.target && ev.target.closest
        ? ev.target.closest(".surface-composer [contenteditable='true'], [data-testid='agent-input-box'] [contenteditable='true']")
        : null;
      if (!editor) return;
      const text = readComposerText();
      if (!text) return;
      if (shouldBlockDuplicateSend(text)) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
      }
    }, true);

    // 初始静默同步一次状态
    const initSnap = detectOfficialAgentState();
    wasWorking = initSnap.isWorking;
    workingEnteredAt = initSnap.isWorking ? Date.now() : 0;
    prevHasApproval = initSnap.hasApproval;
    if (wasWorking) {
      sendMsg({
        type: "AGENT_WORKING",
        conversationKey: window.location.href,
        title: document.title || "反重力远程控制"
      });
    }

    // 关键：使用微任务 + 时间戳节流，严禁依赖 setTimeout（后台/锁屏时 setTimeout 会被浏览器冻结！）
    const scheduleEval = () => {
      if (microtaskQueued) return;
      microtaskQueued = true;
      Promise.resolve().then(() => {
        microtaskQueued = false;
        const now = Date.now();
        if (now - lastEvalAt < 220) return;
        lastEvalAt = now;
        evaluateAgentState();
      });
    };

    const mo = new MutationObserver(scheduleEval);
    mo.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "data-testid", "data-status-kind", "disabled", "aria-disabled"]
    });

    // 切回可见或切后台瞬间也立刻评估一次
    document.addEventListener("visibilitychange", () => {
      lastEvalAt = 0;
      evaluateAgentState();
    });

    setInterval(evaluateAgentState, 1500);
  }

  startStateObserver();
})();

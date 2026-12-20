(() => {
  "use strict";

  // 必须在 all_frames 下运行（antigravity.google.com/remote 对话区位于嵌套 iframe 中）
  const host = (window.location && window.location.hostname) || "";
  if (
    host === "accounts.google.com" ||
    host === "myaccount.google.com" ||
    host === "gds.google.com" ||
    host === "accounts.youtube.com"
  ) {
    return;
  }

  const STORAGE_URL_KEY = "agy_last_conv_url_v1";
  const STORAGE_ID_KEY = "agy_last_conv_id_v1";

  let lastConvUrl = "";
  let lastCascadeId = "";
  let navigatedHomeViaBack = false;
  let isAnimating = false;

  try {
    lastConvUrl = sessionStorage.getItem(STORAGE_URL_KEY) || "";
    lastCascadeId = sessionStorage.getItem(STORAGE_ID_KEY) || "";
  } catch (_) {}

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const cs = window.getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity || "1") > 0.05;
  }

  function findVisible(selector) {
    if (!document.body) return null;
    const list = document.body.querySelectorAll(selector);
    for (let i = 0; i < list.length; i++) {
      if (isElementVisible(list[i])) return list[i];
    }
    return null;
  }

  // 严格匹配移动端返回按钮，绝不误匹配列表页左上角图标
  function getBackButton() {
    const exact =
      findVisible("button[data-testid='mobile-back-stack-back']") ||
      findVisible("button[data-testid='titlebar-custom-back-button']") ||
      findVisible("button[data-testid='mobile-back-to-home']");
    if (exact) return exact;

    if (!document.body) return null;
    const btns = document.body.querySelectorAll("[data-testid='mobile-title-bar'] button, header button");
    const limit = Math.min(btns.length, 24);
    for (let i = 0; i < limit; i++) {
      const btn = btns[i];
      if (!isElementVisible(btn)) continue;
      const rect = btn.getBoundingClientRect();
      if (rect.top > 96 || rect.left > 72) continue;
      const aria = (btn.getAttribute("aria-label") || btn.getAttribute("title") || "").trim();
      const txt = (btn.textContent || "").trim();
      if (/(back|返回)/i.test(aria) || /arrow_back/i.test(txt)) {
        return btn;
      }
    }
    return null;
  }

  function isHomeListView() {
    if (findVisible("button[data-testid='mobile-back-to-home']")) return false;
    if (findVisible("button[data-testid='mobile-back-stack-back']")) return false;
    const sidebar = findVisible("div[data-testid='conversation-list-sidebar']");
    if (sidebar) {
      const rect = sidebar.getBoundingClientRect();
      if (rect.width >= window.innerWidth * 0.62) return true;
    }
    const row = findVisible("[data-testid='conversation-row-sidebar'], .agy-sidebar-row");
    if (row) {
      const rect = row.getBoundingClientRect();
      if (rect.width >= window.innerWidth * 0.55) return true;
    }
    return false;
  }

  function getTransitionRoot() {
    return (
      findVisible("div[data-testid='mobile-layout']") ||
      findVisible("ga-remote-agents") ||
      document.body
    );
  }

  function clearRootTransform(root) {
    if (!root || !root.style) return;
    root.style.removeProperty("transform");
    root.style.removeProperty("transition");
    root.style.removeProperty("opacity");
    root.style.removeProperty("will-change");
  }

  function playEnterAnimation(dir) {
    const root = getTransitionRoot();
    if (!root) {
      isAnimating = false;
      return;
    }
    const startOffset = dir === "from-left" ? "-16%" : "22%";
    root.style.setProperty("will-change", "transform, opacity", "important");
    root.style.setProperty("transition", "none", "important");
    root.style.setProperty("transform", `translate3d(${startOffset}, 0, 0)`, "important");
    root.style.setProperty("opacity", "0.65", "important");

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        root.style.setProperty(
          "transition",
          "transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out",
          "important"
        );
        root.style.setProperty("transform", "translate3d(0, 0, 0)", "important");
        root.style.setProperty("opacity", "1", "important");
        setTimeout(() => {
          clearRootTransform(root);
          isAnimating = false;
        }, 240);
      });
    });
  }

  function extractCascadeIdFromUrl(url) {
    try {
      const u = new URL(url);
      const parts = u.pathname.split("/").filter(Boolean);
      if (parts.length >= 2 && parts[0] === "remote") {
        const tail = parts[parts.length - 1];
        if (tail && tail !== "remote" && tail.length >= 8) {
          return tail;
        }
      }
    } catch (_) {}
    return "";
  }

  function rememberCurrentConversation() {
    const href = window.location.href;
    const cid = extractCascadeIdFromUrl(href);
    if (cid) {
      lastConvUrl = href;
      lastCascadeId = cid;
      navigatedHomeViaBack = false;
      try {
        sessionStorage.setItem(STORAGE_URL_KEY, lastConvUrl);
        sessionStorage.setItem(STORAGE_ID_KEY, lastCascadeId);
      } catch (_) {}
    }
  }

  window.addEventListener(
    "click",
    (ev) => {
      const row =
        ev.target && ev.target.closest
          ? ev.target.closest("[data-testid='conversation-row-sidebar'], [data-testid='conversation-row-history'], .agy-sidebar-row")
          : null;
      if (row) {
        const cid = row.getAttribute("data-cascade-id") || "";
        if (cid) {
          lastCascadeId = cid;
          navigatedHomeViaBack = false;
          try {
            sessionStorage.setItem(STORAGE_ID_KEY, lastCascadeId);
          } catch (_) {}
        }
      }
    },
    true
  );

  rememberCurrentConversation();
  setInterval(rememberCurrentConversation, 1200);

  function findTargetConversationRow() {
    if (!document.body) return null;
    if (lastCascadeId) {
      try {
        const byId = document.body.querySelector(`[data-cascade-id='${CSS.escape(lastCascadeId)}']`);
        if (byId && isElementVisible(byId)) return byId;
      } catch (_) {}
    }
    const selected = findVisible("[data-testid='conversation-row-sidebar'][data-selected='true'], .agy-sidebar-row[data-selected='true']");
    if (selected) return selected;
    return findVisible("[data-testid='conversation-row-sidebar'], .agy-sidebar-row");
  }

  function hasReturnableConversation() {
    return Boolean(findTargetConversationRow() || lastConvUrl || navigatedHomeViaBack);
  }

  function performNavigateToHome() {
    rememberCurrentConversation();
    const backBtn = getBackButton();
    if (!backBtn) return false;
    const isHomeBack = backBtn.getAttribute("data-testid") === "mobile-back-to-home";
    backBtn.click();
    if (isHomeBack) {
      navigatedHomeViaBack = true;
    }
    return true;
  }

  function performNavigateToConversation() {
    const row = findTargetConversationRow();
    if (row) {
      navigatedHomeViaBack = false;
      const clickable = row.querySelector("a, button") || row;
      clickable.click();
      return true;
    }
    if (navigatedHomeViaBack) {
      const beforeUrl = window.location.href;
      navigatedHomeViaBack = false;
      window.history.back();
      if (lastConvUrl) {
        setTimeout(() => {
          if (window.location.href === beforeUrl && isHomeListView()) {
            window.location.assign(lastConvUrl);
          }
        }, 300);
      }
      return true;
    }
    if (lastConvUrl && lastConvUrl !== window.location.href) {
      window.location.assign(lastConvUrl);
      return true;
    }
    return false;
  }

  // 松手瞬间零延迟立即触发 SPA 路由，同时平滑播放入场动效（消除人为等待延迟）
  function triggerInstantSwitch(mode) {
    const root = getTransitionRoot();
    isAnimating = true;
    const enterDir = mode === "to-home" ? "from-left" : "from-right";
    const switched = mode === "to-home" ? performNavigateToHome() : performNavigateToConversation();
    if (!switched) {
      clearRootTransform(root);
      isAnimating = false;
      return;
    }
    requestAnimationFrame(() => {
      playEnterAnimation(enterDir);
    });
  }

  function snapBackRoot(root) {
    if (!root) return;
    root.style.setProperty(
      "transition",
      "transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease-out",
      "important"
    );
    root.style.setProperty("transform", "translate3d(0, 0, 0)", "important");
    root.style.setProperty("opacity", "1", "important");
    setTimeout(() => clearRootTransform(root), 230);
  }

  function isBlockedStartTarget(target) {
    if (!target || target.nodeType !== Node.ELEMENT_NODE) return false;
    if (target.closest("input, textarea, select, [contenteditable='true'], .surface-composer")) {
      return true;
    }
    if (target.closest("[role='dialog'], [aria-modal='true'], .cdk-overlay-pane")) {
      return true;
    }
    const sel = window.getSelection ? window.getSelection() : null;
    if (sel && sel.toString && sel.toString().trim().length > 0) {
      return true;
    }
    return false;
  }

  function hasHorizontallyScrollableAncestor(target, dx) {
    let el = target;
    let depth = 0;
    while (el && el !== document.body && el !== document.documentElement && depth < 12) {
      if (el.nodeType === Node.ELEMENT_NODE) {
        const tag = el.tagName;
        const overflowX = window.getComputedStyle(el).overflowX;
        const isCodeOrTable = tag === "PRE" || tag === "TABLE" || tag === "CODE";
        const isExplicitScroll = overflowX === "auto" || overflowX === "scroll";
        if ((isCodeOrTable || isExplicitScroll) && el.scrollWidth > el.clientWidth + 16) {
          if (dx > 0 && el.scrollLeft > 4) return true;
          if (dx < 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 4) return true;
        }
      }
      el = el.parentElement;
      depth++;
    }
    return false;
  }

  const EDGE_SAFE_PX = 20;
  const LOCK_MIN_PX = 14;
  const TRIGGER_PX = 72;
  const FLING_MIN_PX = 36;
  const FLING_VELOCITY = 0.40;

  let tracking = false;
  let directionLocked = "";
  let activeMode = "";
  let activeRoot = null;
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let lastDx = 0;
  let lastAbsY = 0;
  let startTarget = null;
  let lastReady = false;

  function resetTouch(shouldSnapBack) {
    const rootToSnap = shouldSnapBack ? activeRoot : null;
    tracking = false;
    directionLocked = "";
    activeMode = "";
    activeRoot = null;
    startTarget = null;
    lastDx = 0;
    lastAbsY = 0;
    lastReady = false;
    if (rootToSnap) snapBackRoot(rootToSnap);
  }

  window.addEventListener(
    "touchstart",
    (ev) => {
      if (isAnimating) return;
      if (!ev.touches || ev.touches.length !== 1) {
        resetTouch(true);
        return;
      }
      const t = ev.touches[0];
      if (t.clientX < EDGE_SAFE_PX || t.clientX > window.innerWidth - EDGE_SAFE_PX) {
        return;
      }
      if (isBlockedStartTarget(ev.target)) return;

      tracking = true;
      directionLocked = "";
      activeMode = "";
      activeRoot = null;
      startX = t.clientX;
      startY = t.clientY;
      startTime = Date.now();
      lastDx = 0;
      lastAbsY = 0;
      startTarget = ev.target;
      lastReady = false;
    },
    { passive: true, capture: true }
  );

  window.addEventListener(
    "touchmove",
    (ev) => {
      if (!tracking || isAnimating || !ev.touches || ev.touches.length !== 1) return;
      const t = ev.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      lastDx = dx;
      lastAbsY = absY;

      if (!directionLocked) {
        if (absX < LOCK_MIN_PX && absY < LOCK_MIN_PX) return;
        if (absY > absX * 0.85) {
          directionLocked = "vertical";
          return;
        }
        if (hasHorizontallyScrollableAncestor(startTarget, dx)) {
          directionLocked = "vertical";
          return;
        }
        if (dx > 0 && getBackButton()) {
          directionLocked = "horizontal";
          activeMode = "to-home";
          activeRoot = getTransitionRoot();
        } else if (dx < 0 && isHomeListView() && hasReturnableConversation()) {
          directionLocked = "horizontal";
          activeMode = "to-conv";
          activeRoot = getTransitionRoot();
        } else {
          directionLocked = "vertical";
          return;
        }
      }

      if (directionLocked !== "horizontal") return;

      const rawDrag = activeMode === "to-home" ? Math.max(0, dx) : Math.max(0, -dx);
      const maxVisual = window.innerWidth * 0.36;
      const visualDrag = Math.min(maxVisual, rawDrag * 0.65);
      const signedX = activeMode === "to-home" ? visualDrag : -visualDrag;
      const progress = Math.min(1, rawDrag / TRIGGER_PX);
      const ready = rawDrag >= TRIGGER_PX && absX > absY * 1.25;

      if (activeRoot) {
        activeRoot.style.setProperty("will-change", "transform", "important");
        activeRoot.style.setProperty("transition", "none", "important");
        activeRoot.style.setProperty("transform", `translate3d(${signedX.toFixed(1)}px, 0, 0)`, "important");
        activeRoot.style.setProperty("opacity", String((1 - progress * 0.12).toFixed(3)), "important");
      }

      if (ready && !lastReady && navigator.vibrate) {
        try { navigator.vibrate(10); } catch (_) {}
      }
      lastReady = ready;
    },
    { passive: true, capture: true }
  );

  window.addEventListener(
    "touchend",
    () => {
      if (!tracking) return;
      const elapsed = Math.max(1, Date.now() - startTime);
      const effectiveDx = activeMode === "to-home" ? Math.max(0, lastDx) : Math.max(0, -lastDx);
      const velocity = effectiveDx / elapsed;
      const isFling = effectiveDx >= FLING_MIN_PX && velocity >= FLING_VELOCITY && effectiveDx > lastAbsY * 1.3;
      const shouldTrigger = directionLocked === "horizontal" && (lastReady || isFling);
      const mode = activeMode;

      if (shouldTrigger) {
        resetTouch(false);
        triggerInstantSwitch(mode);
      } else {
        resetTouch(true);
      }
    },
    { passive: true, capture: true }
  );

  window.addEventListener("touchcancel", () => resetTouch(true), { passive: true, capture: true });

  // ==================== 点击项目/列表右侧「+」新建会话增强 ====================
  // 反重力移动端点击「+」仅切换目标工作区并在异步 queueMicrotask 里聚焦输入框，
  // Android GeckoView 会拦截异步聚焦导致软键盘弹不出、看起来像“无反应”。
  // 这里在同步 click 冒泡阶段（仍在用户手势栈内）主动聚焦编辑器弹起软键盘，并给轻量视觉反馈。
  let toastEl = null;
  let toastTimer = null;

  function showMiniToast(text) {
    if (!document.body || !text) return;
    if (!toastEl || !toastEl.isConnected) {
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
      toastEl = el;
    }
    const rootStyle = document.documentElement.style;
    const isLight = rootStyle.getPropertyValue("color-scheme") === "light";
    const bg = rootStyle.getPropertyValue("--mat-sys-primary") || (isLight ? "#2A63C8" : "#7AA8F8");
    const fg = rootStyle.getPropertyValue("--mat-sys-on-primary") || (isLight ? "#FFFFFF" : "#0D1B33");
    toastEl.textContent = text;
    toastEl.style.setProperty("background-color", bg, "important");
    toastEl.style.setProperty("color", fg, "important");
    toastEl.style.setProperty("opacity", "0.96", "important");

    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.style.setProperty("opacity", "0", "important");
    }, 1800);
  }

  function isNewConversationPlusButton(btn) {
    if (!btn) return false;
    if (btn.closest("[role='menu'], [role='menuitem'], .cdk-overlay-pane, [role='dialog']")) return false;
    const aria = (btn.getAttribute("aria-label") || btn.getAttribute("title") || "").trim();
    if (/(rename|重命名|edit|编辑)/i.test(aria)) return false;
    if (/(new conversation|new chat|新建对话|新对话|新建会话)/i.test(aria)) return true;
    const txt = (btn.textContent || "").trim();
    if (txt === "add" || txt === "+") {
      // 确保位于列表区域内，不误伤底部输入框左侧的附件「+」按钮
      if (btn.closest(".surface-composer")) return false;
      if (btn.closest("[data-testid='conversation-list-sidebar']")) return true;
    }
    return false;
  }

  window.addEventListener(
    "click",
    (ev) => {
      const target = ev.target;
      if (!target || !target.closest) return;
      const btn = target.closest("button, [role='button']");
      if (!isNewConversationPlusButton(btn)) return;

      // 提取所属项目/分组名称用于提示
      let label = "";
      const row = btn.closest("div, li, header");
      if (row) {
        const cloneText = (row.textContent || "").replace(/add|\+|folder/gi, "").replace(/\s+/g, " ").trim();
        if (cloneText && cloneText.length <= 36) {
          label = cloneText;
        }
      }

      // 同步聚焦底部输入框（保持在用户点击手势栈内以成功拉起 Android 软键盘）
      const editor =
        findVisible(".surface-composer [contenteditable='true']") ||
        findVisible("[data-testid='agent-input-box'] [contenteditable='true']") ||
        findVisible("[contenteditable='true']");
      if (editor) {
        try { editor.focus({ preventScroll: false }); } catch (_) { try { editor.focus(); } catch (__) {} }
        const composer = editor.closest(".surface-composer");
        if (composer) {
          const accent = document.documentElement.style.getPropertyValue("--mat-sys-primary") || "#7AA8F8";
          composer.style.setProperty("box-shadow", `0 0 0 2px ${accent}`, "important");
          setTimeout(() => {
            composer.style.removeProperty("box-shadow");
          }, 800);
        }
      }

      if (label) {
        showMiniToast(`已选中「${label}」，输入消息即新建会话`);
      } else {
        showMiniToast("已就绪，在底部输入消息即新建会话");
      }
    },
    false
  );

  // ==================== 列表页行内编辑（如重命名会话）避让聊天框 ====================
  // Android 开启 adjustResize 后，重命名会话弹起软键盘会把首页底部 .surface-composer
  // 顶上来遮挡正在编辑的输入框。检测到非聊天框文本输入聚焦时临时隐藏聊天框并将输入框居中。
  const INLINE_EDIT_STYLE_ID = "agy-inline-edit-guard-style";
  const NON_TEXT_INPUT_TYPES = new Set([
    "checkbox",
    "radio",
    "button",
    "submit",
    "reset",
    "file",
    "range",
    "color",
    "hidden"
  ]);
  let inlineBlurTimer = null;

  function ensureInlineEditStyle() {
    if (document.getElementById(INLINE_EDIT_STYLE_ID)) return;
    const parent = document.head || document.documentElement;
    if (!parent) return;
    const style = document.createElement("style");
    style.id = INLINE_EDIT_STYLE_ID;
    style.textContent = `
html.agy-inline-editing .surface-composer,
html.agy-inline-editing [data-testid="agent-input-box"] {
  display: none !important;
}`;
    parent.appendChild(style);
  }

  function isInlineNonComposerInput(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE || !el.isConnected) return false;
    if (el.closest(".surface-composer, [data-testid='agent-input-box']")) return false;
    const tag = el.tagName;
    let isTextEditable = false;
    if (tag === "INPUT") {
      const t = (el.getAttribute("type") || "text").toLowerCase();
      isTextEditable = !NON_TEXT_INPUT_TYPES.has(t);
    } else if (tag === "TEXTAREA" || el.isContentEditable) {
      isTextEditable = true;
    }
    if (!isTextEditable) return false;
    return (
      isHomeListView() ||
      Boolean(el.closest("[data-testid='conversation-list-sidebar'], [role='dialog'], [aria-modal='true'], header"))
    );
  }

  function syncInlineEditingState(scrollIntoCenter) {
    ensureInlineEditStyle();
    const root = document.documentElement;
    if (!root) return;
    const active = document.activeElement;
    if (isInlineNonComposerInput(active)) {
      root.classList.add("agy-inline-editing");
      if (scrollIntoCenter) {
        [140, 320].forEach((delay) => {
          setTimeout(() => {
            if (document.activeElement === active && active.isConnected) {
              try {
                active.scrollIntoView({ block: "center", behavior: "smooth" });
              } catch (_) {
                try { active.scrollIntoView(true); } catch (__) {}
              }
            }
          }, delay);
        });
      }
    } else {
      root.classList.remove("agy-inline-editing");
    }
  }

  window.addEventListener(
    "focusin",
    () => {
      if (inlineBlurTimer) {
        clearTimeout(inlineBlurTimer);
        inlineBlurTimer = null;
      }
      syncInlineEditingState(true);
    },
    true
  );

  window.addEventListener(
    "focusout",
    () => {
      if (inlineBlurTimer) clearTimeout(inlineBlurTimer);
      inlineBlurTimer = setTimeout(() => {
        inlineBlurTimer = null;
        syncInlineEditingState(false);
      }, 80);
    },
    true
  );

  window.addEventListener("blur", () => {
    if (inlineBlurTimer) clearTimeout(inlineBlurTimer);
    inlineBlurTimer = setTimeout(() => {
      inlineBlurTimer = null;
      syncInlineEditingState(false);
    }, 80);
  });

  // 定期兜底复查：防止重命名回车直接销毁 <input> 未触发 focusout 导致聊天框一直隐藏
  setInterval(() => syncInlineEditingState(false), 1200);
})();

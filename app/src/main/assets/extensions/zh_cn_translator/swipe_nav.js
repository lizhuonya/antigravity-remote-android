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
  const PENDING_ENTER_KEY = "agy_swipe_enter_dir_v1";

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

  // 严格匹配返回按钮：绝不误把列表页左上角 Logo/菜单按钮当成返回按钮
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
      // 移动端列表全屏显示（排除桌面宽屏分栏）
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
    root.style.removeProperty("box-shadow");
  }

  // 新视图入场丝滑推入动效（对应 Flutter / iOS 曲线 cubic-bezier(0.22, 1, 0.36, 1)）
  function playEnterAnimation(dir) {
    const root = getTransitionRoot();
    if (!root) return;
    const startOffset = dir === "from-left" ? "-18%" : "26%";
    root.style.setProperty("will-change", "transform, opacity", "important");
    root.style.setProperty("transition", "none", "important");
    root.style.setProperty("transform", `translate3d(${startOffset}, 0, 0)`, "important");
    root.style.setProperty("opacity", "0.55", "important");

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        root.style.setProperty(
          "transition",
          "transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease-out",
          "important"
        );
        root.style.setProperty("transform", "translate3d(0, 0, 0)", "important");
        root.style.setProperty("opacity", "1", "important");
        setTimeout(() => {
          clearRootTransform(root);
          isAnimating = false;
        }, 260);
      });
    });
  }

  // 如果跨文档跳转带了入场标记，加载后自动补播入场动效
  try {
    const pendingDir = sessionStorage.getItem(PENDING_ENTER_KEY);
    if (pendingDir) {
      sessionStorage.removeItem(PENDING_ENTER_KEY);
      setTimeout(() => playEnterAnimation(pendingDir), 30);
    }
  } catch (_) {}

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
        const byId = document.body.querySelector(
          `[data-cascade-id='${CSS.escape(lastCascadeId)}']`
        );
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
            try { sessionStorage.setItem(PENDING_ENTER_KEY, "from-right"); } catch (_) {}
            window.location.assign(lastConvUrl);
          }
        }, 300);
      }
      return true;
    }
    if (lastConvUrl && lastConvUrl !== window.location.href) {
      try { sessionStorage.setItem(PENDING_ENTER_KEY, "from-right"); } catch (_) {}
      window.location.assign(lastConvUrl);
      return true;
    }
    return false;
  }

  // 两段式无缝接力转场：当前页滑出 -> 触发 SPA 切页 -> 新页面从对侧滑入
  function runTransitionAndSwitch(mode) {
    const root = getTransitionRoot();
    if (!root) {
      if (mode === "to-home") performNavigateToHome();
      else performNavigateToConversation();
      return;
    }

    isAnimating = true;
    const exitX = mode === "to-home" ? "36%" : "-32%";
    const enterDir = mode === "to-home" ? "from-left" : "from-right";

    root.style.setProperty("will-change", "transform, opacity", "important");
    root.style.setProperty(
      "transition",
      "transform 150ms cubic-bezier(0.32, 0.72, 0, 1), opacity 140ms ease-out",
      "important"
    );
    root.style.setProperty("transform", `translate3d(${exitX}, 0, 0)`, "important");
    root.style.setProperty("opacity", "0.28", "important");

    setTimeout(() => {
      const switched =
        mode === "to-home" ? performNavigateToHome() : performNavigateToConversation();
      if (!switched) {
        clearRootTransform(root);
        isAnimating = false;
        return;
      }
      // 等待 SPA 视图切换渲染 1 帧后播放新页面滑入动效
      requestAnimationFrame(() => {
        playEnterAnimation(enterDir);
      });
    }, 140);
  }

  function snapBackRoot(root) {
    if (!root) return;
    root.style.setProperty(
      "transition",
      "transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out",
      "important"
    );
    root.style.setProperty("transform", "translate3d(0, 0, 0)", "important");
    root.style.setProperty("opacity", "1", "important");
    setTimeout(() => clearRootTransform(root), 250);
  }

  // ==================== 冲突检测：避开输入框、弹窗、代码块横向滚动 ====================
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

  // ==================== 纯 CSSOM 轻柔边缘提示（配合整页跟手位移） ====================
  let pillEl = null;

  function ensurePill() {
    if (pillEl && pillEl.isConnected) return pillEl;
    if (!document.body) return null;
    const el = document.createElement("div");
    el.id = "agy-swipe-nav-pill";
    el.style.setProperty("position", "fixed", "important");
    el.style.setProperty("top", "50%", "important");
    el.style.setProperty("z-index", "2147483640", "important");
    el.style.setProperty("pointer-events", "none", "important");
    el.style.setProperty("padding", "7px 12px", "important");
    el.style.setProperty("border-radius", "999px", "important");
    el.style.setProperty("font-size", "12px", "important");
    el.style.setProperty("font-weight", "600", "important");
    el.style.setProperty("white-space", "nowrap", "important");
    el.style.setProperty("opacity", "0", "important");
    el.style.setProperty("transform", "translateY(-50%) scale(0.92)", "important");
    el.style.setProperty("transition", "opacity 100ms ease, background-color 120ms ease, color 120ms ease", "important");
    el.style.setProperty("box-shadow", "0 4px 16px rgba(0, 0, 0, 0.18)", "important");
    document.body.appendChild(el);
    pillEl = el;
    return el;
  }

  function updatePill(side, label, progress, ready) {
    const el = ensurePill();
    if (!el) return;
    const rootStyle = document.documentElement.style;
    const isLight = rootStyle.getPropertyValue("color-scheme") === "light";
    const bgSurface = rootStyle.getPropertyValue("--mat-sys-surface-container-high") || (isLight ? "#FFFFFF" : "#1C2942");
    const fgSurface = rootStyle.getPropertyValue("--mat-sys-on-surface") || (isLight ? "#18202B" : "#EEF3FA");
    const accent = rootStyle.getPropertyValue("--mat-sys-primary") || (isLight ? "#2A63C8" : "#7AA8F8");
    const onAccent = rootStyle.getPropertyValue("--mat-sys-on-primary") || (isLight ? "#FFFFFF" : "#0D1B33");
    const borderCol = isLight ? "rgba(15, 23, 42, 0.10)" : "rgba(255, 255, 255, 0.12)";

    el.textContent = label;
    el.style.setProperty("background-color", ready ? accent : bgSurface, "important");
    el.style.setProperty("color", ready ? onAccent : fgSurface, "important");
    el.style.setProperty("border", `1px solid ${ready ? accent : borderCol}`, "important");

    const clamped = Math.max(0, Math.min(1, progress));
    if (side === "left") {
      el.style.setProperty("left", "10px", "important");
      el.style.removeProperty("right");
    } else {
      el.style.setProperty("right", "10px", "important");
      el.style.removeProperty("left");
    }
    el.style.setProperty("opacity", String(Math.min(0.95, clamped * 0.95)), "important");
    el.style.setProperty("transform", `translateY(-50%) scale(${ready ? 1 : 0.92 + clamped * 0.08})`, "important");
  }

  function hidePill() {
    if (!pillEl) return;
    pillEl.style.setProperty("opacity", "0", "important");
  }

  // ==================== 物理跟手触摸手势状态机（支持距离 + 快速轻拂） ====================
  const EDGE_SAFE_PX = 20;
  const LOCK_MIN_PX = 14;
  const TRIGGER_PX = 76;
  const FLING_MIN_PX = 38;
  const FLING_VELOCITY = 0.42; // px/ms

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
    hidePill();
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
      // 柔和橡皮筋阻尼映射，让整页 1:1 丝滑跟手移动
      const maxVisual = window.innerWidth * 0.42;
      const visualDrag = Math.min(maxVisual, rawDrag * 0.72);
      const signedX = activeMode === "to-home" ? visualDrag : -visualDrag;
      const progress = Math.min(1, rawDrag / TRIGGER_PX);
      const ready = rawDrag >= TRIGGER_PX && absX > absY * 1.25;

      if (activeRoot) {
        activeRoot.style.setProperty("will-change", "transform", "important");
        activeRoot.style.setProperty("transition", "none", "important");
        activeRoot.style.setProperty("transform", `translate3d(${signedX.toFixed(1)}px, 0, 0)`, "important");
        activeRoot.style.setProperty("opacity", String((1 - progress * 0.14).toFixed(3)), "important");
      }

      if (ready && !lastReady && navigator.vibrate) {
        try { navigator.vibrate(10); } catch (_) {}
      }
      lastReady = ready;

      if (activeMode === "to-home") {
        const backBtn = getBackButton();
        const isStackBack = backBtn && backBtn.getAttribute("data-testid") !== "mobile-back-to-home";
        const label = isStackBack ? "‹ 返回上级" : "‹ 项目与对话";
        updatePill("left", label, progress, ready);
      } else if (activeMode === "to-conv") {
        updatePill("right", "当前对话 ›", progress, ready);
      }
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
        runTransitionAndSwitch(mode);
      } else {
        resetTouch(true);
      }
    },
    { passive: true, capture: true }
  );

  window.addEventListener("touchcancel", () => resetTouch(true), { passive: true, capture: true });
})();

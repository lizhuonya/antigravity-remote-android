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
})();

(() => {
  "use strict";

  if (window.top !== window.self) return;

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

  function getBackButton() {
    return (
      findVisible("button[data-testid='mobile-back-stack-back']") ||
      findVisible("button[data-testid='titlebar-custom-back-button']") ||
      findVisible("button[data-testid='mobile-back-to-home']")
    );
  }

  function isHomeListView() {
    const sidebar = findVisible("div[data-testid='conversation-list-sidebar']");
    if (!sidebar) return false;
    // 移动端全屏首页列表没有 mobile-back-to-home；若在桌面宽屏分栏模式下则不触发切页手势
    const rect = sidebar.getBoundingClientRect();
    if (rect.width < window.innerWidth * 0.72) return false;
    return !findVisible("button[data-testid='mobile-back-to-home']");
  }

  function extractCascadeIdFromUrl(url) {
    try {
      const u = new URL(url);
      const parts = u.pathname.split("/").filter(Boolean);
      // 例如 /remote/e/<uuid> 或 /remote/c/<uuid>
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

  // 监听点击列表项，精确记录 cascadeId
  document.addEventListener(
    "click",
    (ev) => {
      const row =
        ev.target && ev.target.closest
          ? ev.target.closest("[data-testid='conversation-row-sidebar'], [data-testid='conversation-row-history']")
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

  // 定时/路由同步当前对话 URL
  rememberCurrentConversation();
  setInterval(rememberCurrentConversation, 1200);

  function findTargetConversationRow() {
    if (!document.body) return null;
    if (lastCascadeId) {
      const byId = document.body.querySelector(
        `[data-testid='conversation-row-sidebar'][data-cascade-id='${CSS.escape(lastCascadeId)}']`
      );
      if (byId && isElementVisible(byId)) return byId;
    }
    const selected = findVisible("[data-testid='conversation-row-sidebar'][data-selected='true']");
    if (selected) return selected;
    return findVisible("[data-testid='conversation-row-sidebar']");
  }

  function hasReturnableConversation() {
    return Boolean(findTargetConversationRow() || lastConvUrl);
  }

  function navigateToHomeList() {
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

  function navigateBackToConversation() {
    // 1. 优先点击列表内对应对话行（SPA 零刷新瞬切，保持连接与状态）
    const row = findTargetConversationRow();
    if (row) {
      navigatedHomeViaBack = false;
      row.click();
      return true;
    }
    // 2. 若刚通过返回按钮退到首页，尝试 history.back() 瞬切回原对话
    if (navigatedHomeViaBack) {
      const beforeUrl = window.location.href;
      navigatedHomeViaBack = false;
      window.history.back();
      if (lastConvUrl) {
        setTimeout(() => {
          if (window.location.href === beforeUrl && isHomeListView()) {
            window.location.assign(lastConvUrl);
          }
        }, 320);
      }
      return true;
    }
    // 3. 兜底跳转记忆的对话 URL
    if (lastConvUrl && lastConvUrl !== window.location.href) {
      window.location.assign(lastConvUrl);
      return true;
    }
    return false;
  }

  // ==================== 冲突检测：避开输入框、弹窗、代码块横向滚动 ====================
  function isBlockedStartTarget(target) {
    if (!target || target.nodeType !== Node.ELEMENT_NODE) return false;
    if (target.closest("input, textarea, select, [contenteditable='true'], .surface-composer")) {
      return true;
    }
    // 弹窗或模态框打开时不劫持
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
    while (el && el !== document.body && el !== document.documentElement && depth < 14) {
      if (el.nodeType === Node.ELEMENT_NODE) {
        const overflowX = window.getComputedStyle(el).overflowX;
        if (
          (overflowX === "auto" || overflowX === "scroll" || el.tagName === "PRE" || el.tagName === "TABLE") &&
          el.scrollWidth > el.clientWidth + 6
        ) {
          // 右滑 (dx > 0) 需要容器 scrollLeft > 0 才算还能滚；左滑 (dx < 0) 需要还能向右滚
          if (dx > 0 && el.scrollLeft > 2) return true;
          if (dx < 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 2) return true;
        }
      }
      el = el.parentElement;
      depth++;
    }
    return false;
  }

  // ==================== 纯 CSSOM 跟手边缘指示胶囊（零 <style>，不受 CSP 影响） ====================
  let pillEl = null;
  let pillHideTimer = null;

  function ensurePill() {
    if (pillEl && pillEl.isConnected) return pillEl;
    if (!document.body) return null;
    const el = document.createElement("div");
    el.id = "agy-swipe-nav-pill";
    el.style.setProperty("position", "fixed", "important");
    el.style.setProperty("top", "44%", "important");
    el.style.setProperty("z-index", "2147483640", "important");
    el.style.setProperty("pointer-events", "none", "important");
    el.style.setProperty("padding", "9px 14px", "important");
    el.style.setProperty("border-radius", "999px", "important");
    el.style.setProperty("font-size", "13px", "important");
    el.style.setProperty("font-weight", "600", "important");
    el.style.setProperty("letter-spacing", "0.2px", "important");
    el.style.setProperty("white-space", "nowrap", "important");
    el.style.setProperty("opacity", "0", "important");
    el.style.setProperty("transform", "translateY(-50%) scale(0.92)", "important");
    el.style.setProperty("transition", "opacity 120ms ease, background-color 140ms ease, color 140ms ease", "important");
    el.style.setProperty("box-shadow", "0 6px 20px rgba(0, 0, 0, 0.22)", "important");
    document.body.appendChild(el);
    pillEl = el;
    return el;
  }

  function updatePill(side, label, progress, ready) {
    const el = ensurePill();
    if (!el) return;
    if (pillHideTimer) {
      clearTimeout(pillHideTimer);
      pillHideTimer = null;
    }

    const rootStyle = document.documentElement.style;
    const isLight = rootStyle.getPropertyValue("color-scheme") === "light";
    const bgSurface = rootStyle.getPropertyValue("--mat-sys-surface-container-high") || (isLight ? "#FFFFFF" : "#1C2942");
    const fgSurface = rootStyle.getPropertyValue("--mat-sys-on-surface") || (isLight ? "#18202B" : "#EEF3FA");
    const accent = rootStyle.getPropertyValue("--mat-sys-primary") || (isLight ? "#2A63C8" : "#7AA8F8");
    const onAccent = rootStyle.getPropertyValue("--mat-sys-on-primary") || (isLight ? "#FFFFFF" : "#0D1B33");
    const borderCol = isLight ? "rgba(15, 23, 42, 0.12)" : "rgba(255, 255, 255, 0.14)";

    el.textContent = label;
    el.style.setProperty("background-color", ready ? accent : bgSurface, "important");
    el.style.setProperty("color", ready ? onAccent : fgSurface, "important");
    el.style.setProperty("border", `1px solid ${ready ? accent : borderCol}`, "important");

    const clamped = Math.max(0, Math.min(1, progress));
    const offset = Math.round(10 + clamped * 16);
    if (side === "left") {
      el.style.setProperty("left", offset + "px", "important");
      el.style.removeProperty("right");
    } else {
      el.style.setProperty("right", offset + "px", "important");
      el.style.removeProperty("left");
    }
    el.style.setProperty("opacity", String(Math.min(1, 0.25 + clamped * 0.75)), "important");
    el.style.setProperty("transform", `translateY(-50%) scale(${ready ? 1.02 : 0.94 + clamped * 0.06})`, "important");
  }

  function hidePill() {
    if (!pillEl) return;
    pillEl.style.setProperty("opacity", "0", "important");
    pillEl.style.setProperty("transform", "translateY(-50%) scale(0.9)", "important");
  }

  // ==================== 触摸手势状态机 ====================
  const EDGE_SAFE_PX = 24;
  const LOCK_MIN_PX = 16;
  const TRIGGER_PX = 76;

  let tracking = false;
  let directionLocked = ""; // "" | "horizontal" | "vertical"
  let activeMode = ""; // "to-home" | "to-conv"
  let startX = 0;
  let startY = 0;
  let startTarget = null;
  let lastReady = false;

  function resetTouch() {
    tracking = false;
    directionLocked = "";
    activeMode = "";
    startTarget = null;
    lastReady = false;
    hidePill();
  }

  document.addEventListener(
    "touchstart",
    (ev) => {
      if (!ev.touches || ev.touches.length !== 1) {
        resetTouch();
        return;
      }
      const t = ev.touches[0];
      // 避开 Android 全面屏边缘系统返回手势区
      if (t.clientX < EDGE_SAFE_PX || t.clientX > window.innerWidth - EDGE_SAFE_PX) {
        return;
      }
      if (isBlockedStartTarget(ev.target)) return;

      tracking = true;
      directionLocked = "";
      activeMode = "";
      startX = t.clientX;
      startY = t.clientY;
      startTarget = ev.target;
      lastReady = false;
    },
    { passive: true, capture: true }
  );

  document.addEventListener(
    "touchmove",
    (ev) => {
      if (!tracking || !ev.touches || ev.touches.length !== 1) return;
      const t = ev.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      if (!directionLocked) {
        if (absX < LOCK_MIN_PX && absY < LOCK_MIN_PX) return;
        // 只要明显偏纵向，立刻锁定为普通滚动，绝不误触
        if (absY > absX * 0.85) {
          directionLocked = "vertical";
          return;
        }
        // 检查起点是否在可横向滚动的代码块/表格内
        if (hasHorizontallyScrollableAncestor(startTarget, dx)) {
          directionLocked = "vertical";
          return;
        }
        if (dx > 0 && getBackButton()) {
          directionLocked = "horizontal";
          activeMode = "to-home";
        } else if (dx < 0 && isHomeListView() && hasReturnableConversation()) {
          directionLocked = "horizontal";
          activeMode = "to-conv";
        } else {
          directionLocked = "vertical";
          return;
        }
      }

      if (directionLocked !== "horizontal") return;

      const effectiveDx = activeMode === "to-home" ? Math.max(0, dx) : Math.max(0, -dx);
      const progress = Math.min(1, effectiveDx / TRIGGER_PX);
      const ready = effectiveDx >= TRIGGER_PX && absX > absY * 1.35;

      if (ready && !lastReady && navigator.vibrate) {
        try { navigator.vibrate(10); } catch (_) {}
      }
      lastReady = ready;

      if (activeMode === "to-home") {
        const backBtn = getBackButton();
        const isStackBack = backBtn && backBtn.getAttribute("data-testid") !== "mobile-back-to-home";
        const label = isStackBack
          ? (ready ? "‹ 松手返回上级" : "‹ 返回上级")
          : (ready ? "‹ 松手查看项目与对话" : "‹ 项目与对话");
        updatePill("left", label, progress, ready);
      } else if (activeMode === "to-conv") {
        const label = ready ? "松手回到当前对话 ›" : "回到当前对话 ›";
        updatePill("right", label, progress, ready);
      }
    },
    { passive: true, capture: true }
  );

  document.addEventListener(
    "touchend",
    () => {
      if (!tracking) return;
      const shouldTrigger = directionLocked === "horizontal" && lastReady;
      const mode = activeMode;
      resetTouch();

      if (shouldTrigger) {
        if (mode === "to-home") {
          navigateToHomeList();
        } else if (mode === "to-conv") {
          navigateBackToConversation();
        }
      }
    },
    { passive: true, capture: true }
  );

  document.addEventListener("touchcancel", resetTouch, { passive: true, capture: true });
})();

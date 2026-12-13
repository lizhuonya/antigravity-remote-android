(() => {
  "use strict";

  // 必须在 all_frames 下运行（antigravity.google.com/remote 实际对话区位于嵌套 iframe 中）
  const host = (window.location && window.location.hostname) || "";
  if (
    host === "accounts.google.com" ||
    host === "myaccount.google.com" ||
    host === "gds.google.com" ||
    host === "accounts.youtube.com"
  ) {
    return;
  }

  const DRAWER_MAX_PX = 332;
  const DRAWER_WIDTH_RATIO = 0.84;
  const EDGE_SAFE_PX = 20;
  const LOCK_MIN_PX = 14;
  const FLING_VELOCITY = 0.38; // px/ms

  let drawerOpen = false;
  let drawerAttached = false;
  let splitEl = null;
  let sidebarOuter = null;
  let sashEl = null;
  let mainPane = null;
  let backdropEl = null;
  let autoExpandedSidebar = false;

  function getDrawerWidth() {
    return Math.min(DRAWER_MAX_PX, Math.round(window.innerWidth * DRAWER_WIDTH_RATIO));
  }

  function isNarrowScreen() {
    // 仅在手机竖屏（< 720px）下将 SplitView 左侧栏改造为浮动抽屉；桌面宽屏视图保持并排
    return window.innerWidth > 0 && window.innerWidth < 720;
  }

  function ensureBackdrop() {
    if (backdropEl && backdropEl.isConnected) return backdropEl;
    if (!document.body) return null;
    const el = document.createElement("div");
    el.id = "agy-drawer-backdrop";
    el.style.setProperty("position", "fixed", "important");
    el.style.setProperty("inset", "0", "important");
    el.style.setProperty("background-color", "rgba(0, 0, 0, 0.44)", "important");
    el.style.setProperty("z-index", "2147483618", "important");
    el.style.setProperty("opacity", "0", "important");
    el.style.setProperty("pointer-events", "none", "important");
    el.style.setProperty("transition", "opacity 240ms cubic-bezier(0.22, 1, 0.36, 1)", "important");
    el.addEventListener("click", () => setDrawerOpen(false, true));
    document.body.appendChild(el);
    backdropEl = el;
    return el;
  }

  function applyDrawerProgress(progress, animate) {
    if (!sidebarOuter) return;
    const p = Math.max(0, Math.min(1, progress));
    const w = getDrawerWidth();
    const tx = -w * (1 - p);

    if (animate) {
      sidebarOuter.style.setProperty("transition", "transform 250ms cubic-bezier(0.22, 1, 0.36, 1)", "important");
    } else {
      sidebarOuter.style.setProperty("transition", "none", "important");
    }
    sidebarOuter.style.setProperty("transform", `translate3d(${tx.toFixed(1)}px, 0, 0)`, "important");
    sidebarOuter.style.setProperty("pointer-events", p > 0.05 ? "auto" : "none", "important");
    sidebarOuter.style.setProperty("box-shadow", p > 0.02 ? "8px 0 32px rgba(0, 0, 0, 0.34)" : "none", "important");

    const bd = ensureBackdrop();
    if (bd) {
      bd.style.setProperty("transition", animate ? "opacity 240ms cubic-bezier(0.22, 1, 0.36, 1)" : "none", "important");
      bd.style.setProperty("opacity", p.toFixed(3), "important");
      bd.style.setProperty("pointer-events", p > 0.05 ? "auto" : "none", "important");
    }
  }

  function setDrawerOpen(open, animate = true) {
    drawerOpen = Boolean(open);
    applyDrawerProgress(drawerOpen ? 1 : 0, animate);
  }

  function styleSplitAsDrawer() {
    if (!document.body) return false;
    const split = document.body.querySelector("div[data-testid='sidebar-split']");
    if (!split || split.children.length < 3) return false;

    const first = split.children[0];
    const second = split.children[1];
    const third = split.children[2];
    if (!first || !third) return false;

    if (!isNarrowScreen()) {
      // 宽屏模式下撤销抽屉化，恢复官方原版并排分栏
      if (drawerAttached) {
        drawerAttached = false;
        drawerOpen = false;
        [first, second, third].forEach((el) => {
          if (!el || !el.style) return;
          el.style.removeProperty("position");
          el.style.removeProperty("top");
          el.style.removeProperty("bottom");
          el.style.removeProperty("left");
          el.style.removeProperty("width");
          el.style.removeProperty("max-width");
          el.style.removeProperty("min-width");
          el.style.removeProperty("z-index");
          el.style.removeProperty("transform");
          el.style.removeProperty("pointer-events");
          el.style.removeProperty("box-shadow");
          el.style.removeProperty("display");
          el.style.removeProperty("flex");
        });
        if (backdropEl) {
          backdropEl.style.setProperty("opacity", "0", "important");
          backdropEl.style.setProperty("pointer-events", "none", "important");
        }
      }
      return false;
    }

    splitEl = split;
    sidebarOuter = first;
    sashEl = second;
    mainPane = third;

    // 若官方默认把左侧栏折叠了（未渲染列表），自动点一次 sidebar-toggle 让其常驻挂载
    const hasListDom = Boolean(first.querySelector("[data-testid='conversation-list-sidebar']"));
    if (!hasListDom && !autoExpandedSidebar) {
      const toggleBtn = document.body.querySelector("button[data-testid='sidebar-toggle']");
      if (toggleBtn) {
        autoExpandedSidebar = true;
        toggleBtn.click();
      }
    }

    const w = getDrawerWidth();
    const bgSurface =
      document.documentElement.style.getPropertyValue("--mat-sys-surface-container-low") ||
      document.documentElement.style.getPropertyValue("--mat-sys-background") ||
      "";

    // 1. 左侧项目与对话列表改造为常驻浮动抽屉（永不卸载 DOM！）
    first.style.setProperty("position", "fixed", "important");
    first.style.setProperty("top", "0", "important");
    first.style.setProperty("bottom", "0", "important");
    first.style.setProperty("left", "0", "important");
    first.style.setProperty("width", w + "px", "important");
    first.style.setProperty("max-width", w + "px", "important");
    first.style.setProperty("min-width", w + "px", "important");
    first.style.setProperty("height", "100%", "important");
    first.style.setProperty("z-index", "2147483620", "important");
    first.style.setProperty("overflow", "hidden", "important");
    first.style.setProperty("will-change", "transform", "important");
    if (bgSurface) {
      first.style.setProperty("background-color", bgSurface, "important");
    }

    // 解除内层容器在 390px 屏下被压扁到 81px 的宽度公式
    const innerWrap = first.firstElementChild;
    if (innerWrap && innerWrap.style) {
      innerWrap.style.setProperty("position", "relative", "important");
      innerWrap.style.setProperty("width", "100%", "important");
      innerWrap.style.setProperty("max-width", "100%", "important");
      innerWrap.style.setProperty("min-width", "0", "important");
      innerWrap.style.setProperty("height", "100%", "important");
    }

    // 2. 隐藏 1px 分割线 Sash
    if (second && second.style) {
      second.style.setProperty("display", "none", "important");
    }

    // 3. 右侧对话主区 100% 满屏显示，彻底消除 min-width: 308px 冲突
    third.style.setProperty("width", "100%", "important");
    third.style.setProperty("min-width", "0", "important");
    third.style.setProperty("max-width", "100%", "important");
    third.style.setProperty("flex", "1 1 100%", "important");

    if (!drawerAttached) {
      drawerAttached = true;
      ensureBackdrop();
      setDrawerOpen(false, false);
    } else if (!trackingHorizontal) {
      // 保持当前展开/收起状态（例如窗口尺寸微调或主题刷新时）
      applyDrawerProgress(drawerOpen ? 1 : 0, false);
    }

    return true;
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

  // ==================== 拦截顶栏折叠按钮 & 点击对话项自动收起抽屉 ====================
  window.addEventListener(
    "click",
    (ev) => {
      if (!drawerAttached || !isNarrowScreen()) return;
      const target = ev.target;
      if (!target || !target.closest) return;

      // 点击官方侧栏开关按钮时，改为丝滑展开/收起浮动抽屉（绝不卸载左侧栏 DOM）
      const toggleBtn = target.closest("button[data-testid='sidebar-toggle']");
      if (toggleBtn) {
        ev.preventDefault();
        ev.stopPropagation();
        setDrawerOpen(!drawerOpen, true);
        return;
      }

      // 抽屉打开时点击某条对话，丝滑收起抽屉（不阻断点击，让对话在底下秒切）
      if (drawerOpen && sidebarOuter && sidebarOuter.contains(target)) {
        const row = target.closest("[data-testid='conversation-row-sidebar'], [data-testid='conversation-row-history'], .agy-sidebar-row");
        if (row) {
          setTimeout(() => setDrawerOpen(false, true), 60);
        }
      }
    },
    true
  );

  // ==================== 1:1 物理跟手抽屉手势状态机（与 dsh-Go 一致） ====================
  let tracking = false;
  let trackingHorizontal = false;
  let directionLocked = "";
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let startProgress = 0;
  let currentProgress = 0;
  let lastDx = 0;
  let startTarget = null;

  function resetTouch() {
    tracking = false;
    trackingHorizontal = false;
    directionLocked = "";
    startTarget = null;
    lastDx = 0;
  }

  window.addEventListener(
    "touchstart",
    (ev) => {
      if (!drawerAttached || !isNarrowScreen()) return;
      if (!ev.touches || ev.touches.length !== 1) {
        if (trackingHorizontal) setDrawerOpen(drawerOpen, true);
        resetTouch();
        return;
      }
      const t = ev.touches[0];
      // 避开系统左右边缘返回手势安全区
      if (t.clientX < EDGE_SAFE_PX || t.clientX > window.innerWidth - EDGE_SAFE_PX) {
        return;
      }
      if (!drawerOpen && isBlockedStartTarget(ev.target)) return;

      tracking = true;
      trackingHorizontal = false;
      directionLocked = "";
      startX = t.clientX;
      startY = t.clientY;
      startTime = Date.now();
      startProgress = drawerOpen ? 1 : 0;
      currentProgress = startProgress;
      lastDx = 0;
      startTarget = ev.target;
    },
    { passive: true, capture: true }
  );

  window.addEventListener(
    "touchmove",
    (ev) => {
      if (!tracking || !drawerAttached || !ev.touches || ev.touches.length !== 1) return;
      const t = ev.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      lastDx = dx;

      if (!directionLocked) {
        if (absX < LOCK_MIN_PX && absY < LOCK_MIN_PX) return;
        if (absY > absX * 0.85) {
          directionLocked = "vertical";
          return;
        }
        // 关闭状态下只响应向右滑；打开状态下只响应向左滑
        if (!drawerOpen && dx <= 0) {
          directionLocked = "vertical";
          return;
        }
        if (drawerOpen && dx >= 0) {
          directionLocked = "vertical";
          return;
        }
        if (!drawerOpen && hasHorizontallyScrollableAncestor(startTarget, dx)) {
          directionLocked = "vertical";
          return;
        }
        directionLocked = "horizontal";
        trackingHorizontal = true;
      }

      if (!trackingHorizontal) return;
      const w = getDrawerWidth();
      currentProgress = Math.max(0, Math.min(1, startProgress + dx / w));
      applyDrawerProgress(currentProgress, false);
    },
    { passive: true, capture: true }
  );

  window.addEventListener(
    "touchend",
    () => {
      if (!tracking) return;
      const wasHoriz = trackingHorizontal;
      const elapsed = Math.max(1, Date.now() - startTime);
      const velocity = lastDx / elapsed; // 右滑为正，左滑为负
      const finalProgress = currentProgress;
      resetTouch();

      if (!wasHoriz) return;

      let shouldOpen = drawerOpen;
      if (Math.abs(velocity) >= FLING_VELOCITY) {
        shouldOpen = velocity > 0;
      } else {
        shouldOpen = drawerOpen ? finalProgress > 0.72 : finalProgress > 0.28;
      }
      setDrawerOpen(shouldOpen, true);
    },
    { passive: true, capture: true }
  );

  window.addEventListener(
    "touchcancel",
    () => {
      if (trackingHorizontal) setDrawerOpen(drawerOpen, true);
      resetTouch();
    },
    { passive: true, capture: true }
  );

  // ==================== 持续守护：SPA 动态渲染或窗口缩放时自动挂载抽屉 ====================
  let guardTimer = null;
  function scheduleGuard() {
    if (guardTimer) return;
    guardTimer = setTimeout(() => {
      guardTimer = null;
      try { styleSplitAsDrawer(); } catch (_) {}
    }, 120);
  }

  function boot() {
    if (!document.body) {
      setTimeout(boot, 150);
      return;
    }
    try { styleSplitAsDrawer(); } catch (_) {}
    const mo = new MutationObserver(scheduleGuard);
    mo.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", scheduleGuard, { passive: true });
    setInterval(() => {
      if (!trackingHorizontal) {
        try { styleSplitAsDrawer(); } catch (_) {}
      }
    }, 1500);
  }

  boot();
})();

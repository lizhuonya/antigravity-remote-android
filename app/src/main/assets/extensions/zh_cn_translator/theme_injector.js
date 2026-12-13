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

  // 清理早期版本遗留的脏样式
  try { localStorage.removeItem("agy_remote_theme_v1"); } catch (_) {}

  const STORAGE_KEY = "agy_remote_theme_vars_v2";
  let currentCfg = null;
  let discoveredVarRoles = new Map(); // varName -> role
  let lastSheetCount = -1;
  let scanTimer = null;

  function loadCachedTheme() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && parsed.themeId && parsed.bg) {
          return parsed;
        }
      }
    } catch (_) {}
    return null;
  }

  function saveCachedTheme(cfg) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    } catch (_) {}
  }

  /**
   * 扫描页面已加载的所有同源 CSS 样式表，提取自定义 --* 颜色变量并按语义角色分类。
   * 只改语义变量，不碰 filter，不强改未知元素，保证零黑底黑字与零布局破坏。
   */
  function classifyVarName(name) {
    const n = name.toLowerCase();
    // 跳过语义状态色（红/绿/黄/橙/错误/成功/警告）与非颜色变量（字号/圆角/间距/阴影/动画）
    if (/(error|danger|success|warn|green|red|yellow|orange|pink|purple|cyan|font|size|radius|space|gap|pad|margin|width|height|z-index|duration|ease|shadow|opacity|blur|line-height|weight|letter)/.test(n)) {
      return null;
    }
    if (/(on-primary|on-accent|primary-foreground|accent-foreground)/.test(n)) return "onAccent";
    if (/(primary-container|accent-container|secondary-container|selection|selected-bg)/.test(n)) return "accentContainer";
    if (/(^--(mat-sys-)?(primary|accent|link|ring)$|accent-color|focus-ring|brand-primary)/.test(n)) return "accent";
    if (/(on-surface-variant|muted-foreground|text-secondary|text-muted|fg-muted|fg-secondary|subtext|placeholder)/.test(n)) return "textSecondary";
    if (/(on-surface|on-background|foreground|text-primary|text-main|fg-primary|seed-fg)/.test(n)) return "textPrimary";
    if (/(outline|border|divider|separator|stroke)/.test(n)) return "border";
    if (/(container-highest|surface-highest|elevated-high|bg-highest|hover-bg)/.test(n)) return "surfaceHighest";
    if (/(container-high|surface-high|card-high|popover|modal|dialog|menu|input-bg|bg-tertiary)/.test(n)) return "surfaceHigh";
    if (/(surface-container|surface-low|surface-variant|card|panel|sidebar|header|toolbar|input|bg-secondary|seed-bg|surface$)/.test(n)) return "surface";
    if (/(background|bg-primary|bg-base|bg-main|canvas|page-bg|body-background)/.test(n)) return "bg";
    return null;
  }

  function discoverCssVariables() {
    const sheets = document.styleSheets;
    if (!sheets || sheets.length === lastSheetCount) return;
    lastSheetCount = sheets.length;

    const visitRules = (rules) => {
      if (!rules) return;
      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        if (rule.cssRules && rule.cssRules.length) {
          visitRules(rule.cssRules);
        }
        const style = rule.style;
        if (!style || !style.length) continue;
        for (let j = 0; j < style.length; j++) {
          const prop = style[j];
          if (!prop || !prop.startsWith("--")) continue;
          if (discoveredVarRoles.has(prop)) continue;
          const role = classifyVarName(prop);
          if (role) {
            discoveredVarRoles.set(prop, role);
          }
        }
      }
    };

    for (let s = 0; s < sheets.length; s++) {
      try {
        visitRules(sheets[s].cssRules);
      } catch (_) {
        // 跨域样式表跳过
      }
    }
  }

  function buildSemanticTokenMap(cfg) {
    const isLight = Boolean(cfg.isLight);
    const bg = cfg.bg || "#0B1322";
    const surface = cfg.surface || "#142036";
    const surfaceHigh = cfg.surfaceHigh || surface;
    const surfaceHighest = cfg.surfaceHighest || surfaceHigh;
    const border = cfg.border || "#273A59";
    const textPrimary = cfg.textPrimary || (isLight ? "#18202B" : "#EEF3FA");
    const textSecondary = cfg.textSecondary || (isLight ? "#5C697A" : "#8D9BB0");
    const accent = cfg.accent || "#7AA8F8";
    const onAccent = cfg.onAccent || (isLight ? "#FFFFFF" : "#0D1B33");
    const accentContainer = cfg.accentContainer || surfaceHigh;
    const hoverOverlay = isLight ? "rgba(0, 0, 0, 0.06)" : "rgba(255, 255, 255, 0.08)";
    const seedMix = isLight ? "#000000" : "#FFFFFF";

    // 1. 实锤探测到的 Antigravity 官方 Material 3 + Seed + GM3 变量精确映射
    const tokens = {
      "--mat-sys-background": bg,
      "--mat-sys-on-background": textPrimary,
      "--mat-sys-surface": bg,
      "--mat-sys-on-surface": textPrimary,
      "--mat-sys-surface-dim": bg,
      "--mat-sys-surface-bright": surfaceHighest,
      "--mat-sys-surface-variant": surfaceHigh,
      "--mat-sys-on-surface-variant": textSecondary,
      "--mat-sys-surface-container-lowest": bg,
      "--mat-sys-surface-container-low": surface,
      "--mat-sys-surface-container": surface,
      "--mat-sys-surface-container-high": surfaceHigh,
      "--mat-sys-surface-container-highest": surfaceHighest,
      "--mat-sys-surface-tint": accent,
      "--mat-sys-outline": border,
      "--mat-sys-outline-variant": border,
      "--mat-sys-primary": accent,
      "--mat-sys-on-primary": onAccent,
      "--mat-sys-primary-container": accentContainer,
      "--mat-sys-on-primary-container": textPrimary,
      "--mat-sys-secondary": accent,
      "--mat-sys-secondary-container": accentContainer,
      "--mat-sys-on-secondary-container": textPrimary,
      "--mat-sys-link": accent,
      "--mat-sys-link-hover": accent,

      // ga-root 外壳与顶栏变量
      "--body-background": bg,
      "--seed-bg": surface,
      "--seed-fg": textPrimary,
      "--seed-mix": seedMix,
      "--hover-overlay": hoverOverlay,
      "--background": bg,
      "--foreground": textPrimary,
      "--muted-foreground": textSecondary,
      "--border": border,

      // Google Account Bar (GM3)
      "--gm3-sys-color-background": bg,
      "--gm3-sys-color-surface": bg,
      "--gm3-sys-color-surface-container": surface,
      "--gm3-sys-color-surface-container-high": surfaceHigh,
      "--gm3-sys-color-on-surface": textPrimary,
      "--gm3-sys-color-on-surface-variant": textSecondary,
      "--gm3-sys-color-outline": border,
      "--gm3-sys-color-primary": accent
    };

    // 2. 将动态发现的对话子视图 --* 语义变量也按角色写入映射表
    const roleValues = {
      bg,
      surface,
      surfaceHigh,
      surfaceHighest,
      border,
      textPrimary,
      textSecondary,
      accent,
      onAccent,
      accentContainer
    };
    for (const [varName, role] of discoveredVarRoles.entries()) {
      if (!(varName in tokens) && roleValues[role]) {
        tokens[varName] = roleValues[role];
      }
    }

    return tokens;
  }

  function applyTokensToElement(el, tokens) {
    if (!el || !el.style) return;
    for (const [k, v] of Object.entries(tokens)) {
      el.style.setProperty(k, v, "important");
    }
  }

  function applyThemeNow() {
    if (!currentCfg) return;
    const html = document.documentElement;
    if (!html) return;

    discoverCssVariables();
    const isLight = Boolean(currentCfg.isLight);
    const scheme = isLight ? "light" : "dark";
    const tokens = buildSemanticTokenMap(currentCfg);

    // 清除任何残留滤镜
    html.style.removeProperty("filter");
    html.style.setProperty("color-scheme", scheme, "important");
    applyTokensToElement(html, tokens);

    if (document.body) {
      document.body.style.setProperty("color-scheme", scheme, "important");
      document.body.style.setProperty("background-color", tokens["--mat-sys-background"], "important");
      document.body.style.setProperty("color", tokens["--mat-sys-on-surface"], "important");
      applyTokensToElement(document.body, tokens);

      // 外壳核心节点（ga-root / .app-brand / ga-remote-agents / 对话根容器）同步注入变量，确保覆盖组件级局部变量
      const scopes = document.body.querySelectorAll("ga-root, .app-brand, ga-remote-agents, #gb, [data-theme], [class*='theme']");
      for (const node of scopes) {
        applyTokensToElement(node, tokens);
      }
    }
  }

  function scheduleApply(delayMs) {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      scanTimer = null;
      try { applyThemeNow(); } catch (_) {}
    }, delayMs);
  }

  function updateTheme(cfg) {
    if (!cfg || typeof cfg !== "object") return;
    currentCfg = cfg;
    saveCachedTheme(cfg);
    try { applyThemeNow(); } catch (_) {}
    scheduleApply(200);
    setTimeout(() => { try { applyThemeNow(); } catch (_) {} }, 800);
    setTimeout(() => { try { applyThemeNow(); } catch (_) {} }, 2000);
  }

  function startObserver() {
    if (!document.body) {
      setTimeout(startObserver, 120);
      return;
    }
    try { applyThemeNow(); } catch (_) {}
    const mo = new MutationObserver(() => {
      if (currentCfg) scheduleApply(220);
    });
    mo.observe(document.body, { childList: true, subtree: true });
    if (document.head) {
      const headMo = new MutationObserver(() => {
        if (currentCfg) scheduleApply(150);
      });
      headMo.observe(document.head, { childList: true });
    }
  }

  // 首屏 0ms 从 localStorage 恢复
  const cached = loadCachedTheme();
  if (cached) {
    currentCfg = cached;
    try { applyThemeNow(); } catch (_) {}
  }

  if (typeof browser !== "undefined" && browser.runtime) {
    browser.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === "THEME_UPDATE" && msg.theme) {
        updateTheme(msg.theme);
      }
    });

    browser.runtime.sendMessage({ type: "GET_THEME" })
      .then((res) => {
        if (res && res.theme) {
          updateTheme(res.theme);
        }
      })
      .catch(() => {});
  }

  startObserver();
})();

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

  try { localStorage.removeItem("agy_remote_theme_v1"); } catch (_) {}

  const STORAGE_KEY = "agy_remote_theme_vars_v3";
  let currentCfg = null;
  let discoveredVarRoles = new Map();
  let lastSheetCount = -1;
  let scanTimer = null;
  let isApplying = false;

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

  function parseRgb(str) {
    if (!str || str === "transparent" || str === "rgba(0, 0, 0, 0)") return null;
    const m = str.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)/i);
    if (!m) return null;
    const a = m[4] !== undefined ? parseFloat(m[4]) : 1;
    return { r: parseInt(m[1], 10), g: parseInt(m[2], 10), b: parseInt(m[3], 10), a };
  }

  /**
   * 扩展全量 CSS 变量语义分类器（涵盖 Material 3、Seed、Tailwind、输入框/分段控件/开关轨道等）
   */
  function classifyVarName(name) {
    const n = name.toLowerCase();
    if (/(error|danger|success|warn|green|red|yellow|orange|pink|purple|cyan|font|size|radius|space|gap|pad|margin|width|height|z-index|duration|ease|shadow|opacity|blur|line-height|weight|letter|transition|delay|index|scale|icon-size)/.test(n)) {
      return null;
    }
    if (/(on-primary|on-accent|primary-foreground|accent-foreground)/.test(n)) return "onAccent";
    if (/(primary-container|accent-container|secondary-container|selection|selected-bg|active-bg)/.test(n)) return "accentContainer";
    if (/(^--(mat-sys-)?(primary|accent|link|ring)$|accent-color|focus-ring|brand-primary|theme-accent)/.test(n)) return "accent";
    if (/(on-surface-variant|muted-foreground|text-secondary|text-muted|fg-muted|fg-secondary|subtext|placeholder)/.test(n)) return "textSecondary";
    if (/(on-surface|on-background|foreground|text-primary|text-main|fg-primary|seed-fg|theme-fg)/.test(n)) return "textPrimary";
    if (/(card-border|glass-border)/.test(n)) return "softBorder";
    if (/(onyx-frame)/.test(n)) return "bg";
    if (/(onyx-raised|^--glass$|^--card$)/.test(n)) return "surface";
    if (/(onyx-well|^--muted$)/.test(n)) return "surfaceHigh";
    if (/(outline|border|divider|separator|stroke)/.test(n)) return "border";
    if (/(track|switch-bg|toggle-bg|segment-bg|pill-bg|control-bg)/.test(n)) return "controlTrack";
    if (/(container-highest|surface-highest|elevated-high|bg-highest|hover-bg)/.test(n)) return "surfaceHighest";
    if (/(container-high|surface-high|card-high|popover|modal|dialog|menu|input-bg|composer|prompt-bg|bg-tertiary|well)/.test(n)) return "surfaceHigh";
    if (/(surface-container|surface-low|surface-variant|card|panel|sidebar|header|toolbar|input|bg-secondary|seed-bg|surface$)/.test(n)) return "surface";
    if (/(background|bg-primary|bg-base|bg-main|canvas|page-bg|body-background|theme-bg)/.test(n)) return "bg";
    return null;
  }

  function scanElementInlineCustomProps(el) {
    if (!el || !el.style || !el.style.length) return;
    for (let i = 0; i < el.style.length; i++) {
      const prop = el.style[i];
      if (!prop || !prop.startsWith("--")) continue;
      if (discoveredVarRoles.has(prop)) continue;
      const role = classifyVarName(prop);
      if (role) discoveredVarRoles.set(prop, role);
    }
  }

  function discoverCssVariables() {
    const sheets = document.styleSheets;
    if (sheets && sheets.length !== lastSheetCount) {
      lastSheetCount = sheets.length;
      const visitRules = (rules) => {
        if (!rules) return;
        for (let i = 0; i < rules.length; i++) {
          const rule = rules[i];
          if (rule.cssRules && rule.cssRules.length) visitRules(rule.cssRules);
          const style = rule.style;
          if (!style || !style.length) continue;
          for (let j = 0; j < style.length; j++) {
            const prop = style[j];
            if (!prop || !prop.startsWith("--")) continue;
            if (discoveredVarRoles.has(prop)) continue;
            const role = classifyVarName(prop);
            if (role) discoveredVarRoles.set(prop, role);
          }
        }
      };
      for (let s = 0; s < sheets.length; s++) {
        try { visitRules(sheets[s].cssRules); } catch (_) {}
      }
    }

    // 同步扫描 html/body/核心容器上由前端框架内联写入的自定义主题变量（如 #070708）
    scanElementInlineCustomProps(document.documentElement);
    scanElementInlineCustomProps(document.body);
    if (document.body) {
      const roots = document.body.querySelectorAll("ga-root, ga-remote-agents, [data-theme], [style*='--']");
      const limit = Math.min(roots.length, 40);
      for (let i = 0; i < limit; i++) {
        scanElementInlineCustomProps(roots[i]);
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
    const controlTrack = isLight ? "#DCE3EE" : surfaceHighest;
    const softBorder = isLight ? "rgba(15, 23, 42, 0.09)" : "rgba(255, 255, 255, 0.10)";
    const glassHighlight = isLight ? "rgba(255, 255, 255, 0.9)" : "rgba(255, 255, 255, 0.06)";
    const hoverOverlay = isLight ? "rgba(0, 0, 0, 0.06)" : "rgba(255, 255, 255, 0.08)";
    const seedMix = isLight ? "#000000" : "#FFFFFF";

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

      "--body-background": bg,
      "--seed-bg": surface,
      "--seed-fg": textPrimary,
      "--seed-mix": seedMix,
      "--hover-overlay": hoverOverlay,
      "--background": bg,
      "--foreground": textPrimary,
      "--muted": surfaceHigh,
      "--muted-foreground": textSecondary,
      "--border": softBorder,
      "--card": surface,
      "--card-border": softBorder,
      "--onyx-frame": bg,
      "--onyx-raised": surface,
      "--onyx-well": surfaceHigh,
      "--glass": surface,
      "--glass-border": softBorder,
      "--glass-highlight": glassHighlight,

      "--gm3-sys-color-background": bg,
      "--gm3-sys-color-surface": bg,
      "--gm3-sys-color-surface-container": surface,
      "--gm3-sys-color-surface-container-high": surfaceHigh,
      "--gm3-sys-color-on-surface": textPrimary,
      "--gm3-sys-color-on-surface-variant": textSecondary,
      "--gm3-sys-color-outline": border,
      "--gm3-sys-color-primary": accent
    };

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
      accentContainer,
      controlTrack,
      softBorder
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
      if (el.style.getPropertyValue(k) !== v) {
        el.style.setProperty(k, v, "important");
      }
    }
  }

  /**
   * 第一层：纯本地同步深浅色类名（绝不触发云端设置同步），解决 .dark-theme 下组件强行变黑的问题
   */
  function syncLocalThemeClasses(isLight) {
    const html = document.documentElement;
    const body = document.body;
    if (html) {
      if (isLight) {
        if (html.classList.contains("dark")) html.classList.remove("dark");
        if (html.classList.contains("dark-theme")) html.classList.remove("dark-theme");
        if (html.getAttribute("data-theme") === "dark") html.setAttribute("data-theme", "light");
      } else {
        if (html.getAttribute("data-theme") === "light") html.setAttribute("data-theme", "dark");
      }
    }
    if (body) {
      if (isLight) {
        if (body.classList.contains("dark-theme")) body.classList.remove("dark-theme");
        if (body.classList.contains("dark")) body.classList.remove("dark");
        if (body.getAttribute("data-theme") === "dark") body.setAttribute("data-theme", "light");
      } else {
        if (!body.classList.contains("dark-theme")) body.classList.add("dark-theme");
        if (!body.classList.contains("dark")) body.classList.add("dark");
        if (body.getAttribute("data-theme") === "light") body.setAttribute("data-theme", "dark");
      }
    }
    if (body) {
      const themedNodes = body.querySelectorAll("[data-theme], .dark-theme, .dark");
      const limit = Math.min(themedNodes.length, 60);
      for (let i = 0; i < limit; i++) {
        const node = themedNodes[i];
        if (isLight) {
          if (node.classList.contains("dark-theme")) node.classList.remove("dark-theme");
          if (node.classList.contains("dark")) node.classList.remove("dark");
          if (node.getAttribute("data-theme") === "dark") node.setAttribute("data-theme", "light");
        } else {
          if (node.getAttribute("data-theme") === "light") node.setAttribute("data-theme", "dark");
        }
      }
    }
  }

  /**
   * 专项修复顶栏头像旁 .header-feedback-btn 汉化为「反馈」后被窄宽裁切/基线偏移成歪“反”字的问题
   */
  function fixHeaderFeedbackButton() {
    if (!document.body) return;
    const targets = new Set();
    const byClass = document.body.querySelectorAll(".header-feedback-btn");
    for (let i = 0; i < byClass.length; i++) targets.add(byClass[i]);

    // 兜底查找顶栏（top < 72px）内文本为「反馈」的按钮
    const btns = document.body.querySelectorAll("header button, ga-root button, button");
    const limit = Math.min(btns.length, 40);
    for (let i = 0; i < limit; i++) {
      const b = btns[i];
      const txt = (b.textContent || "").trim();
      if (txt === "反馈" || txt === "Feedback") {
        const rect = b.getBoundingClientRect();
        if (rect.top >= 0 && rect.top < 72 && rect.width > 0) {
          targets.add(b);
        }
      }
    }

    for (const btn of targets) {
      btn.style.setProperty("display", "inline-flex", "important");
      btn.style.setProperty("align-items", "center", "important");
      btn.style.setProperty("justify-content", "center", "important");
      btn.style.setProperty("width", "auto", "important");
      btn.style.setProperty("min-width", "36px", "important");
      btn.style.setProperty("height", "32px", "important");
      btn.style.setProperty("padding", "0 8px", "important");
      btn.style.setProperty("margin", "0 2px", "important");
      btn.style.setProperty("line-height", "1", "important");
      btn.style.setProperty("font-size", "13px", "important");
      btn.style.setProperty("white-space", "nowrap", "important");
      btn.style.setProperty("overflow", "visible", "important");
      btn.style.setProperty("vertical-align", "middle", "important");

      const spans = btn.querySelectorAll("span, div");
      for (let j = 0; j < spans.length; j++) {
        spans[j].style.setProperty("display", "inline-flex", "important");
        spans[j].style.setProperty("align-items", "center", "important");
        spans[j].style.setProperty("justify-content", "center", "important");
        spans[j].style.setProperty("line-height", "1", "important");
        spans[j].style.setProperty("white-space", "nowrap", "important");
        spans[j].style.setProperty("overflow", "visible", "important");
      }
    }
  }

  /**
   * 专项美化底部输入栏（.surface-composer / .surface-composer-card）
   * 消除原版硬编码 4px/5px 双层外环阴影在切换主题后残留的粗黑框/亮白框
   */
  function styleComposerElements(cfg) {
    if (!document.body) return;
    const isLight = Boolean(cfg.isLight);
    const surface = cfg.surface || (isLight ? "#FFFFFF" : "#142036");
    const frameBg = isLight ? "rgba(15, 23, 42, 0.08)" : "rgba(255, 255, 255, 0.10)";
    const outerShadow = isLight
      ? "0 0 0 1px rgba(15, 23, 42, 0.08), 0 4px 16px -4px rgba(15, 23, 42, 0.06)"
      : "0 0 0 1px rgba(255, 255, 255, 0.09), 0 8px 24px -8px rgba(0, 0, 0, 0.42)";
    const cardShadow = isLight
      ? "inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 1px 2px rgba(15, 23, 42, 0.03)"
      : "inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 1px 3px rgba(0, 0, 0, 0.24)";

    const composers = document.body.querySelectorAll(".surface-composer");
    for (let i = 0; i < composers.length; i++) {
      const el = composers[i];
      el.style.setProperty("background-color", frameBg, "important");
      el.style.setProperty("border", "none", "important");
      el.style.setProperty("box-shadow", outerShadow, "important");
      el.dataset.agyComposer = cfg.themeId;
    }

    const cards = document.body.querySelectorAll(".surface-composer-card");
    for (let i = 0; i < cards.length; i++) {
      const el = cards[i];
      el.style.setProperty("background-color", surface, "important");
      el.style.setProperty("border", "none", "important");
      el.style.setProperty("box-shadow", cardShadow, "important");
      el.dataset.agyComposer = cfg.themeId;
    }
  }

  /**
   * 第三层：全站对比度安全网
   * 自动修正全站仍残留硬编码深黑底（浅纸模式下）或隐身开关轨道/高反差违和背景的控件
   */
  function enforceContrastSafetyNet(cfg) {
    if (!document.body) return;
    const isLight = Boolean(cfg.isLight);
    const surface = cfg.surface || (isLight ? "#FFFFFF" : "#142036");
    const surfaceHigh = cfg.surfaceHigh || (isLight ? "#EAEFF6" : "#1C2942");
    const border = cfg.border || (isLight ? "#D8E0EC" : "#273A59");
    const textPrimary = cfg.textPrimary || (isLight ? "#18202B" : "#EEF3FA");
    const controlTrack = isLight ? "#D2DBE8" : surfaceHigh;

    // 清理之前打过的修复标记（切主题时重新评估）
    const prevFixed = document.body.querySelectorAll("[data-agy-fix]");
    for (const el of prevFixed) {
      if (el.dataset.agyFixTheme !== cfg.themeId) {
        el.style.removeProperty("background-color");
        el.style.removeProperty("border-color");
        el.style.removeProperty("color");
        delete el.dataset.agyFix;
        delete el.dataset.agyFixTheme;
      }
    }

    // 1. 专项巡检：所有开关（Toggle Switch）、分段控件、底部输入框容器
    const controls = document.body.querySelectorAll(
      "[role='switch'], [role='radiogroup'], [role='tablist'], [role='textbox'], form, textarea, [contenteditable='true'], button, [role='button']"
    );
    const ctrlLimit = Math.min(controls.length, 400);
    for (let i = 0; i < ctrlLimit; i++) {
      const el = controls[i];
      if (!el || !el.isConnected) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 12 || rect.height < 12) continue;

      const cs = window.getComputedStyle(el);
      const bgRgb = parseRgb(cs.backgroundColor);

      // 浅纸模式下：修复 Toggle Switch 轨道白底隐身问题
      if (isLight && el.getAttribute("role") === "switch") {
        const checked = el.getAttribute("aria-checked") === "true";
        if (!checked && (!bgRgb || bgRgb.a < 0.35 || (bgRgb.r > 235 && bgRgb.g > 235 && bgRgb.b > 235))) {
          el.style.setProperty("background-color", controlTrack, "important");
          el.style.setProperty("border-color", border, "important");
          el.dataset.agyFix = "switch";
          el.dataset.agyFixTheme = cfg.themeId;
        }
        continue;
      }

      if (!bgRgb || bgRgb.a < 0.75) continue;
      const maxC = Math.max(bgRgb.r, bgRgb.g, bgRgb.b);
      const minC = Math.min(bgRgb.r, bgRgb.g, bgRgb.b);
      const chroma = maxC - minC;
      const avg = (bgRgb.r + bgRgb.g + bgRgb.b) / 3;

      // 跳过彩色主按钮（如蓝色升级/发送按钮）
      if (chroma > 28) continue;

      if (isLight && avg < 62) {
        // 浅纸模式下出现硬编码纯黑/极深灰控件（如分段开关轨道、输入框外框、深色胶囊按钮）
        const isSmallPill = rect.height <= 46 && rect.width <= 180;
        el.style.setProperty("background-color", isSmallPill ? surfaceHigh : surface, "important");
        el.style.setProperty("border-color", border, "important");
        el.style.setProperty("color", textPrimary, "important");
        el.dataset.agyFix = "light-ctrl";
        el.dataset.agyFixTheme = cfg.themeId;
      } else if (!isLight && avg > 225) {
        // 深色模式下出现硬编码纯白背景控件
        el.style.setProperty("background-color", surfaceHigh, "important");
        el.style.setProperty("border-color", border, "important");
        el.style.setProperty("color", textPrimary, "important");
        el.dataset.agyFix = "dark-ctrl";
        el.dataset.agyFixTheme = cfg.themeId;
      }
    }

    // 2. 巡检输入框父级圆角容器 & 分段开关容器（往往是包着 textarea 或 button 的 div）
    const boxes = document.body.querySelectorAll("div, section");
    const boxLimit = Math.min(boxes.length, 500);
    for (let i = 0; i < boxLimit; i++) {
      const el = boxes[i];
      if (!el || !el.isConnected) continue;
      if (el.classList && (el.classList.contains("surface-composer") || el.classList.contains("surface-composer-card"))) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 24) continue;
      // 仅检查可能带有硬编码暗底/亮底的容器（含输入区、分段栏、弹窗卡片）
      const cs = window.getComputedStyle(el);
      const bgRgb = parseRgb(cs.backgroundColor);
      if (!bgRgb || bgRgb.a < 0.75) continue;
      const maxC = Math.max(bgRgb.r, bgRgb.g, bgRgb.b);
      const minC = Math.min(bgRgb.r, bgRgb.g, bgRgb.b);
      if (maxC - minC > 26) continue;
      const avg = (bgRgb.r + bgRgb.g + bgRgb.b) / 3;

      if (isLight && avg < 58) {
        const isPillTrack = rect.height <= 52 && rect.width <= 240;
        el.style.setProperty("background-color", isPillTrack ? controlTrack : surface, "important");
        el.style.setProperty("border-color", border, "important");
        el.dataset.agyFix = "light-box";
        el.dataset.agyFixTheme = cfg.themeId;
      } else if (!isLight && avg > 228) {
        el.style.setProperty("background-color", surface, "important");
        el.style.setProperty("border-color", border, "important");
        el.dataset.agyFix = "dark-box";
        el.dataset.agyFixTheme = cfg.themeId;
      }
    }
  }

  function applyThemeNow() {
    if (!currentCfg || isApplying) return;
    const html = document.documentElement;
    if (!html) return;

    isApplying = true;
    try {
      const isLight = Boolean(currentCfg.isLight);
      const scheme = isLight ? "light" : "dark";

      // 第一层：同步本地深浅色类名
      syncLocalThemeClasses(isLight);

      // 第二层：全量语义 CSS 变量映射
      discoverCssVariables();
      const tokens = buildSemanticTokenMap(currentCfg);

      html.style.removeProperty("filter");
      html.style.setProperty("color-scheme", scheme, "important");
      applyTokensToElement(html, tokens);

      if (document.body) {
        document.body.style.setProperty("color-scheme", scheme, "important");
        document.body.style.setProperty("background-color", tokens["--mat-sys-background"], "important");
        document.body.style.setProperty("color", tokens["--mat-sys-on-surface"], "important");
        applyTokensToElement(document.body, tokens);

        const scopes = document.body.querySelectorAll("ga-root, .app-brand, ga-remote-agents, #gb, [data-theme], [style*='--']");
        const limit = Math.min(scopes.length, 60);
        for (let i = 0; i < limit; i++) {
          applyTokensToElement(scopes[i], tokens);
        }

        // 第三层：输入栏专项美化 + 顶栏反馈按钮对齐 + 全站对比度安全网
        styleComposerElements(currentCfg);
        fixHeaderFeedbackButton();
        enforceContrastSafetyNet(currentCfg);
      }
    } finally {
      isApplying = false;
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
    scheduleApply(160);
    setTimeout(() => { try { applyThemeNow(); } catch (_) {} }, 700);
    setTimeout(() => { try { applyThemeNow(); } catch (_) {} }, 1800);
  }

  function startObserver() {
    if (!document.body) {
      setTimeout(startObserver, 120);
      return;
    }
    try { applyThemeNow(); } catch (_) {}

    const mo = new MutationObserver(() => {
      if (currentCfg && !isApplying) scheduleApply(150);
    });
    mo.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "data-theme"]
    });

    const htmlMo = new MutationObserver(() => {
      if (currentCfg && !isApplying) scheduleApply(100);
    });
    htmlMo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"]
    });
  }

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

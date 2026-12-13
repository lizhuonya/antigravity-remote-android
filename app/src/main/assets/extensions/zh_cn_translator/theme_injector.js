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

  const STORAGE_KEY = "agy_remote_theme_v1";
  let currentCfg = null;
  let scanTimer = null;

  function loadCachedTheme() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && parsed.themeId) {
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
    if (a < 0.7) return null;
    return { r: parseInt(m[1], 10), g: parseInt(m[2], 10), b: parseInt(m[3], 10) };
  }

  function clearElementOverrides(el) {
    if (!el || !el.style) return;
    if (el.dataset && el.dataset.agyStyled) {
      el.style.removeProperty("background-color");
      el.style.removeProperty("border-color");
      delete el.dataset.agyStyled;
    }
  }

  function clearMediaInvert() {
    const media = document.querySelectorAll("[data-agy-media-inv]");
    for (const el of media) {
      el.style.removeProperty("filter");
      delete el.dataset.agyMediaInv;
    }
  }

  /**
   * 纯 CSSOM 主题着色（100% 绕过页面 CSP，100% 兼容 GeckoView）：
   * - 浅纸模式：对 html 施加柔和浅纸滤镜，并对图片/头像/视频自动反向还原色彩
   * - 深色系（雾蓝 / 纯黑 / 壁纸）：对 html/body 及内层实心深灰背景容器精确改写 background-color & border-color
   */
  function applyThemeNow() {
    if (!currentCfg) return;
    const html = document.documentElement;
    if (!html) return;

    const isLight = Boolean(currentCfg.isLight);
    const bg = currentCfg.bg || "#0B1220";
    const surface = currentCfg.surface || "#141F33";
    const border = currentCfg.border || "#263856";
    const accent = currentCfg.accent || "#7AA8F8";

    if (isLight) {
      // 先还原深色系对内层容器的内联覆盖，避免叠加变脏
      const styled = document.querySelectorAll("[data-agy-styled]");
      for (const el of styled) clearElementOverrides(el);

      html.style.setProperty("color-scheme", "light", "important");
      html.style.setProperty(
        "filter",
        "invert(0.925) hue-rotate(180deg) brightness(1.04) contrast(0.96)",
        "important"
      );
      html.style.setProperty("background-color", "#0A0C10", "important");
      if (document.body) {
        document.body.style.removeProperty("background-color");
      }

      // 保护头像、图片、视频、画布不被反色
      if (document.body) {
        const media = document.body.querySelectorAll("img, video, picture, canvas");
        for (const el of media) {
          el.style.setProperty("filter", "invert(1) hue-rotate(180deg)", "important");
          el.dataset.agyMediaInv = "1";
        }
      }
      return;
    }

    // 深色主题（雾蓝 / 纯黑 / 壁纸）
    html.style.removeProperty("filter");
    clearMediaInvert();

    html.style.setProperty("color-scheme", "dark", "important");
    html.style.setProperty("background-color", bg, "important");

    if (!document.body) return;
    document.body.style.setProperty("background-color", bg, "important");

    // 给常见容器与所有中性深灰实心背景元素精确换色
    const candidates = document.body.querySelectorAll("div, main, header, nav, aside, section, form, footer, pre");
    const limit = Math.min(candidates.length, 600);
    for (let i = 0; i < limit; i++) {
      const el = candidates[i];
      if (!el || !el.isConnected) continue;

      if (el.tagName === "PRE") {
        el.style.setProperty("background-color", surface, "important");
        el.style.setProperty("border-color", border, "important");
        el.style.setProperty("border-radius", "12px", "important");
        el.dataset.agyStyled = "surface";
        continue;
      }

      // 如果之前已经打过分类标记，直接刷成新主题色
      if (el.dataset && el.dataset.agyStyled) {
        const role = el.dataset.agyStyled;
        el.style.setProperty("background-color", role === "base" ? bg : surface, "important");
        el.style.setProperty("border-color", border, "important");
        continue;
      }

      const rect = el.getBoundingClientRect();
      if (rect.width < 60 || rect.height < 28) continue;

      const cs = window.getComputedStyle(el);
      const rgb = parseRgb(cs.backgroundColor);
      if (!rgb) continue;

      const maxC = Math.max(rgb.r, rgb.g, rgb.b);
      const minC = Math.min(rgb.r, rgb.g, rgb.b);
      const chroma = maxC - minC;

      // 仅对中性深灰（避免误伤彩色按钮、状态标签、代码高亮）换色
      if (chroma <= 26 && maxC <= 68) {
        const avg = (rgb.r + rgb.g + rgb.b) / 3;
        const role = avg <= 28 ? "base" : "surface";
        el.style.setProperty("background-color", role === "base" ? bg : surface, "important");
        el.style.setProperty("border-color", border, "important");
        el.dataset.agyStyled = role;
      }
    }

    // 输入框光标颜色跟随主题强调色
    const inputs = document.body.querySelectorAll("textarea, [contenteditable='true']");
    for (const inp of inputs) {
      inp.style.setProperty("caret-color", accent, "important");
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
    scheduleApply(180);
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
      if (currentCfg) scheduleApply(120);
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  // 1) 首屏 0ms 从 localStorage 立即恢复上次主题，杜绝闪烁
  const cached = loadCachedTheme();
  if (cached) {
    currentCfg = cached;
    try { applyThemeNow(); } catch (_) {}
  }

  // 2) 监听原生实时切换 & 拉取最新主题配置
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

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

  const STYLE_ID = "agy-remote-theme-style";
  let currentCfg = {
    themeId: "dsh_mist",
    isLight: false,
    bg: "#0D1118",
    surface: "#151C28",
    border: "#253143",
    accent: "#7AA8F8",
    fontScaleMode: "standard",
    fontSizePx: 15.5
  };

  function buildCss(cfg) {
    const bg = cfg.bg || "#0D1118";
    const surface = cfg.surface || "#151C28";
    const border = cfg.border || "#253143";
    const accent = cfg.accent || "#7AA8F8";
    const fs = Number(cfg.fontSizePx) || 15.5;
    const codeFs = Math.max(12, fs - 2);
    const isLight = Boolean(cfg.isLight);

    // 针对浅纸主题：采用柔和的浅色阅读观感，同时保护头像、图片、视频与 SVG 色彩不被破坏
    const lightRules = isLight
      ? `
        html {
          color-scheme: light !important;
          filter: invert(0.92) hue-rotate(180deg) brightness(1.03) contrast(0.96);
          background-color: #0b0d10 !important;
        }
        img, video, picture, canvas, svg[data-preserve-color], [class*="avatar"], [class*="Avatar"] {
          filter: invert(1) hue-rotate(180deg) !important;
        }
      `
      : `
        html, body {
          color-scheme: dark !important;
          background-color: ${bg} !important;
        }
        main, header, nav, aside, [role="main"], [role="dialog"] {
          border-color: ${border} !important;
        }
      `;

    return `
      /* Antigravity Remote 精致主题与排版增强 */
      html, body {
        transition: background-color 220ms ease, color 220ms ease !important;
        -webkit-font-smoothing: antialiased !important;
        text-rendering: optimizeLegibility !important;
      }

      ${lightRules}

      /* 对话正文与 Markdown 呼吸感排版 */
      article, [class*="markdown"], [class*="prose"], [class*="message"] {
        font-size: ${fs}px !important;
        line-height: 1.66 !important;
        letter-spacing: 0.01em !important;
      }
      p {
        line-height: 1.66 !important;
      }

      /* 代码块圆角、质感描边与横向丝滑滚动 */
      pre {
        border-radius: 14px !important;
        border: 1px solid ${border} !important;
        background-color: ${isLight ? "rgba(0,0,0,0.06)" : surface} !important;
        padding: 12px 14px !important;
        overflow-x: auto !important;
        -webkit-overflow-scrolling: touch !important;
      }
      pre code {
        font-size: ${codeFs}px !important;
        line-height: 1.55 !important;
      }
      :not(pre) > code {
        border-radius: 6px !important;
        padding: 1px 5px !important;
        font-size: 0.92em !important;
      }

      /* 输入框圆角与克制焦点光晕 */
      textarea, [contenteditable="true"] {
        font-size: ${fs}px !important;
        line-height: 1.55 !important;
        caret-color: ${accent} !important;
      }
      textarea:focus, [contenteditable="true"]:focus {
        outline-color: ${accent} !important;
      }

      /* 滚动条极简细化 */
      ::-webkit-scrollbar {
        width: 4px !important;
        height: 4px !important;
      }
      ::-webkit-scrollbar-track {
        background: transparent !important;
      }
      ::-webkit-scrollbar-thumb {
        background: ${border} !important;
        border-radius: 999px !important;
      }

      /* 选中文字高亮跟随主题强调色 */
      ::selection {
        background: ${accent}44 !important;
      }
    `;
  }

  function applyTheme(cfg) {
    if (!cfg || typeof cfg !== "object") return;
    currentCfg = Object.assign({}, currentCfg, cfg);
    try {
      const root = document.head || document.documentElement;
      if (!root) {
        setTimeout(() => applyTheme(currentCfg), 60);
        return;
      }
      let styleEl = document.getElementById(STYLE_ID);
      if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.id = STYLE_ID;
        root.appendChild(styleEl);
      }
      styleEl.textContent = buildCss(currentCfg);
    } catch (_) {}
  }

  if (typeof browser !== "undefined" && browser.runtime) {
    browser.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === "THEME_UPDATE" && msg.theme) {
        applyTheme(msg.theme);
      }
    });

    browser.runtime.sendMessage({ type: "GET_THEME" })
      .then((res) => {
        if (res && res.theme) {
          applyTheme(res.theme);
        } else {
          applyTheme(currentCfg);
        }
      })
      .catch(() => {
        applyTheme(currentCfg);
      });
  } else {
    applyTheme(currentCfg);
  }
})();

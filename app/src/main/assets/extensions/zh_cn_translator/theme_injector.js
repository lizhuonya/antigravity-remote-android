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

  let currentCfg = null;
  let scanTimer = null;

  function parseRgb(str) {
    if (!str || str === "transparent" || str === "rgba(0, 0, 0, 0)") return null;
    const m = str.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)/i);
    if (!m) return null;
    const a = m[4] !== undefined ? parseFloat(m[4]) : 1;
    if (a < 0.75) return null;
    return { r: parseInt(m[1], 10), g: parseInt(m[2], 10), b: parseInt(m[3], 10) };
  }

  /**
   * 识别反重力网页内层实心深灰容器，打上 data-agy-bg="base" / "surface" 标记，
   * 配合 background.js 的引擎级 insertCSS 实现纯黑 AMOLED / 雾蓝 / 壁纸色真正覆盖整个主界面！
   */
  function tagDarkContainers() {
    if (!document.body || !currentCfg) return;
    const isLight = Boolean(currentCfg.isLight);

    // 浅纸模式由引擎级 html filter 整体接管，无需对内层元素改写 data-agy-bg
    if (isLight) {
      const tagged = document.querySelectorAll("[data-agy-bg]");
      for (const el of tagged) el.removeAttribute("data-agy-bg");
      return;
    }

    const candidates = document.body.querySelectorAll("div, main, header, nav, aside, section, form");
    const limit = Math.min(candidates.length, 450);
    for (let i = 0; i < limit; i++) {
      const el = candidates[i];
      if (!el || !el.isConnected) continue;
      // 跳过已标记或面积过小的装饰元素
      const rect = el.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 36) continue;

      const cs = window.getComputedStyle(el);
      const rgb = parseRgb(cs.backgroundColor);
      if (!rgb) continue;

      const maxC = Math.max(rgb.r, rgb.g, rgb.b);
      const minC = Math.min(rgb.r, rgb.g, rgb.b);
      const chroma = maxC - minC;

      // 仅对中性深灰（避免误伤彩色按钮、代码高亮、状态徽章）进行主题映射
      if (chroma <= 22 && maxC <= 58) {
        const avg = (rgb.r + rgb.g + rgb.b) / 3;
        if (avg <= 28) {
          el.setAttribute("data-agy-bg", "base");
        } else {
          el.setAttribute("data-agy-bg", "surface");
        }
      }
    }
  }

  function scheduleTagScan() {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      scanTimer = null;
      try { tagDarkContainers(); } catch (_) {}
    }, 150);
  }

  function applyThemeConfig(cfg) {
    if (!cfg || typeof cfg !== "object") return;
    currentCfg = cfg;
    scheduleTagScan();
    setTimeout(scheduleTagScan, 600);
    setTimeout(scheduleTagScan, 1600);
  }

  function startObserver() {
    if (!document.body) {
      setTimeout(startObserver, 200);
      return;
    }
    const mo = new MutationObserver(() => {
      if (currentCfg && !currentCfg.isLight) {
        scheduleTagScan();
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
    scheduleTagScan();
  }

  if (typeof browser !== "undefined" && browser.runtime) {
    browser.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === "THEME_UPDATE" && msg.theme) {
        applyThemeConfig(msg.theme);
      }
    });

    browser.runtime.sendMessage({ type: "GET_THEME" })
      .then((res) => {
        if (res && res.theme) {
          applyThemeConfig(res.theme);
        }
      })
      .catch(() => {});
  }

  startObserver();
})();

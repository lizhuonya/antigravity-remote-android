(() => {
  "use strict";

  // 清理早期版本遗留的 localStorage 主题缓存与内联脏样式，避免出现黑底黑字或白框异常
  try {
    localStorage.removeItem("agy_remote_theme_v1");
  } catch (_) {}

  function cleanupLegacyInlineStyles() {
    try {
      const html = document.documentElement;
      if (html && html.style) {
        html.style.removeProperty("filter");
        html.style.removeProperty("color-scheme");
        html.style.removeProperty("background-color");
      }
      if (document.body && document.body.style) {
        document.body.style.removeProperty("background-color");
      }
      const styled = document.querySelectorAll("[data-agy-styled]");
      for (const el of styled) {
        el.style.removeProperty("background-color");
        el.style.removeProperty("border-color");
        delete el.dataset.agyStyled;
      }
      const media = document.querySelectorAll("[data-agy-media-inv]");
      for (const el of media) {
        el.style.removeProperty("filter");
        delete el.dataset.agyMediaInv;
      }
    } catch (_) {}
  }

  cleanupLegacyInlineStyles();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", cleanupLegacyInlineStyles);
  }
})();

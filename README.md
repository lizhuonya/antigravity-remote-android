# 反重力远程控制（Antigravity Remote）Android 客户端

专为 **Google Antigravity Remote Control** (`https://antigravity.google.com`) 封装的原生 Android 独立客户端。

## 核心特性

1. **稳定通过 Google 账号登录 & 长期免登**
   - 内置 **Mozilla GeckoView（独立 Firefox 134 内核）**，非系统 Android WebView，不会触发 Google 登录的 `403 disallowed_useragent` 拦截。
   - 独立持久化 Profile，Cookie 与登录态长期保留，重启 App 无需重复登录。
2. **全屏沉浸界面**
   - 彻底隐藏浏览器地址栏与多余控件，支持全面屏 Edge-to-Edge 沉浸式适配与软键盘自动避让。
   - 内置可自由拖拽的半透明悬浮控制球，支持隐藏，轻点唤出全中文底部控制台。
3. **网页界面实时汉化（内置 WebExtension）**
   - 自动将 Remote Control 网页界面（导航、实例状态、审批按钮、产物/终端/变更文件标签、占位提示等）实时汉化为简体中文。
   - 严格跳过 `<pre>`、`<code>`、编辑器、终端输出与用户输入区，不破坏任何代码和 AI 回复内容。
   - 支持在底部控制台中随时一键开关（无损即时还原英文）。
4. **状态栏常驻通知与后台保活**
   - 启用轻量级前台服务，在下拉通知栏实时展示当前会话标题。
   - 通知栏自带 **“回到界面”**、**“刷新连接”**、**“停止常驻”** 快捷按钮。
5. **直达链接接管与实用增强**
   - 支持直接接管 `https://antigravity.google.com/...` 链接（含 `agy /remote-control` 生成的 `/r/<id>` 会话直达链接）。
   - 支持桌面端宽屏模式（适合手机查看 Diff）、保持屏幕常亮、防误触双击退出。

## 二次修改与重新打包

- **扩充汉化词典**：直接编辑 `app/src/main/assets/extensions/zh_cn_translator/content.js` 中的 `EXACT_DICT` 与 `PATTERN_RULES`。
- **重新编译 APK**：在项目根目录执行 `.\build_apk.ps1`。

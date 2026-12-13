(() => {
  "use strict";

  // 绝不干扰 Google 账号登录/安全验证页面
  const host = (window.location && window.location.hostname) || "";
  if (
    host === "accounts.google.com" ||
    host === "myaccount.google.com" ||
    host === "gds.google.com" ||
    host === "accounts.youtube.com"
  ) {
    return;
  }

  // 高覆盖率 Antigravity Remote Control 真实界面汉化词典
  const EXACT_DICT = {
    // 导航与全局
    "Antigravity": "反重力 Antigravity",
    "Remote Control": "远程控制",
    "Remote Agents": "云端代理",
    "Dashboard": "控制台",
    "Home": "首页",
    "Inbox": "收件箱",
    "All": "全部",
    "Unread": "未读",
    "Pinned": "已置顶",
    "Archived": "已归档",
    "Conversations": "会话列表",
    "Conversation": "会话",
    "New conversation": "新建会话",
    "New Conversation": "新建会话",
    "New chat": "新建对话",
    "New Chat": "新建对话",
    "New task": "新建任务",
    "New Task": "新建任务",
    "Projects": "项目",
    "Workspaces": "工作区",
    "Workspace": "工作区",
    "Instances": "主机实例",
    "Instance": "实例",
    "Machines": "设备列表",
    "Machine": "设备",
    "Devices": "设备",
    "Device": "设备",
    "Settings": "设置",
    "General": "通用",
    "Application": "应用程序",
    "Shortcuts": "快捷键",
    "Keyboard Shortcuts": "快捷键",
    "Give Feedback": "提交反馈",
    "Preferences": "偏好设置",
    "Account": "账号",
    "Profile": "个人资料",
    "Sign in": "登录",
    "Sign In": "登录",
    "Sign out": "退出登录",
    "Sign Out": "退出登录",
    "Log in": "登录",
    "Log out": "退出登录",
    "Help": "帮助",
    "Documentation": "文档",
    "Docs": "文档",
    "Feedback": "反馈",
    "Send feedback": "发送反馈",
    "About": "关于",
    "Search": "搜索",
    "Filter": "筛选",
    "Sort": "排序",
    "Refresh": "刷新",
    "Reload": "重新加载",
    "Close": "关闭",
    "Back": "返回",
    "Next": "下一步",
    "Previous": "上一步",
    "Done": "完成",
    "Save": "保存",
    "Saved": "已保存",
    "Apply": "应用",
    "Reset": "重置",
    "Clear": "清除",
    "Edit": "编辑",
    "Delete": "删除",
    "Remove": "移除",
    "Rename": "重命名",
    "Archive": "归档",
    "Unarchive": "取消归档",
    "Pin": "置顶",
    "Unpin": "取消置顶",
    "Mark Unread": "标为未读",
    "Mark unread": "标为未读",
    "Mark Read": "标为已读",
    "Mark read": "标为已读",
    "Mark as unread": "标为未读",
    "Mark as read": "标为已读",
    "Fork": "创建分支",
    "Fork conversation": "创建会话分支",
    "Duplicate": "创建副本",
    "Star": "收藏",
    "Unstar": "取消收藏",
    "Copy": "复制",
    "Copy link": "复制链接",
    "Copy text": "复制文本",
    "Copy code": "复制代码",
    "Copied": "已复制",
    "Copied!": "已复制！",
    "Share": "分享",
    "Download": "下载",
    "Upload": "上传",
    "Upload file": "上传文件",
    "Upload files": "上传文件",
    "Upload image": "上传图片",
    "Attach": "添加附件",
    "Attach file": "添加文件",
    "Export": "导出",
    "Import": "导入",
    "Open": "打开",
    "View": "查看",
    "Preview": "预览",
    "Expand": "展开",
    "Collapse": "收起",
    "Show more": "显示更多",
    "Show less": "收起内容",
    "View all": "查看全部",
    "Select all": "全选",
    "More": "更多",
    "More options": "更多选项",
    "Set up": "去配置",
    "Setup": "配置",
    "Configure": "配置",
    "Manage": "管理",

    // Add Context / 上下文菜单（实机截图重点）
    "Add Context": "添加上下文",
    "Add context": "添加上下文",
    "Context": "上下文",
    "Files": "文件",
    "File": "文件",
    "Folder": "文件夹",
    "Folders": "文件夹",
    "Mentions": "提及",
    "Mention": "提及",
    "Actions": "快捷操作",
    "Action": "操作",
    "Browser": "浏览器",
    "Drive": "云端硬盘",
    "Google Drive": "Google 云端硬盘",
    "Photos": "相册",
    "Images": "图片",
    "Image": "图片",
    "Camera": "拍照",
    "Code": "代码",
    "Web": "网页",
    "URL": "网址",
    "Link": "链接",
    "Workflows": "工作流",
    "Skills": "技能",
    "Rules": "规则",
    "Plugins": "插件",
    "MCP": "MCP 工具",
    "Tools": "工具",

    // 连接与主机状态
    "Connect": "连接",
    "Disconnect": "断开连接",
    "Reconnect": "重新连接",
    "Connected": "已连接",
    "Disconnected": "已断开",
    "Connecting": "连接中",
    "Connecting...": "正在连接...",
    "Reconnecting": "重连中",
    "Reconnecting...": "正在重新连接...",
    "Online": "在线",
    "Offline": "离线",
    "Active": "活跃",
    "Idle": "空闲",
    "Ready": "就绪",
    "Busy": "忙碌",
    "Available": "可用",
    "Unavailable": "不可用",
    "Switch instance": "切换主机实例",
    "Select an instance": "选择一个主机实例",
    "No instances available": "暂无可用主机实例",
    "No active instances": "暂无在线主机实例",
    "No machines online": "暂无在线设备",
    "Enable Remote Control": "开启远程控制",

    // Agent 状态与任务审批
    "Approve": "批准",
    "Approved": "已批准",
    "Reject": "拒绝",
    "Rejected": "已拒绝",
    "Allow": "允许",
    "Allow once": "仅允许本次",
    "Allow Once": "仅允许本次",
    "Allow always": "始终允许",
    "Allow Always": "始终允许",
    "Allow for this session": "本会话始终允许",
    "Deny": "拒绝",
    "Proceed": "继续执行",
    "Continue": "继续",
    "Cancel": "取消",
    "Stop": "停止",
    "Stop generating": "停止生成",
    "Pause": "暂停",
    "Resume": "恢复",
    "Retry": "重试",
    "Regenerate": "重新生成",
    "Run": "运行",
    "Run command": "运行命令",
    "Accept": "接受",
    "Accept all": "全部接受",
    "Decline": "拒绝",
    "Discard": "放弃",
    "Submit": "提交",
    "Send": "发送",
    "Confirm": "确认",
    "Undo": "撤销",
    "Redo": "重做",
    "Waiting for input": "等待输入",
    "Waiting for approval": "等待审批",
    "Approval required": "需要审批",
    "Permission required": "需要权限确认",
    "Action required": "需要你的操作",
    "Review required": "需要审核",
    "Thinking": "思考中",
    "Thinking...": "正在思考...",
    "Thought": "已思考",
    "Working": "执行中",
    "Working...": "正在执行...",
    "Running": "运行中",
    "Running...": "正在运行...",
    "Loading": "加载中",
    "Loading...": "正在加载...",
    "Pending": "等待中",
    "Queued": "排队中",
    "In progress": "进行中",
    "In Progress": "进行中",
    "Completed": "已完成",
    "Finished": "已完成",
    "Success": "成功",
    "Succeeded": "执行成功",
    "Failed": "失败",
    "Error": "错误",
    "Warning": "警告",
    "Cancelled": "已取消",
    "Canceled": "已取消",

    // 侧边辅助面板与开发视图
    "Artifacts": "产物文档",
    "Artifact": "产物",
    "Files Changed": "变更文件",
    "Changed files": "变更文件",
    "Changes": "代码变更",
    "Diff": "差异对比",
    "Terminal": "终端",
    "Terminals": "终端列表",
    "Subagents": "子代理",
    "Subagent": "子代理",
    "Background Tasks": "后台任务",
    "Background tasks": "后台任务",
    "Tasks": "任务",
    "Steps": "执行步骤",
    "Plan": "计划",
    "Implementation Plan": "实施计划",
    "Review": "审核",
    "Output": "输出",
    "Logs": "日志",
    "Console": "控制台",
    "History": "历史记录",
    "Recent": "最近",
    "Today": "今天",
    "Yesterday": "昨天",
    "Model": "模型",
    "Models": "模型",
    "Mode": "模式",
    "Fast": "快速",
    "Planning": "规划模式",
    "Effort": "思考深度",
    "Low": "低",
    "Medium": "中",
    "High": "高",
    "Notifications": "通知",
    "Enable notifications": "开启通知",
    "Theme": "主题",
    "Appearance": "外观",
    "Dark": "深色",
    "Light": "浅色",
    "System": "跟随系统",
    "Just now": "刚刚",

    // 常见输入框占位符
    "Ask anything...": "输入指令或问题...",
    "Ask anything": "输入指令或问题",
    "Ask Antigravity...": "向反重力发送指令...",
    "Type a message...": "输入消息...",
    "Send a message...": "发送消息...",
    "Send a follow-up...": "发送追问或补充指令...",
    "Write a prompt...": "输入提示词...",
    "Message Antigravity...": "发送消息给反重力...",
    "Search conversations...": "搜索会话...",
    "Search files...": "搜索文件...",
    "Add a comment...": "添加批注..."
  };

  const LOWER_DICT = Object.create(null);
  for (const [k, v] of Object.entries(EXACT_DICT)) {
    LOWER_DICT[k.toLowerCase()] = v;
  }

  // 动态模板正则（含 Thought for 8s / 16m ago / 1h ago 等实机高频短语）
  const PATTERN_RULES = [
    [/^Thought for\s+(\d+)\s*s$/i, "思考了 $1 秒"],
    [/^Thought for\s+(\d+)\s*m\s*(\d+)\s*s$/i, "思考了 $1 分 $2 秒"],
    [/^Thought for\s+(\d+)\s*m$/i, "思考了 $1 分钟"],
    [/^Thought for\s+(\d+)\s+seconds?$/i, "思考了 $1 秒"],
    [/^Thought for\s+(\d+)\s+minutes?$/i, "思考了 $1 分钟"],
    [/^Thought for less than a second$/i, "思考了不到 1 秒"],
    [/^Thinking for\s+(\d+)\s*s$/i, "已思考 $1 秒"],
    [/^(\d+)\s*s\s+ago$/i, "$1 秒前"],
    [/^(\d+)\s*m\s+ago$/i, "$1 分钟前"],
    [/^(\d+)\s*h\s+ago$/i, "$1 小时前"],
    [/^(\d+)\s*d\s+ago$/i, "$1 天前"],
    [/^(\d+)\s*w\s+ago$/i, "$1 周前"],
    [/^(\d+)\s+seconds?\s+ago$/i, "$1 秒前"],
    [/^(\d+)\s+minutes?\s+ago$/i, "$1 分钟前"],
    [/^(\d+)\s+hours?\s+ago$/i, "$1 小时前"],
    [/^(\d+)\s+days?\s+ago$/i, "$1 天前"],
    [/^(\d+)\s+files?\s+changed$/i, "$1 个文件已变更"],
    [/^(\d+)\s+tasks?\s+running$/i, "$1 个任务运行中"],
    [/^(\d+)\s+agents?\s+running$/i, "$1 个代理运行中"],
    [/^(\d+)\s+instances?\s+online$/i, "$1 台主机在线"],
    [/^Connected to\s+(.+)$/i, "已连接到 $1"],
    [/^Connecting to\s+(.+)\.\.\.$/i, "正在连接到 $1..."],
    [/^Disconnected from\s+(.+)$/i, "已断开与 $1 的连接"]
  ];

  const SKIP_TAGS = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "PRE", "CODE", "KBD", "SAMP", "SVG", "MATH", "IFRAME"
  ]);

  const ATTRS_TO_TRANSLATE = ["placeholder", "aria-label", "title"];

  const originalTextMap = new WeakMap();
  const originalAttrMap = new WeakMap();
  const observedRoots = new WeakSet();
  const activeShadowRoots = new Set();

  let enabled = true;
  let scheduled = false;
  let translatedCount = 0;
  let lastReportedCount = -1;

  function reportStats() {
    if (translatedCount === lastReportedCount) return;
    lastReportedCount = translatedCount;
    if (typeof browser !== "undefined" && browser.runtime) {
      browser.runtime.sendMessage({
        type: "STATS",
        count: translatedCount,
        host: host
      }).catch(() => {});
    }
  }

  function shouldSkipElement(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (el.isContentEditable) return true;
    const cls = typeof el.className === "string" ? el.className : "";
    if (
      cls.includes("monaco-editor") ||
      cls.includes("xterm") ||
      cls.includes("cm-editor") ||
      cls.includes("code-block") ||
      cls.includes("hljs") ||
      cls.includes("shiki")
    ) {
      return true;
    }
    return false;
  }

  function hasSkippedAncestor(node) {
    let cur = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    while (cur) {
      if (shouldSkipElement(cur)) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function translateString(raw) {
    if (!raw || raw.length > 96) return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;

    let translated = EXACT_DICT[trimmed] || LOWER_DICT[trimmed.toLowerCase()];
    if (!translated) {
      for (const [regex, replacement] of PATTERN_RULES) {
        if (regex.test(trimmed)) {
          translated = trimmed.replace(regex, replacement);
          break;
        }
      }
    }
    if (!translated || translated === trimmed) return null;

    const leading = raw.match(/^\s*/)[0];
    const trailing = raw.match(/\s*$/)[0];
    return leading + translated + trailing;
  }

  function processTextNode(textNode) {
    if (hasSkippedAncestor(textNode)) return;
    if (enabled) {
      const current = textNode.nodeValue;
      const mapped = translateString(current);
      if (mapped && mapped !== current) {
        if (!originalTextMap.has(textNode)) {
          originalTextMap.set(textNode, current);
          translatedCount++;
        }
        textNode.nodeValue = mapped;
      }
    } else if (originalTextMap.has(textNode)) {
      textNode.nodeValue = originalTextMap.get(textNode);
      originalTextMap.delete(textNode);
    }
  }

  function processElementAttrs(el) {
    if (shouldSkipElement(el) || hasSkippedAncestor(el)) return;
    let saved = originalAttrMap.get(el);

    if (enabled) {
      for (const attr of ATTRS_TO_TRANSLATE) {
        if (!el.hasAttribute(attr)) continue;
        const val = el.getAttribute(attr);
        const mapped = translateString(val);
        if (mapped && mapped !== val) {
          if (!saved) {
            saved = {};
            originalAttrMap.set(el, saved);
          }
          if (!(attr in saved)) {
            saved[attr] = val;
          }
          el.setAttribute(attr, mapped);
        }
      }
    } else if (saved) {
      for (const [attr, orig] of Object.entries(saved)) {
        if (el.hasAttribute(attr)) {
          el.setAttribute(attr, orig);
        }
      }
      originalAttrMap.delete(el);
    }
  }

  function observeRoot(root) {
    if (!root || observedRoots.has(root)) return;
    observedRoots.add(root);
    const mo = new MutationObserver((mutations) => {
      if (!enabled) return;
      for (const m of mutations) {
        if (
          (m.type === "childList" && m.addedNodes.length > 0) ||
          m.type === "characterData"
        ) {
          scheduleFullScan();
          break;
        }
      }
    });
    mo.observe(root, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  // 递归穿透所有开放 Shadow DOM
  function walkAndApply(root) {
    if (!root) return;
    observeRoot(root);

    if (root.nodeType === Node.ELEMENT_NODE) {
      if (shouldSkipElement(root)) return;
      processElementAttrs(root);
      if (root.shadowRoot) {
        activeShadowRoots.add(root.shadowRoot);
        walkAndApply(root.shadowRoot);
      }
    }

    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (node.nodeType === Node.ELEMENT_NODE && shouldSkipElement(node)) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      }
    );

    let current = walker.nextNode();
    while (current) {
      if (current.nodeType === Node.TEXT_NODE) {
        processTextNode(current);
      } else if (current.nodeType === Node.ELEMENT_NODE) {
        processElementAttrs(current);
        if (current.shadowRoot) {
          activeShadowRoots.add(current.shadowRoot);
          walkAndApply(current.shadowRoot);
        }
      }
      current = walker.nextNode();
    }
  }

  function scanAll() {
    if (document.documentElement) {
      walkAndApply(document.documentElement);
    }
    for (const sr of activeShadowRoots) {
      if (sr.isConnected) {
        walkAndApply(sr);
      } else {
        activeShadowRoots.delete(sr);
      }
    }
    reportStats();
  }

  function scheduleFullScan() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      scanAll();
    });
  }

  // Hook attachShadow，第一时间捕获动态创建的 Web Component Shadow DOM
  try {
    const origAttachShadow = Element.prototype.attachShadow;
    if (origAttachShadow) {
      Element.prototype.attachShadow = function (init) {
        const sr = origAttachShadow.call(this, init);
        activeShadowRoots.add(sr);
        observeRoot(sr);
        scheduleFullScan();
        return sr;
      };
    }
  } catch (_) {}

  function applyEnabled(newState) {
    enabled = Boolean(newState);
    scanAll();
  }

  // 与宿主 App（background.js）同步汉化开关
  if (typeof browser !== "undefined" && browser.runtime) {
    browser.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === "TRANSLATOR_STATE") {
        applyEnabled(msg.enabled);
      }
    });

    browser.runtime.sendMessage({ type: "GET_STATE" })
      .then((res) => {
        if (res && typeof res.enabled === "boolean") {
          applyEnabled(res.enabled);
        } else {
          applyEnabled(true);
        }
      })
      .catch(() => {
        applyEnabled(true);
      });
  }

  // document_start 阶段注册生命周期触发 + 兜底轻量轮询（防止 SPA 弹窗异步覆写）
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      scanAll();
    }, { once: true });
  } else {
    scanAll();
  }

  window.addEventListener("load", () => scanAll(), { once: true });
  setInterval(() => {
    if (enabled && document.visibilityState === "visible") {
      scanAll();
    }
  }, 1500);

  // ==================== 会话任务完成 / 待审批状态监测（切后台仍持续运行） ====================
  const STOP_BTN_RE = /^(stop|stop generating|cancel|停止|停止生成)$/i;
  const STOP_ARIA_RE = /(stop generating|stop response|cancel generation|停止生成)/i;
  const APPROVAL_BTN_RE = /^(approve|allow|allow once|allow always|proceed|批准|允许|仅允许本次|始终允许|继续执行)$/i;
  const WORKING_TEXT_RE = /^(thinking\.{0,3}|working\.{0,3}|running\.{0,3}|正在思考\.{0,3}|正在执行\.{0,3}|正在运行\.{0,3})$/i;

  let workingSince = 0;
  let idleSince = 0;
  let wasWorkingLongEnough = false;
  let prevHasApproval = false;

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function collectStateInRoot(root, state) {
    if (!root) return;
    const buttons = root.querySelectorAll("button, [role='button']");
    for (const btn of buttons) {
      if (!isElementVisible(btn)) continue;
      const aria = (btn.getAttribute("aria-label") || btn.getAttribute("title") || "").trim();
      const txt = (btn.textContent || "").trim();
      if (
        (txt.length > 0 && txt.length <= 24 && STOP_BTN_RE.test(txt)) ||
        (aria.length > 0 && STOP_ARIA_RE.test(aria))
      ) {
        state.hasStop = true;
      }
      if (txt.length > 0 && txt.length <= 24 && APPROVAL_BTN_RE.test(txt)) {
        state.hasApproval = true;
      }
    }

    if (!state.hasStop) {
      const statusNodes = root.querySelectorAll("span, div, p");
      let checked = 0;
      for (const el of statusNodes) {
        if (++checked > 400) break;
        if (el.children.length > 0) continue;
        const txt = (el.textContent || "").trim();
        if (txt.length > 0 && txt.length <= 20 && WORKING_TEXT_RE.test(txt) && isElementVisible(el)) {
          state.hasWorkingText = true;
          break;
        }
      }
    }
  }

  function sendTaskEvent(event, body) {
    if (typeof browser !== "undefined" && browser.runtime) {
      browser.runtime.sendMessage({
        type: "TASK_EVENT",
        event: event,
        title: document.title || "反重力远程控制",
        body: body
      }).catch(() => {});
    }
  }

  function tickAgentMonitor() {
    if (!document.body) return;
    const state = { hasStop: false, hasWorkingText: false, hasApproval: false };
    collectStateInRoot(document.body, state);
    for (const sr of activeShadowRoots) {
      if (sr.isConnected) {
        collectStateInRoot(sr, state);
      }
    }

    const now = Date.now();
    const isWorking = state.hasStop || state.hasWorkingText;

    if (state.hasApproval && !prevHasApproval) {
      sendTaskEvent("APPROVAL", "代理正在等待你的审批或权限确认，点击立即处理");
    }
    prevHasApproval = state.hasApproval;

    if (isWorking) {
      if (workingSince === 0) workingSince = now;
      idleSince = 0;
      if (now - workingSince >= 1800) {
        wasWorkingLongEnough = true;
      }
    } else {
      if (wasWorkingLongEnough) {
        if (idleSince === 0) {
          idleSince = now;
        } else if (now - idleSince >= 2500) {
          wasWorkingLongEnough = false;
          workingSince = 0;
          idleSince = 0;
          sendTaskEvent("COMPLETED", "当前会话任务已执行完成，点击查看结果");
        }
      } else {
        workingSince = 0;
      }
    }
  }

  setInterval(tickAgentMonitor, 1000);
})();

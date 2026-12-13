const fs = require("fs");
const path = require("path");

const srcDir = process.argv[2] || "D:\\下载\\Antigravity一键汉化";
const extDir = path.join(
  __dirname,
  "app",
  "src",
  "main",
  "assets",
  "extensions",
  "zh_cn_translator"
);

const fullData = JSON.parse(
  fs.readFileSync(path.join(srcDir, "zh_data.json"), "utf8")
);
const slimData = {
  version: fullData.version,
  exact: fullData.exact || {},
  prefix: fullData.prefix || {},
  core: fullData.core || {},
  regex: fullData.regex || [],
  exempt: fullData.exempt || [],
  mentionCategories: fullData.mentionCategories || []
};

const dataOut = path.join(extDir, "zh_data.js");
fs.writeFileSync(
  dataOut,
  "window.__AGY_ZH_DATA__ = " + JSON.stringify(slimData) + ";\n",
  "utf8"
);

let engine = fs.readFileSync(path.join(srcDir, "engine.js"), "utf8");
const marker = "var DATA = /*__AGY_ZH_DATA__*/ {};";
if (!engine.includes(marker)) {
  throw new Error("未在 engine.js 中找到预期的数据注入占位符");
}
engine = engine.replace(marker, "var DATA = window.__AGY_ZH_DATA__ || {};");

const debugHook = "    // 调试句柄（F12 控制台可用 window.__AGY_ZH_DEBUG__.stats() 查看运行状态）";
const reloadInject = `    function reloadData(newData) {
        if (!newData || typeof newData !== 'object') return false;
        DATA = newData;
        DICT = Object.assign(Object.create(null), DATA.exact || {});
        PREFIX_RULES = DATA.prefix || {};
        CORE = DATA.core || {};
        REGEX_RULES = [];
        EXEMPT = DATA.exempt || [];
        MENTION_CATEGORIES = new Set();
        var idx, key;
        for (idx = 0; idx < (DATA.regex || []).length; idx++) {
            try { REGEX_RULES.push({ re: new RegExp(DATA.regex[idx].pattern), rp: DATA.regex[idx].replacement }); } catch (e) {}
        }
        var cats = DATA.mentionCategories || [];
        for (idx = 0; idx < cats.length; idx++) MENTION_CATEGORIES.add(cats[idx]);
        MENTION_CATEGORIES.forEach(function (c) { var zh = DICT[c]; if (zh) MENTION_CATEGORIES.add(zh); });
        lowerDict.clear(); normDict.clear();
        for (key in DICT) {
            var lk2 = key.toLowerCase();
            if (!lowerDict.has(lk2)) lowerDict.set(lk2, DICT[key]);
            var nk2 = normalizeSpace(lk2);
            if (!normDict.has(nk2)) normDict.set(nk2, DICT[key]);
        }
        prefixList = [];
        for (key in PREFIX_RULES) { if (key.length >= 16) prefixList.push([key, PREFIX_RULES[key]]); }
        prefixList.sort(function (a, b) { return b[0].length - a[0].length; });
        var ck = Object.keys(CORE).sort(function (a, b) { return b.length - a.length; });
        CORE_UNION = ck.length ? new RegExp('\\\\b(' + ck.map(escRe).join('|') + ')\\\\b', 'gi') : null;
        stringCache.clear();
        try { safeScan(); } catch (_) {}
        return true;
    }

` + debugHook;
if (engine.includes(debugHook)) {
  engine = engine.replace(debugHook, reloadInject);
  engine = engine.replace("rescan: safeScan,", "reloadData: reloadData,\n        rescan: safeScan,");
  engine = engine.replace("active: true,", "active: true,\n                dictVersion: DATA.releaseTag || DATA.version || '',");
}

const wrappedEngine =
  "(function () {\n" +
  '  var h = (window.location && window.location.hostname) || "";\n' +
  '  if (h === "accounts.google.com" || h === "myaccount.google.com" || h === "gds.google.com" || h === "accounts.youtube.com") return;\n' +
  '  try { if (localStorage.getItem("agy_zh_disabled") === "1") return; } catch (_) {}\n' +
  engine +
  "\n})();\n";

const engineOut = path.join(extDir, "agy_engine.js");
fs.writeFileSync(engineOut, wrappedEngine, "utf8");

console.log(
  "Synced Antigravity-YiJianHanHua dict version:",
  slimData.version,
  "| exact:",
  Object.keys(slimData.exact).length,
  "| prefix:",
  Object.keys(slimData.prefix).length,
  "| core:",
  Object.keys(slimData.core).length,
  "| regex:",
  slimData.regex.length
);
console.log("zh_data.js KB:", Math.round(fs.statSync(dataOut).size / 1024));
console.log("agy_engine.js KB:", Math.round(fs.statSync(engineOut).size / 1024));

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

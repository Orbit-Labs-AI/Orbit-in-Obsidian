"use strict";

// Orbit Collab 0.0.6: automatic document properties and contributions that follow the net change. 0.1.0-dev.5: the
// canonical writer (properties.plan) and the report of 规范全部文档属性.
module.exports = {
  "a property appears twice": "有属性重复出现",
  "a comment among the properties": "属性中有注释",
  "a line that is not a property": "有一行不是属性",
  "a value Orbit cannot read": "有 Orbit 读不懂的值",
  "a drawing keeps its own properties": "绘图保留自己的属性",
  "legacy key": "旧属性",
  "changed value": "值已更改",
  "empty, removed": "空值，已移除",
  "property format": "属性格式",
  "filled": "已补全",
  "property order": "属性顺序",
  "byte order mark": "字节顺序标记",
  "blank lines": "空行",
  "Working…": "处理中…",
  "{files} documents checked · {changed} to change · {missing} with missing properties · {kept} with values to look at · {refused} left alone": "已检查 {files} 篇文档 · {changed} 篇需要调整 · {missing} 篇缺少属性 · {kept} 篇有待人工查看的值 · {refused} 篇保持原样",
  "{written} documents changed; {skipped} skipped because they changed meanwhile or have unsaved text.": "已调整 {written} 篇文档；{skipped} 篇因期间有改动或有未保存的内容而跳过。",
  "Every document's properties are already in order.": "所有文档的属性都已符合规范。",
  "Only the properties change: the order, the format and legacy keys. Text, dates and people are never guessed; missing ones are only listed.": "只调整属性：顺序、格式和旧属性。正文不变，日期和人员从不猜测，缺少的只列出来。",
  "Nothing to report.": "没有需要报告的内容。",
  "Missing: {keys}": "缺少：{keys}",
  "Look at: {keys}": "请查看：{keys}",
  "Left alone: {reason}": "保持原样：{reason}",
  "Skipped: it changed meanwhile or has unsaved text": "已跳过：期间有改动或有未保存的内容",
  "Apply to {count} documents": "应用到 {count} 篇文档",
  "A maintainer applies these changes.": "这些调整由维护者应用。",
};

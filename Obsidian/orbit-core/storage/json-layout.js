"use strict";

const flat = value => typeof value !== "object";

function obsidianRows(value) {
  if (flat(value) || value === null) return [JSON.stringify(value)];
  const list = Array.isArray(value), entries = list ? value.map(item => ["", item]) : Object.entries(value).map(([key, item]) => [`${JSON.stringify(key)}:`, item]);
  if (entries.every(([, item]) => flat(item))) return [JSON.stringify(value)];
  const rows = entries.flatMap(([name, item], index) => {
    const own = obsidianRows(item);
    own[0] = name + own[0];
    if (index < entries.length - 1) own[own.length - 1] += ",";
    return own.map(row => `\t${row}`);
  });
  return [list ? "[" : "{", ...rows, list ? "]" : "}"];
}

function formatJson(value, like) {
  const step = /\n([ \t]+)\S/.exec(like), indent = !step ? (/\n/.test(like.trim()) ? 2 : 0) : step[1][0] === "\t" ? "\t" : step[1].length;
  const text = /^\{\n\t"(?:[^"\\\n]|\\.)*":\S/.test(like) ? obsidianRows(value).join("\n") : JSON.stringify(value, null, indent);
  return like.endsWith("\n") ? `${text}\n` : text;
}

function obsidianText(text) {
  try {
    const value = JSON.parse(text);
    return Object.keys(value).length ? obsidianRows(value).join("\n") : "";
  } catch { return text; }
}

module.exports = { formatJson, obsidianText };

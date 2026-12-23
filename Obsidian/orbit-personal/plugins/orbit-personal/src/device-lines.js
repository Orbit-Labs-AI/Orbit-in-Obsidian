"use strict";
const { fileText } = require("../../../../orbit-core/storage/absent");
const { ensureFolder } = require("../../../core/store-layout");

async function appendLines(vault, path, text) {
  const { adapter } = vault, former = await fileText(adapter, path);
  if (former === null) {
    await ensureFolder(vault, path.slice(0, path.lastIndexOf("/")));
    await adapter.write(path, text);
    return;
  }
  const own = former && !former.endsWith("\n") ? `\n${text}` : text;
  if (typeof adapter.append === "function") await adapter.append(path, own);
  else await adapter.write(path, former + own);
}

function parseLines(text, accept) {
  const lines = [];
  let damaged = 0;
  for (const row of text.split("\n")) {
    if (!row.trim()) continue;
    let value = null;
    try { value = JSON.parse(row); } catch {}
    if (accept(value)) lines.push(value); else damaged++;
  }
  return { lines, damaged };
}

module.exports = { appendLines, parseLines };

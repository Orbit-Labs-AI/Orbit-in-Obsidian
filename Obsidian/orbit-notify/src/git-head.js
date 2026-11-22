"use strict";
const fs = require("fs");
const paths = require("path");

const SAFE_REF = /^refs\/[^\0\r\n\\]+$/;

async function readGitHeadSignature(root, extraPath = "", { files = fs.promises } = {}) {
  if (typeof root !== "string" || !root) return "";
  const read = async file => { try { return await files.readFile(file, "utf8"); } catch { return ""; } };
  const stat = async file => { try { const info = await files.stat(file); return `${info.mtimeMs}:${info.size}`; } catch { return "-"; } };
  let dir = paths.join(root, ".git");
  try {
    const info = await files.stat(dir);
    if (!info.isDirectory()) {
      const pointer = /^gitdir:\s*(.+?)\s*$/m.exec(await read(dir))?.[1];
      dir = pointer ? paths.resolve(root, pointer) : "";
    }
  } catch { dir = ""; }
  const extraStamp = extraPath ? await stat(paths.join(root, extraPath)) : "";
  if (!dir) return "";
  const common = await read(paths.join(dir, "commondir")), shared = common.trim() ? paths.resolve(dir, common.trim()) : dir;
  const head = await read(paths.join(dir, "HEAD")), ref = /^ref:\s*(\S+)\s*$/.exec(head)?.[1];
  const parts = [dir, head.trim(), ...(extraPath ? [extraStamp] : [])];
  if (ref && SAFE_REF.test(ref) && ref.split("/").every(part => part && part !== "." && part !== "..")) {
    for (const base of new Set([dir, shared])) parts.push((await read(paths.join(base, ...ref.split("/")))).trim());
  }
  parts.push(await stat(paths.join(shared, "packed-refs")));
  return parts.join("|");
}

module.exports = { readGitHeadSignature };

"use strict";

const nodePath = require("node:path");
const { randomUUID } = require("node:crypto");
const { flushFile } = require("../../orbit-core/storage/vault-paths");

const isGone = err => ["ENOENT", "ENOTDIR"].includes(err?.code);
const isTaken = err => err?.code === "EEXIST";

async function isThere(fs, file) {
  try { await fs.lstat(file); return true; } catch (err) { if (isGone(err)) return false; throw err; }
}

async function mustBeFree(fs, file) {
  if (await isThere(fs, file)) throw Object.assign(new Error("There is a file at this place already."), { code: "EEXIST" });
}

async function copyToOtherDisk(fs, from, to) {
  const part = nodePath.join(nodePath.dirname(to), `.orbit-sync-${randomUUID()}.tmp`);
  try {
    await fs.copyFile(from, part);
    await flushFile(fs, part).catch(err => { if (!["EPERM", "EACCES"].includes(err?.code)) throw err; });
    if (await secondName(fs, part, to)) return;
    await mustBeFree(fs, to);
    await fs.rename(part, to);
  } finally { await fs.unlink(part).catch(() => {}); }
}

async function move(fs, from, to) {
  try { await fs.rename(from, to); }
  catch (err) {
    if (err?.code !== "EXDEV") throw err;
    await copyToOtherDisk(fs, from, to);
    await fs.unlink(from);
  }
}

async function secondName(fs, from, to) {
  if (!(await fs.lstat(from)).isFile()) return false;
  try { await fs.link(from, to); return true; } catch (err) { if (isTaken(err)) throw err; return false; }
}

async function sameFile(fs, a, b) {
  try { const [x, y] = await Promise.all([fs.stat(a), fs.stat(b)]); return x.ino === y.ino && x.dev === y.dev; } catch { return false; }
}

async function occupy(fs, from, to) {
  await fs.mkdir(nodePath.dirname(to), { recursive: true });
  if (await secondName(fs, from, to)) return true;
  await mustBeFree(fs, to);
  await move(fs, from, to);
  return false;
}

async function place(fs, from, to, discard = file => fs.unlink(file)) { if (await occupy(fs, from, to)) await discard(from).catch(() => {}); }

async function replaceFile(fs, { file, fresh = null, claim, holds, discard = taken => fs.unlink(taken), retire = discard }) {
  await fs.mkdir(nodePath.dirname(claim), { recursive: true });
  let claimed = true, known = false, doubled = false;
  try { await move(fs, file, claim); } catch (err) { if (!isGone(err)) throw err; claimed = false; }
  try {
    known = await holds(claimed ? claim : null);
    if (known && fresh) doubled = await occupy(fs, fresh, file);
  } catch (err) {
    if (!isTaken(err)) { if (claimed) await place(fs, claim, file, discard); throw err; }
    if (claimed) await discard(claim);
    return false;
  }
  if (!known) {
    if (claimed) await place(fs, claim, file, discard).catch(err => { if (!isTaken(err)) throw err; });
    return false;
  }
  if (claimed) await retire(claim);
  if (doubled) await fs.unlink(fresh).catch(() => {});
  return true;
}

async function removeEmptyFolders(fs, root, p) {
  for (let parts = p.split("/").slice(0, -1); parts.length; parts.pop()) {
    const folder = nodePath.join(root, ...parts);
    try { if (!(await fs.lstat(folder)).isDirectory()) return; await fs.rmdir(folder); } catch { return; }
  }
}

module.exports = { replaceFile, place, move, sameFile, isGone, isTaken, isThere, removeEmptyFolders };

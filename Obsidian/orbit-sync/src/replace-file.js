"use strict";

const nodePath = require("node:path");
const { randomUUID } = require("node:crypto");
const { flushFile } = require("../../orbit-core/storage/vault-paths");

const isGone = err => ["ENOENT", "ENOTDIR"].includes(err?.code);
const isTaken = err => err?.code === "EEXIST";
const HALF_COPY = /(?:^|[\\/])\.orbit-sync-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp$/;
const isHalfCopy = path => HALF_COPY.test(path);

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

async function fileNumber(fs, file) {
  const { dev, ino } = await fs.stat(file, { bigint: true });
  return ino ? `${dev}:${ino}` : "";
}

async function oneFile(fs, a, b) {
  const [x, y] = await Promise.all([a, b].map(file => fileNumber(fs, file)));
  return x && y ? x === y : null;
}
const sameFile = (fs, a, b) => oneFile(fs, a, b).then(Boolean, () => false);

async function sameBytes(fs, a, b) {
  const [x, y] = await Promise.all([a, b].map(file => fs.readFile(file)));
  return x.equals(y);
}

async function keepBeside(fs, file, claim) {
  try { await fs.link(file, claim); return true; } catch (err) { if (isGone(err) || isTaken(err)) throw err; }
  try { await fs.copyFile(file, claim); return false; } catch (err) { await fs.unlink(claim).catch(() => {}); throw err; }
}
const isStillThere = async (fs, file, claim, linked) => (linked ? await oneFile(fs, file, claim) : null) ?? sameBytes(fs, file, claim);

async function renameOver(fs, from, to) {
  try { await fs.rename(from, to); }
  catch (err) {
    const mode = ["EPERM", "EACCES"].includes(err?.code) ? (await fs.stat(to)).mode & 0o777 : 0o777;
    if (mode & 0o200) throw err;
    await fs.chmod(to, mode | 0o200);
    try { await fs.rename(from, to); } catch (again) { await fs.chmod(to, mode).catch(() => {}); throw again; }
  }
}

async function occupy(fs, from, to) {
  await fs.mkdir(nodePath.dirname(to), { recursive: true });
  if (await secondName(fs, from, to)) return true;
  await mustBeFree(fs, to);
  await move(fs, from, to);
  return false;
}

async function place(fs, from, to, discard = file => fs.unlink(file)) { if (await occupy(fs, from, to)) await discard(from).catch(() => {}); }

async function fill(fs, { file, fresh, holds }) {
  if (!await holds(null)) return false;
  try { await place(fs, fresh, file); return true; } catch (err) { if (isTaken(err)) return false; throw err; }
}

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

async function versionOf(fs, file) {
  const { ino, size, mtimeNs } = await fs.lstat(file, { bigint: true });
  return [ino, size, mtimeNs].join();
}

async function replaceAtOnce(fs, places) {
  const { file, fresh, claim, holds, discard = taken => fs.unlink(taken), retire = discard } = places, next = `${fresh}.next`;
  const there = await fs.lstat(file).catch(err => { if (isGone(err)) return null; throw err; });
  if (!there) return fill(fs, places);
  if (!there.isFile()) return replaceFile(fs, places);
  await fs.mkdir(nodePath.dirname(claim), { recursive: true });
  const linked = await keepBeside(fs, file, claim);
  let doubled = false, replaced = false, version = "";
  try {
    doubled = await secondName(fs, fresh, next).catch(() => false);
    version = await versionOf(fs, fresh);
    if (!await holds(claim) || !await isStillThere(fs, file, claim, linked)) return false;
    await renameOver(fs, doubled ? next : fresh, file);
    replaced = true;
  } finally {
    if (!replaced) await discard(claim).catch(() => {});
    if (!replaced && doubled) await fs.unlink(next).catch(() => {});
  }
  let savedLate = linked;
  try { savedLate &&= !await holds(claim); }
  finally { if (savedLate) await fs.unlink(fresh).catch(() => {}); }
  if (savedLate) {
    if (await versionOf(fs, file).catch(() => "") === version) await fs.rename(claim, file).catch(() => {});
    return false;
  }
  await retire(claim);
  if (doubled) await fs.unlink(fresh).catch(() => {});
  return true;
}

async function removeEmptyFolders(fs, root, p) {
  for (let parts = p.split("/").slice(0, -1); parts.length; parts.pop()) {
    const folder = nodePath.join(root, ...parts);
    try { if (!(await fs.lstat(folder)).isDirectory()) return; await fs.rmdir(folder); } catch { return; }
  }
}

module.exports = { replaceFile, replaceAtOnce, place, move, fileNumber, sameFile, isGone, isTaken, isThere, isHalfCopy, removeEmptyFolders };

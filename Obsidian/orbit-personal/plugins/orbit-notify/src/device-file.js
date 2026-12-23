"use strict";

const fsp = require("node:fs/promises");
const paths = require("node:path");
const { retryUnreadable } = require("../../../../orbit-core/runtime/plugin-data");

async function readDeviceFile(file) {
  const read = () => fsp.readFile(file, "utf8").then(text => ({ text }), error => (error.code === "ENOENT" ? { text: "" } : { error }));
  const { text, error } = await retryUnreadable(read, found => Boolean(found.error));
  if (error) throw error;
  return text.replace(/\0+/g, "");
}

async function readDeviceJson(file) {
  const text = await readDeviceFile(file);
  if (!text.trim()) return null;
  try { return JSON.parse(text); }
  catch { await fsp.rename(file, `${file}.unreadable-${Date.now().toString(36)}`); return null; }
}

async function writeDeviceFile(file, text) {
  const tmp = `${file}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  await fsp.mkdir(paths.dirname(file), { recursive: true });
  try { await fsp.writeFile(tmp, text, { encoding: "utf8", flush: true }); await fsp.rename(tmp, file); }
  catch (e) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw e; }
}

module.exports = { readDeviceFile, readDeviceJson, writeDeviceFile };

"use strict";

async function readRecord(files, path, parse = value => value) {
  const look = async () => {
    let text;
    try { text = await files.read(path); } catch (failed) { return { unreadable: true, failed: failed || new Error(path) }; }
    if (text === null) return { missing: true };
    try {
      const value = parse(JSON.parse(text));
      if (value != null) return { value };
    } catch {}
    return { unreadable: true };
  };
  const found = await look();
  return found.unreadable ? require("./plugin-data").retryUnreadable(look, again => again.unreadable) : found;
}

const asideName = (path, now = Date.now()) => `${path}.unreadable-${new Date(now).toISOString().replace(/:/g, "-")}`;

module.exports = { readRecord, asideName };

"use strict";

const UNREADABLE_RETRY_MS = 200;

async function retryUnreadable(read, failed) {
  const first = await read();
  if (!failed(first)) return first;
  await new Promise(resolve => setTimeout(resolve, UNREADABLE_RETRY_MS));
  return read();
}

function readRecord(files, path, parse = value => value) {
  return retryUnreadable(async () => {
    let text;
    try { text = await files.read(path); } catch (failed) { return { unreadable: true, failed: failed || new Error(path) }; }
    if (text === null) return { missing: true };
    try {
      const value = parse(JSON.parse(text));
      if (value != null) return { value };
    } catch {}
    return { unreadable: true };
  }, found => found.unreadable);
}

async function setAside(files, path, now = Date.now()) {
  const aside = `${path}.unreadable-${new Date(now).toISOString().replace(/:/g, "-")}`;
  await files.rename(path, aside);
  return aside;
}

async function flushFile(fs, file) {
  const handle = await fs.open(file, "r+");
  try { await handle.sync(); } finally { await handle.close(); }
}

module.exports = { UNREADABLE_RETRY_MS, retryUnreadable, readRecord, setAside, flushFile };

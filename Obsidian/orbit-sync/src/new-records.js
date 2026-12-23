"use strict";

const { inStore, placeOf } = require("../../orbit-collab-core/store-layout");

const WIKILINK = /\[\[([^\]\n]+)\]\]/g;
const fileName = path => path.slice(path.lastIndexOf("/") + 1);
const isEvent = path => path.endsWith(".json") && placeOf(path)?.key === "events";
const nameKey = name => name.trim().normalize("NFC").replace(/\.md$/i, "");

function textsIn(value) {
  if (typeof value === "string") return [value];
  return value && typeof value === "object" ? Object.values(value).flatMap(textsIn) : [];
}

const namesIn = text => [text, text.split("#")[0], ...[...text.matchAll(WIKILINK)].map(([, link]) => link.split(/[#|]/)[0])].map(nameKey);

function readRecord(text) {
  try {
    const event = JSON.parse(text), at = Date.parse(event.at);
    return Number.isFinite(at) ? { at, names: new Set(textsIn(event).flatMap(namesIn)) } : null;
  } catch { return null; }
}

async function newRecords(entries, readBlobs) {
  const fresh = entries.filter(({ path, was, now }) => !was && now && inStore(path)), events = fresh.filter(({ path }) => isEvent(path)), files = new Map();
  if (!events.length) return [];
  for (const { path, now } of fresh) files.set(fileName(path), [...(files.get(fileName(path)) || []), [path, now]]);
  const texts = await readBlobs(events.map(({ now }) => now.sha));
  return events.flatMap(({ path, now }) => {
    const record = readRecord(texts.get(now.sha)?.toString("utf8"));
    return record ? [{ ...record, files: files.get(fileName(path)) }] : [];
  });
}

module.exports = { isEvent, nameKey, newRecords, readRecord };

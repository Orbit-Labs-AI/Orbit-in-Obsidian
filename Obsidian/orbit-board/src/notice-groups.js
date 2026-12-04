"use strict";
const DAY_TITLES = Object.freeze({ today: "Today", yesterday: "Yesterday", week: "Earlier this week", month: "Earlier this month" });
const MONTH_KEY = /^(\d{4})-(\d{2})$/;
const monthTitles = new Map();

function noticeTime(item) {
  const at = item?.record ? item.record.at : item?.at;
  const ms = typeof at === "number" ? at : Date.parse(at || "");
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}
function dayKey(time, now = Date.now()) {
  const date = new Date(Number.isFinite(time) && time > 0 ? time : 0), today = new Date(now);
  const year = today.getFullYear(), month = today.getMonth(), day = today.getDate(), at = date.getTime();
  const start = offset => new Date(year, month, day - offset).getTime();
  if (at >= start(0)) return "today";
  if (at >= start(1)) return "yesterday";
  if (at >= start((today.getDay() + 6) % 7)) return "week";
  if (at >= new Date(year, month, 1).getTime()) return "month";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}
function dayTitle(key, { t = text => text, lang = "en" } = {}) {
  if (Object.hasOwn(DAY_TITLES, key)) return t(DAY_TITLES[key]);
  const match = MONTH_KEY.exec(String(key));
  if (!match) return String(key);
  const cache = `${lang}:${key}`;
  if (!monthTitles.has(cache)) {
    let text = key;
    try { text = new Intl.DateTimeFormat(lang, { year: "numeric", month: "long" }).format(new Date(Number(match[1]), Number(match[2]) - 1, 1)); } catch {}
    monthTitles.set(cache, text);
  }
  return monthTitles.get(cache);
}
const newestFirst = list => list.map((item, index) => [noticeTime(item), index, item]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, , item]) => item);
function byDay(items, now = Date.now()) {
  const days = new Map();
  for (const item of newestFirst(items)) {
    const key = dayKey(noticeTime(item), now);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(item);
  }
  return [...days].map(([key, list]) => ({ key, items: list }));
}
function placeNotices(items, { sent = () => false, kept = new Set(), archived = new Set() } = {}) {
  const place = { fresh: [], archive: [], sent: [] };
  for (const item of items) {
    if (sent(item)) place.sent.push(item);
    else if (!archived.has(item.id) && (item.read !== true || kept.has(item.id))) place.fresh.push(item);
    else place.archive.push(item);
  }
  return { fresh: newestFirst(place.fresh), archive: newestFirst(place.archive), sent: newestFirst(place.sent) };
}
function settleVisit(items, { kept, archived }) {
  for (const item of items) {
    if (item.read !== true && item.row && !archived.has(item.id)) kept.add(item.id);
    if (item.read === true) archived.delete(item.id);
  }
  const known = new Set(items.map(item => item.id));
  for (const id of [...kept]) if (!known.has(id)) kept.delete(id);
  for (const id of [...archived]) if (!known.has(id)) archived.delete(id);
}

module.exports = { DAY_TITLES, noticeTime, dayKey, dayTitle, byDay, placeNotices, settleVisit, newestFirst };

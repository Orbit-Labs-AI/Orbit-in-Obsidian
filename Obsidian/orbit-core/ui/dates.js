"use strict";

const DAY_MS = 86400000;
const ISO_RE = /^(\d{4})-(\d\d)-(\d\d)$/;
const dtfCache = new Map();
const rtfCache = new Map();

const pad2 = n => String(n).padStart(2, "0");
const dayKey = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const today = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };

function exactDate(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? date : null;
}

function parseDay(value) {
  const m = ISO_RE.exec(value || "");
  return m ? exactDate(+m[1], +m[2], +m[3]) : null;
}

const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monthStart = (d, offset = 0) => new Date(d.getFullYear(), d.getMonth() + offset, 1);
const daysInMonth = d => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
const addMonths = (d, n) => { const first = monthStart(d, n); return new Date(first.getFullYear(), first.getMonth(), Math.min(d.getDate(), daysInMonth(first))); };
const mondayIndex = d => (d.getDay() + 6) % 7;

function cachedDtf(key, tag, options) {
  let fmt = dtfCache.get(key);
  if (!fmt) dtfCache.set(key, (fmt = new Intl.DateTimeFormat(tag, options)));
  return fmt;
}

function cachedRtf(lang, options = { numeric: "auto" }) {
  const key = `${lang}:${options.numeric || ""}:${options.style || ""}`;
  let fmt = rtfCache.get(key);
  if (!fmt) rtfCache.set(key, (fmt = new Intl.RelativeTimeFormat(lang, options)));
  return fmt;
}

module.exports = { DAY_MS, pad2, dayKey, today, exactDate, parseDay, addDays, monthStart, daysInMonth, addMonths, mondayIndex, cachedDtf, cachedRtf };

"use strict";

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

function todayIso(now = Date.now()) {
  const d = now instanceof Date ? now : new Date(now);
  const year = String(d.getFullYear()).padStart(4, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDateOnly(value) {
  const m = DATE_ONLY.exec(String(value || "").trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return d;
}

function addDaysIso(baseDate, days) {
  const d = parseDateOnly(baseDate);
  if (!d || !Number.isFinite(days)) return "";
  d.setUTCDate(d.getUTCDate() + Math.trunc(days));
  return d.toISOString().slice(0, 10);
}

function isValidTimestamp(value) {
  return typeof value === "string" && ISO_TS.test(value) && Number.isFinite(Date.parse(value));
}

function localOffsetMinutes(date = new Date()) {
  return -date.getTimezoneOffset();
}

module.exports = {
  DATE_ONLY,
  ISO_TS,
  todayIso,
  parseDateOnly,
  addDaysIso,
  isValidTimestamp,
  localOffsetMinutes,
};

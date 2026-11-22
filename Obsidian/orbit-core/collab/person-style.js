"use strict";
function personHue(login) { let hue = 0; for (const c of (login || "").toLowerCase()) hue = (hue * 31 + c.charCodeAt(0)) % 360; return hue; }
const PERSON_HUES = Object.freeze([212, 28, 140, 280, 352, 180, 45, 320, 100, 248]);
let slots = { key: null, map: new Map() };
function rosterOf(members) {
  if (Array.isArray(members)) return members;
  try { return globalThis.app?.plugins?.plugins?.["orbit-identity"]?.api?.getMembers?.() || []; } catch { return []; }
}
function personColor(login, members) {
  const id = String(login || "").toLowerCase();
  if (!id) return personHue(id);
  const ids = [...new Set(rosterOf(members).map(member => String((typeof member === "string" ? member : member?.id) || "").toLowerCase()).filter(Boolean))].sort();
  const key = ids.join("\n");
  if (slots.key !== key) slots = { key, map: new Map(ids.map((value, index) => [value, index])) };
  const slot = slots.map.get(id);
  return slot === undefined ? personHue(id) : PERSON_HUES[slot % PERSON_HUES.length];
}
module.exports = { personHue, personColor, PERSON_HUES };

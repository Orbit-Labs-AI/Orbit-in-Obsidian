"use strict";
function personHue(login) { let hue = 0; for (const c of (login || "").toLowerCase()) hue = (hue * 31 + c.charCodeAt(0)) % 360; return hue; }
const PERSON_HUES = Object.freeze([212, 28, 140, 280, 352, 180, 45, 320, 100, 248]);
let slots = { key: null, source: null, map: new Map() };
let turnRoster = null;

function liveRoster() {
  if (turnRoster) return turnRoster;
  let members = [];
  try { members = globalThis.app?.plugins?.plugins?.["orbit-identity"]?.api?.getMembers?.() || []; } catch { members = []; }
  turnRoster = Array.isArray(members) ? members : [];
  queueMicrotask(() => { turnRoster = null; });
  return turnRoster;
}

function slotMap(members) {
  const roster = Array.isArray(members) ? members : liveRoster();
  if (roster === slots.source) return slots.map;
  const ids = [...new Set(roster.map(member => String((typeof member === "string" ? member : member?.id) || "").toLowerCase()).filter(Boolean))].sort();
  const key = ids.join("\n");
  slots = slots.key === key ? { ...slots, source: roster } : { key, source: roster, map: new Map(ids.map((value, index) => [value, index])) };
  return slots.map;
}

function personColor(login, members) {
  const id = String(login || "").toLowerCase();
  if (!id) return personHue(id);
  const slot = slotMap(members).get(id);
  return slot === undefined ? personHue(id) : PERSON_HUES[slot % PERSON_HUES.length];
}
module.exports = { personHue, personColor };

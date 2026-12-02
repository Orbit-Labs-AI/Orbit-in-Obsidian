"use strict";

const TRAILER = "Orbit-Editing";
const SESSION = /^[0-9a-f]{12}$/;
const LINE = /^Orbit-Editing: ([0-9a-f]{12}) ([^\s#]+)(?:#(\S*))?$/;
const SESSION_IDLE_MS = 2 * 60000;
const HOLD_MS = 60000;
const STALE_MS = 15 * 60000;
const GROUP_GAP_MS = 5 * 60000;
const PRESENCE_MS = 3 * 60000;

function newSessionId() {
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const bytes = new Uint8Array(6);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  }
  const bytes = require("node:crypto").randomBytes(6);
  return bytes.toString("hex");
}
const encode = text => String(text).replace(/[%#\s\u0000-\u001f\u007f]/g, char => encodeURIComponent(char));
function decode(text) { try { return decodeURIComponent(text); } catch { return null; } }

function formatTrailer({ session, path, section = "" }) {
  if (!SESSION.test(session || "") || typeof path !== "string" || !path || path.length > 1000) return "";
  const heading = typeof section === "string" ? Array.from(section.replace(/\s+/g, " ").trim()).slice(0, 120).join("") : "";
  return `${TRAILER}: ${session} ${encode(path)}${heading ? `#${encode(heading)}` : ""}`;
}
function trailerBlock(sessions) {
  const seen = new Set(), lines = [];
  for (const item of sessions || []) {
    const line = formatTrailer(item);
    if (!line) continue;
    const key = `${item.session}\0${item.path}`;
    if (seen.has(key)) continue;
    seen.add(key); lines.push(line);
  }
  return lines.join("\n");
}
function parseTrailers(message) {
  const out = [];
  for (const line of String(message || "").split(/\r?\n/)) {
    const match = LINE.exec(line.trim());
    if (!match) continue;
    const path = decode(match[2]), section = match[3] ? decode(match[3]) : "";
    if (path === null || section === null || !path) continue;
    out.push({ session: match[1], path, section });
  }
  return out;
}

module.exports = { TRAILER, SESSION_IDLE_MS, HOLD_MS, STALE_MS, GROUP_GAP_MS, PRESENCE_MS, newSessionId, formatTrailer, trailerBlock, parseTrailers };

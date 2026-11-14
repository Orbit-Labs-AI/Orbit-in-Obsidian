"use strict";

// Editing sessions: while a member keeps typing in one section of a note, Orbit Sync still commits and pushes every few
// seconds, and each commit names the session in a trailer. Receivers group a session's commits into one change and hold
// notifications about it until the session ends, so other members hear about the finished edit once instead of after
// every sync. A session ends when its device stops sending it: after SESSION_IDLE_MS without typing in that section, or
// when the member leaves the section or closes the note, the sender starts a new session for the next edit there.
//
//   docs(sync): 2026-10-23 01:20:05 +08:00 · 2 files
//
//   Orbit-Editing: 3f9a0c4e2b1d 项目/Orbit/主页设计.md#第三镜头%20转场
//
// One trailer per note that the session edited in that commit: a 12-hex session ID, the vault path and, after `#`, the
// heading the cursor was under (`%`, `#`, spaces and control characters percent-encoded). Old builds and other Git clients
// write no trailers; receivers then group by author and note with GROUP_GAP_MS (commit time) instead.
const TRAILER = "Orbit-Editing";
const SESSION = /^[0-9a-f]{12}$/;
const LINE = /^Orbit-Editing: ([0-9a-f]{12}) ([^\s#]+)(?:#(\S*))?$/;
// Sender: a pause this long without typing in the section ends the session.
const SESSION_IDLE_MS = 2 * 60000;
// Receivers: a session whose last commit arrived this long ago has ended; its held notifications go out as one. A
// minute without new commits is enough: Orbit Sync commits every few seconds while the member types, so a pause this
// long means the text is no longer half-typed. When the member resumes in the same session, the commits join the
// announced change and update its row in place, without a second banner (Notify's edit rows, changes.js).
const HOLD_MS = 60000;
// Receivers: a session whose last commit is older than this (commit time), e.g. pulled after a long time offline, has
// ended already.
const STALE_MS = 15 * 60000;
// Receivers without trailers: commits by one author to one note less than this apart (commit time) form one change.
const GROUP_GAP_MS = 5 * 60000;
// Receivers: a member counts as editing a note (presence) while their session's last commit is at most this old.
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
// Only `%`, `#`, white space and control characters are escaped, so paths and headings stay readable in `git log`.
const encode = text => String(text).replace(/[%#\s\u0000-\u001f\u007f]/g, char => encodeURIComponent(char));
function decode(text) { try { return decodeURIComponent(text); } catch { return null; } }

// One trailer line, or "" when the session or path is unusable.
function formatTrailer({ session, path, section = "" }) {
  if (!SESSION.test(session || "") || typeof path !== "string" || !path || path.length > 1000) return "";
  const heading = typeof section === "string" ? Array.from(section.replace(/\s+/g, " ").trim()).slice(0, 120).join("") : "";
  return `${TRAILER}: ${session} ${encode(path)}${heading ? `#${encode(heading)}` : ""}`;
}
// The trailer paragraph for a commit message ("" when no session edited the commit's notes): sessions is an array of
// { session, path, section }. Duplicates (same session and path) are written once.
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
// The sessions a commit message names: [{ session, path, section }]. Lines that do not parse are ignored.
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

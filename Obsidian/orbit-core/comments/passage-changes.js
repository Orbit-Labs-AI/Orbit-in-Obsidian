"use strict";

const { wordRanges } = require("../ui/diff");
const { t } = require("../runtime/i18n");

const REASONS = Object.freeze({ E1: "Its text was removed.", E2: "Its structure was broken.", E3: "Its note was deleted.", replaced: "It was replaced together with the text around it." });

function followStatus(follow) {
  if (!follow) return null;
  if (follow.state === "ended") {
    const version = String(follow.endedAt || "").slice(0, 8);
    return { tone: "orange", label: "Following ended", detail: t("Following ended at version {version}. {reason}", { version: version || "?", reason: t(REASONS[follow.rule === "E1" && follow.reason === "replaced" ? "replaced" : follow.rule] || "Its text was removed.") }) };
  }
  if (follow.state === "followed" && follow.changed) {
    const version = String(follow.since || "").slice(0, 8) || "?";
    return { tone: "yellow", label: "Changed since the comment", detail: follow.widened ? t("The selected text was rewritten, so the comment now covers its whole block. Followed since version {version}.", { version }) : t("Followed through the note's history since version {version}.", { version }) };
  }
  return null;
}

function marked(parent, text, ranges, tag) {
  const doc = parent.ownerDocument;
  let at = 0;
  for (const [from, to] of ranges) {
    if (from > at) parent.appendChild(doc.createTextNode(text.slice(at, from)));
    const mark = doc.createElement(tag); mark.textContent = text.slice(from, to); parent.appendChild(mark);
    at = to;
  }
  if (at < text.length) parent.appendChild(doc.createTextNode(text.slice(at)));
}

function renderPassageChanges(parent, { before = "", after = "", ended = false } = {}) {
  const doc = parent.ownerDocument, box = doc.createElement("div");
  box.className = "orbit-comments-passage-changes";
  const { removed, added } = wordRanges(before, after);
  for (const [label, text, ranges, tag] of [["At the comment", before, removed, "del"], [ended ? "Last followed" : "Now", after, added, "ins"]]) {
    const row = doc.createElement("div"); row.className = "orbit-comments-passage-version";
    const name = doc.createElement("span"); name.className = "orbit-comments-passage-label"; name.textContent = t(label); row.appendChild(name);
    const body = doc.createElement("span"); body.className = "orbit-comments-passage-text"; marked(body, String(text || ""), ranges, tag); row.appendChild(body);
    box.appendChild(row);
  }
  parent.appendChild(box);
  return box;
}

module.exports = { followStatus, renderPassageChanges };

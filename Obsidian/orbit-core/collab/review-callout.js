"use strict";

const OPENING_LINES = 20;
const HOOKED_CALLOUT = /^ {0,3}>[ \t]?\[!([a-z][a-z0-9-]*)\|orbit-review-([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\]([+-]?)/i;
const PLAIN_CALLOUT = /^> \[!(danger|warning|info|success)\]([+-]?)[ \t]*Agent 撰写/;
const TYPE_STATES = Object.freeze({ danger: "pending", warning: "changes-requested", info: "revised", success: "approved" });

function calloutOf(line, opening) {
  const hooked = HOOKED_CALLOUT.exec(line), plain = !hooked && opening ? PLAIN_CALLOUT.exec(line) : null;
  if (!hooked && !plain) return null;
  const type = (hooked || plain)[1].toLowerCase();
  return { type, state: TYPE_STATES[type] || "pending", decisionId: hooked ? hooked[2].toLowerCase() : "", fold: hooked ? hooked[3] : plain[2], line };
}

function* bodyCallouts(raw, start = 0) {
  const text = raw.slice(start);
  if (!/Agent 撰写|\|orbit-review-/i.test(text)) return;
  const lines = text.split("\n"), { blocked } = require("./placement").layout(lines.map(l => l.replace(/\r$/, "")), { bodyOnly: true });
  let at = start, leading = true;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, "");
    const found = (leading || !blocked[i]) && calloutOf(line, leading || i < OPENING_LINES);
    if (found) yield { ...found, at };
    else if (line.trim()) leading = false;
    at += lines[i].length + 1;
  }
}

module.exports = { calloutOf, bodyCallouts };

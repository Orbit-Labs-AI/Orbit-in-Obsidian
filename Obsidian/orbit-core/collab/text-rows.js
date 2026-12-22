"use strict";

const { weightedLength, unitList } = require("./comment-anchor");

const MARKS = /^(?:\s|>|[-*+](?=\s)|\d{1,9}[.)](?=\s)|\[[ xX]\](?=\s))*/, HASHES = /^#{1,6}\s+/, BULLET = /[^\s>]/, LABEL = /[:：?？][\s*_~"'”’)）\]】>]*$/, FIELD = /^[^:：|]{1,24}(?=[:：])/, NUMBER = /^(?:\d+(?:\.\d+)*[.、)）]?\s+|[一二三四五六七八九十]+[、.)）]\s*)(?=\S)/;
const LINE_EVIDENCE = 12, BOND = Object.freeze({ label: 10, title: 8, joined: 6, under: 4, apart: 2 });

const letters = text => weightedLength(text.replace(/[^\p{L}\p{N}]+/gu, ""));
const weightOf = row => (row.weight < 0 ? (row.weight = letters(row.key) + (row.heading ? LINE_EVIDENCE : 0)) : row.weight);
const cellsOf = body => body.split("|").map(cell => cell.trim().replace(/-{2,}/g, "-")).join("|");

function bondOf(row, last) {
  if (!last) return BOND.apart;
  if (last.heading) return row.heading && last.depth >= row.depth ? BOND.apart : BOND.under;
  if (row.heading || (LABEL.test(row.key) && !row.bullet)) return BOND.apart;
  if (LABEL.test(last.key) || (row.bullet && last.bullet && last.indent < row.indent)) return row.near ? BOND.label : BOND.title;
  if ((row.bullet && last.bullet) || (row.table && last.table)) return BOND.apart;
  return row.near ? BOND.joined : BOND.apart;
}

function rowsOf(text) {
  const rows = [];
  let title = "", scope = "", list = [], owner = "";
  for (let at = 0, line = 0; at <= text.length; line++) {
    const next = text.indexOf("\n", at), end = next === -1 ? text.length : next, raw = text.slice(at, end), last = rows[rows.length - 1];
    const marks = MARKS.exec(raw)[0], hashes = HASHES.exec(raw.slice(marks.length))?.[0] || "", lead = marks.length + hashes.length, body = raw.slice(lead).trimEnd();
    if (body) {
      const heading = hashes !== "", bullet = BULLET.test(marks), table = body.startsWith("|"), plain = heading ? body.replace(NUMBER, "") : table ? cellsOf(body) : body, key = heading ? "# " + plain : plain;
      const row = { start: at, from: at + lead, to: at + lead + body.length, line, key, body: plain === body ? "" : body, heading, bullet, table, depth: hashes.trim().length, indent: raw.search(/\S/), near: last?.line === line - 1, owner: "", slot: "", named: false, weight: -1, units: null, bond: 0 };
      row.opens = heading || bullet || line === 0 || !row.near || last.heading;
      row.bond = bondOf(row, last);
      const above = row.bond >= BOND.title || (row.bond === BOND.joined && last.opens && !last.bullet) ? last.key : row.bond === BOND.joined || (table && last?.table) ? last.owner : LABEL.test(key) ? title : scope;
      if (heading) { title = scope = key; list = []; }
      else if (bullet) {
        if (!last?.bullet && !(row.near && list.length && row.indent)) { list = []; owner = above; }
        while (list.length && list[list.length - 1].indent >= row.indent) list.pop();
        row.owner = list.length ? list[list.length - 1].key : owner;
        list.push(row);
      } else { row.owner = last?.bullet && row.near && row.indent ? last.key : above; if (!row.indent) list = []; }
      if (LABEL.test(key) && !row.indent) scope = key;
      const field = heading ? "" : table ? key.split("|")[1] : FIELD.exec(body)?.[0].trim() || "";
      rows.push(row);
      row.named = field !== "";
      if (field || isValue(rows, rows.length - 1)) row.slot = row.owner + "\0" + field;
    }
    at = end + 1;
  }
  return rows;
}

function isValue(rows, i) {
  const row = rows[i], last = rows[i - 1];
  if (!last || last.heading || row.bond < BOND.joined || (row.bullet && !row.near)) return false;
  return row.bond > BOND.joined || (last.opens && weightOf(last) <= 2 * LINE_EVIDENCE);
}

function placesOf(rows) {
  const places = new Map();
  rows.forEach((row, i) => { const known = places.get(row.key); if (known) known.push(i); else places.set(row.key, [i]); });
  return places;
}

const unitsOf = row => (row.units ??= unitList(row.key).reduce((units, unit) => { units.total++; units.counts.set(unit, (units.counts.get(unit) || 0) + 1); return units; }, { total: 0, counts: new Map() }));
function likeOf(x, y, rarity = null) {
  const mine = unitsOf(x), other = unitsOf(y), share = rarity || (() => 1);
  let shared = 0, total = 0;
  for (const [unit, count] of mine.counts) { total += count * share(unit); shared += Math.min(count, other.counts.get(unit) || 0) * share(unit); }
  for (const [unit, count] of other.counts) total += count * share(unit);
  return total ? 2 * shared / total : 0;
}

module.exports = { LINE_EVIDENCE, BOND, letters, weightOf, rowsOf, isValue, placesOf, unitsOf, likeOf };

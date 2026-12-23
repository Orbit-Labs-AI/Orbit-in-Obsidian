"use strict";

const { lines, join, blank } = require("./text-units");
const { kindOf } = require("./text-outline");

const FREE = new Set(["", "#"]);

function withSpacing({ text, conflicts, origins }, versions, code) {
  const rows = lines(text), last = rows.length - 1, starts = [], added = new Set(), gone = new Set();
  let size = 0;
  for (const row of rows) { starts.push(size); size += row.length; }
  const isBlank = n => n > last || blank(rows[n]), placeOf = n => (n > last ? versions.map(list => list.length) : origins[n]);
  const inVersion = (n, holds) => n <= last && origins[n].some((i, s) => i >= 0 && holds(i, s)), isCode = n => inVersion(n, (i, s) => code[s][i]);
  const inConflict = n => n > last || conflicts.some(({ from, to }) => from <= starts[n] && starts[n] < to);
  const beside = (n, step) => origins[n].flatMap((i, s) => (i >= 0 ? versions[s][i + step] ?? [] : []));
  const stoodApart = n => {
    const [kind, next] = [rows[n], rows[n + 1]].map(kindOf), between = [...beside(n, 1), ...beside(n + 1, -1)];
    return between.length > 0 && between.every(blank) && (kind !== next || FREE.has(kind) || [...beside(n, 2), ...beside(n + 1, -2)].some(line => kindOf(line) === kind));
  };
  for (let n = 0; n <= last; n++) {
    if (inVersion(n, (i, s) => placeOf(n + 1)[s] === i + 1) || isCode(n) || isCode(n + 1)) continue;
    if (isBlank(n) && isBlank(n + 1)) { const spare = [n + 1, n].find(row => !inConflict(row)); if (spare !== undefined) gone.add(spare); }
    else if (!isBlank(n) && !isBlank(n + 1) && stoodApart(n)) added.add(n);
  }
  if (!added.size && !gone.size) return { text, conflicts, origins };
  const out = [], kept = [], from = new Map(), to = new Map([[0, 0]]);
  size = 0;
  const put = (line, origin) => { out.push(line); kept.push(origin); size += line.length; };
  rows.forEach((line, n) => {
    from.set(starts[n], size);
    if (!gone.has(n)) put(line, origins[n]);
    to.set(starts[n] + line.length, size);
    if (added.has(n)) put("\n", []);
  });
  return { text: join(out), origins: kept, conflicts: conflicts.map(entry => ({ ...entry, from: (entry.from < entry.to ? from : to).get(entry.from), to: to.get(entry.to) })) };
}

module.exports = { withSpacing };

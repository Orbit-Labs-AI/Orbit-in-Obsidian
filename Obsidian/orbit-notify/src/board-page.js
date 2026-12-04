"use strict";
const BOARD_LIMIT_DEFAULT = 20, BOARD_LIMIT_MAX = 100, BOARD_BYTES_MAX = 32768;
const BOARD_ORDERS = Object.freeze(["newest", "oldest"]), BOARD_SCOPES = Object.freeze(["mine", "member", "sent", "all"]);
const CURSOR = /^(n|o):(\d{1,16}):([A-Za-z0-9._:-]{1,160})$/;

const encodeCursor = (order, item) => `${order === "oldest" ? "o" : "n"}:${Math.max(0, Math.trunc(item.time))}:${item.id}`;
function decodeCursor(text) {
  if (text == null || text === "") return null;
  const m = typeof text === "string" ? CURSOR.exec(text) : null;
  return m ? { order: m[1] === "o" ? "oldest" : "newest", time: Number(m[2]), id: m[3] } : undefined;
}
const compare = (order, a, b) => (order === "oldest" ? a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : b.time - a.time || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
const sortItems = (items, order) => [...items].sort((a, b) => compare(order, a, b));

function pageOf(items, { order = "newest", limit = BOARD_LIMIT_DEFAULT, cursor = null, maxBytes = BOARD_BYTES_MAX, sizeOf = i => JSON.stringify(i.out ?? i).length } = {}) {
  const sorted = sortItems(items, order), start = cursor ? sorted.findIndex(i => compare(order, i, cursor) > 0) : 0;
  const rest = start < 0 ? [] : sorted.slice(start), page = [];
  let bytes = 0;
  for (const item of rest) {
    if (page.length >= limit) break;
    const size = sizeOf(item);
    if (page.length && bytes + size > maxBytes) break;
    page.push(item);
    bytes += size;
  }
  const remaining = rest.length - page.length;
  return { items: page, next: remaining > 0 && page.length ? encodeCursor(order, page.at(-1)) : null, remaining, bytes, trimmed: remaining > 0 && page.length < limit };
}

function boardQuery(input, refuse) {
  const scope = input.scope ?? "all", order = input.order ?? "newest", limit = input.limit ?? BOARD_LIMIT_DEFAULT;
  if (!BOARD_SCOPES.includes(scope)) throw refuse(`scope must be one of ${BOARD_SCOPES.join(", ")}.`);
  if (!BOARD_ORDERS.includes(order)) throw refuse("order must be newest or oldest.");
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > BOARD_LIMIT_MAX) throw refuse(`limit must be 1–${BOARD_LIMIT_MAX}.`);
  const cursor = decodeCursor(input.cursor);
  if (cursor === undefined) throw refuse("cursor must be the next value of an earlier notify.board answer.");
  if (cursor && cursor.order !== order) throw refuse("The cursor belongs to the other order.");
  if (input.unread !== undefined && typeof input.unread !== "boolean") throw refuse("unread must be true or false.");
  const kinds = input.kind === undefined ? null : Array.isArray(input.kind) ? input.kind : [input.kind];
  if (kinds && (!kinds.length || kinds.length > 20 || kinds.some(k => typeof k !== "string" || !/^[a-z][a-z-]{0,31}$/.test(k)))) throw refuse("kind must be a kind or a list of kinds.");
  for (const name of ["path", "thread"]) if (input[name] !== undefined && (typeof input[name] !== "string" || !input[name] || input[name].length > 1024)) throw refuse(`${name} must be a nonempty string.`);
  return { scope, order, limit, cursor, unread: input.unread === true, kinds: kinds ? new Set(kinds) : null, path: input.path || "", thread: input.thread || "" };
}

const filterItems = (items, q) => items.filter(i => (q.scope === "all" || i.scopes.has(q.scope)) && (!q.unread || !i.out.read) && (!q.kinds || q.kinds.has(i.out.kind)) && (!q.path || i.paths.includes(q.path)) && (!q.thread || i.thread === q.thread));

module.exports = { BOARD_BYTES_MAX, decodeCursor, pageOf, boardQuery, filterItems };

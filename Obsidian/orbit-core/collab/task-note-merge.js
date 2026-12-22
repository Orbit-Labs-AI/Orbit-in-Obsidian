"use strict";

const {
  STATUSES, ARRAY_FIELDS, LABEL, META, stableJson, parsePersonalTasks, maskCodeFences, contentRange, commentMarks,
  metaLine, metadataLine, emptyRegion, insertBlocks, sameTaskBlock, retitled,
} = require("./task-note-format");

const REGION = "<!-- orbit-tasks:", MANAGED = /<!-- orbit-(?:tasks?|content|comments|status-section|meta)\b/, DATA_START = "<!-- orbit-task:{", CONTENT_BEGIN = "<!-- orbit-content:begin -->";
const BLOCK_MAX_BYTES = 65536, LIST_MAX = 100, LINKS_MAX = 20;
const FIRST_FIELDS = new Set(["createdAt", "createdBy", "owner"]);
const LINE_FIELDS = ["parentId", "assignees", "priority", "due", "links", "sourceId", "sourceBlock", "sourceHeading", "note"];
const PARENT_PART = new RegExp(`^${LABEL.parent}：(?:\\[(?:\\\\.|[^\\]\\\\])*\\]\\((?:<[^>\\n]*>|[^)\\s]*)\\)|.*?)(?= · | ${META})`);
const CLASH = Symbol("clash");

const same = (a, b) => a === b || (typeof a === "object" && typeof b === "object" && stableJson(a) === stableJson(b));
const pick = (base, ours, theirs) => (same(ours, theirs) || same(theirs, base) ? ours : same(ours, base) ? theirs : CLASH);
const lines = text => text.match(/[^\n]*\n|[^\n]+$/g) || [];
const time = text => Date.parse(text || "") || 0;
const ticked = task => /x/i.test(task.checkbox);
const parentOf = data => data.parentId || "";
const lineFields = data => stableJson(LINE_FIELDS.map(field => data[field] || ""));

function readNote(text) {
  if (!text.includes(REGION)) return null;
  try { return parsePersonalTasks(text); } catch { return null; }
}
const readableTaskNote = text => Boolean(readNote(text));

function partsOf(task) {
  const block = task.text, masked = maskCodeFences(block), close = task.closeStart - task.start, start = task.primaryStart - task.start;
  const content = contentRange(block, masked), comments = commentMarks(block, task.data.id, masked);
  if (!content) return null;
  const end = block.indexOf("\n", task.primaryEnd - task.start) + 1;
  const regions = Math.min(masked.lastIndexOf(CONTENT_BEGIN, content.start), comments?.start ?? close);
  const metas = [...masked.slice(end, Math.max(end, regions)).matchAll(/^[^\n]*<!-- orbit-meta -->$/gm)];
  if (metas.length > 1) return null;
  const meta = metas.length ? [end + metas[0].index, end + metas[0].index + metas[0][0].length + 1] : [regions, regions];
  const spans = [[start, end], meta, [content.start, content.end], comments ? [comments.start, comments.end] : [close, close]];
  const words = [];
  let at = task.metadataEnd - task.start;
  for (const [from, to] of [...spans, [close, close]]) {
    if (from < at) return null;
    words.push(block.slice(at, from));
    at = to;
  }
  const [line, metaText, contentText, commentText] = spans.map(([from, to]) => block.slice(from, to));
  return {
    words, line, meta: metaText, content: contentText, comments: commentText, typed: Boolean(comments?.typed),
    shown: task.shown, end: block.slice(close),
  };
}

function stateOf(base, ours, theirs) {
  const differs = (a, b) => !b || a.data.status !== b.data.status || ticked(a) !== ticked(b), moved = task => differs(task, base);
  const meant = ({ data, checkbox }) => {
    const done = /x/i.test(checkbox);
    return (base && data.status !== base.data.status) || done === (data.status === "done") ? data.status : done ? "done" : "todo";
  };
  if (moved(ours) && moved(theirs) && differs(ours, theirs)) {
    const status = meant(ours), other = meant(theirs);
    return { status, checkbox: status === "done" ? "x" : " ", section: status, other: other === status ? null : other };
  }
  const { data, checkbox, section } = moved(ours) ? ours : moved(theirs) ? theirs : ours;
  const kept = key => (moved(ours) || moved(theirs) || ours[key] !== base[key] ? null : theirs[key]);
  return { status: data.status, checkbox: kept("checkbox") ?? checkbox, section: kept("section") ?? section, other: null };
}

function unionOf(base, ours, theirs) {
  const was = new Set(base), left = new Set(theirs), out = ours.filter(value => !was.has(value) || left.has(value)), known = new Set([...was, ...ours]);
  return [...out, ...theirs.filter(value => !known.has(value))];
}

function dataOf(base, ours, theirs, state, pinned) {
  const x = base?.data || {}, y = ours.data, z = theirs.data, data = {}, disputed = new Map();
  const later = time(z.updatedAt) > time(y.updatedAt) ? z : y, first = time(z.createdAt) < time(y.createdAt) ? z : y;
  const stamp = ({ updatedAt, updatedBy }) => ({ updatedAt, updatedBy }), stamps = pick(stamp(x), stamp(y), stamp(z));
  const own = { status: state.status, ...(stamps === CLASH ? stamp(later) : stamps) };
  const dispute = (key, other = z[key]) => { disputed.set(key, { base: x[key], theirs: other }); return y[key]; };
  const clash = key => {
    const a = x[key], b = y[key], c = z[key];
    if (b === undefined || c === undefined) return b ?? c;
    if (key === "rank") return later.rank;
    if (!base && FIRST_FIELDS.has(key)) return first[key];
    if (!ARRAY_FIELDS.includes(key) || !Array.isArray(b) || !Array.isArray(c)) return dispute(key);
    const all = unionOf(a || [], b, c);
    return all.length > (key === "links" ? LINKS_MAX : LIST_MAX) ? dispute(key) : all;
  };
  for (const key of new Set([...Object.keys(y), ...Object.keys(z)])) {
    const value = Object.hasOwn(own, key) ? own[key] : pinned.has(key) ? dispute(key) ?? "" : pick(x[key], y[key], z[key]);
    const chosen = value === CLASH ? clash(key) : value;
    if (chosen !== undefined) data[key] = chosen;
  }
  if (state.other) dispute("status", state.other);
  return { data, disputed };
}

function dataLine(data, disputed) {
  const member = (key, value) => (value === undefined ? "" : stableJson({ [key]: value }).slice(1, -1));
  const conflicts = [];
  let text = DATA_START;
  for (const key of Object.keys(data).sort()) {
    if (text !== DATA_START) text += ",";
    const ours = member(key, data[key]), other = disputed.get(key);
    if (other) {
      conflicts.push({
        kind: "frontmatter", pointer: [{ id: data.id, title: data.title }, key], from: text.length, to: text.length + ours.length,
        base: member(key, other.base), ours, theirs: member(key, other.theirs),
      });
    }
    text += ours;
  }
  text += "} -->";
  if (text !== metadataLine(data)) throw new Error("The merged task data cannot be written.");
  return { text: `${text}\n`, conflicts };
}

function readableLine(data, sides, path) {
  const alike = sides.filter(side => lineFields(side.task.data) === lineFields(data));
  if (alike.length === 2) {
    const [x, y, z] = [alike[0].base, ...alike].map(side => side?.parts.meta), text = pick(x, y, z);
    return text === CLASH ? y : text;
  }
  if (alike.length) return alike[0].parts.meta;
  const source = parentOf(data) && sides.find(side => parentOf(side.task.data) === parentOf(data));
  const parent = source ? PARENT_PART.exec(source.parts.meta)?.[0] || "" : "", rest = metaLine({ ...data, parentId: "" }, { path });
  return rest ? `${parent && `${parent} · `}${rest}\n` : parent && `${parent} ${META}\n`;
}

function blockOf(text) {
  const head = /^<!-- orbit-task:(\{[^\r\n]*\}) -->\n/.exec(text);
  try {
    const [task] = head ? parsePersonalTasks(insertBlocks(emptyRegion(), [{ data: JSON.parse(head[1]), text }])).tasks : [];
    return task?.text === text ? task : null;
  } catch { return null; }
}

function writeBlock({ data, disputed = new Map(), state, shown, sides, path, parts }) {
  const out = { text: "", conflicts: [] };
  const add = ({ text, conflicts = [] }) => {
    for (const entry of conflicts) out.conflicts.push({ ...entry, from: entry.from + out.text.length, to: entry.to + out.text.length });
    out.text += text;
  };
  const primary = `- [${state.checkbox}] ${shown} ^orbit-${data.id}`, line = sides.map(side => side.parts.line).find(text => text.trimEnd() === primary) ?? `${primary}\n`;
  const meta = readableLine(data, sides, path), [head, afterLine, beforeContent, afterContent, tail] = parts.words;
  const apart = meta && !sides.some(side => side.parts.meta) && !/(?:^|\n)[ \t]*\n$/.test(afterLine.text) ? "\n" : "";
  for (const part of [dataLine(data, disputed), head, { text: line }, afterLine, { text: apart + meta }, beforeContent, parts.content, afterContent, { text: parts.comments }, tail, { text: parts.end }]) add(part);
  if (!blockOf(out.text) || Buffer.byteLength(out.text, "utf8") > BLOCK_MAX_BYTES) throw new Error("The merged task block cannot be read.");
  return { data, text: out.text, section: state.section, conflicts: out.conflicts };
}

const wholeBlock = (base, ours, theirs) => ({
  data: ours.data, text: ours.text, section: ours.section,
  conflicts: [{ kind: "frontmatter", from: 0, to: ours.text.length, base: base?.text || "", ours: ours.text, theirs: theirs.text }],
});

function mergeBlocks(base, ours, theirs, { path, mergeText, pinned = new Set() }) {
  const [x, y, z] = [base, ours, theirs].map(task => task && partsOf(task)), whole = () => wholeBlock(base, ours, theirs);
  if (!y || !z || (base && !x)) return whole();
  const state = stateOf(base, ours, theirs), { data, disputed } = dataOf(base, ours, theirs, state, pinned);
  const typed = [[y, ours], [z, theirs]].filter(([parts, task]) => parts.shown !== task.data.title), shown = pick(x?.shown, y.shown, z.shown);
  const comments = pick(x?.comments || "", y.comments, z.comments);
  if ((shown === CLASH && typed.length > 1) || (comments === CLASH && y.typed && z.typed)) return whole();
  const words = (before, mine, other) => {
    const text = pick(before || "", mine, other);
    if (text !== CLASH) return { text };
    const merged = mergeText(before || "", mine, other);
    return { text: merged.text, conflicts: merged.conflicts.map(entry => ({ kind: "text", ...entry })) };
  };
  const sides = [{ task: ours, parts: y, base: x && { parts: x } }, { task: theirs, parts: z }];
  return writeBlock({
    data, disputed, state, sides, path, shown: shown !== CLASH ? shown : typed.length ? retitled(typed[0][0].shown, typed[0][1].data.title, data.title) : data.title,
    parts: {
      words: y.words.map((text, index) => words(x?.words[index], text, z.words[index])), content: words(x?.content, y.content, z.content),
      comments: comments === CLASH ? (z.typed ? z : y).comments : comments, end: y.end,
    },
  });
}

function mergeTask(base, ours, theirs, options) {
  if (!ours || !theirs) {
    const only = ours || theirs;
    return base && sameTaskBlock(only, base) ? null : { ...only, conflicts: [] };
  }
  const pinned = options.pinned?.size;
  if (!pinned && (ours.text === theirs.text || (base && theirs.text === base.text))) {
    return { ...ours, section: base && ours.section === base.section ? theirs.section : ours.section, conflicts: [] };
  }
  if (!pinned && base && ours.text === base.text) return { ...theirs, section: theirs.section === base.section ? ours.section : theirs.section, conflicts: [] };
  try { return mergeBlocks(base, ours, theirs, options); } catch { return wholeBlock(base, ours, theirs); }
}

function loopIn(results) {
  const settled = new Set();
  for (const start of results.keys()) {
    const path = [];
    for (let id = start; results.has(id) && !settled.has(id); id = parentOf(results.get(id).data)) {
      if (path.includes(id)) return path.slice(path.indexOf(id));
      path.push(id);
    }
    for (const id of path) settled.add(id);
  }
  return null;
}

const byId = note => new Map((note?.tasks || []).map(task => [task.data.id, task]));

function writableTaskNote(before, after) {
  const next = readNote(after);
  if (!next) return false;
  const unfinished = next.tasks.filter(task => task.unfinishedFence);
  if (!unfinished.length) return true;
  const previous = byId(readNote(before));
  return unfinished.every(task => {
    const old = previous.get(task.data.id);
    return old?.unfinishedFence && old.description === task.description;
  });
}

function mergeTasks(base, ours, theirs, options) {
  const [x, y, z] = [base, ours, theirs].map(byId), results = new Map();
  const settle = (id, pinned) => {
    const result = mergeTask(x.get(id), y.get(id), z.get(id), { ...options, pinned });
    if (result) results.set(id, result);
  };
  for (const id of new Set([...y.keys(), ...z.keys()])) settle(id);
  for (let loop; (loop = loopIn(results));) {
    const id = loop.find(key => y.has(key) && parentOf(y.get(key).data) !== parentOf(results.get(key).data));
    if (!id) break;
    settle(id, new Set(["parentId"]));
  }
  return results;
}

function frameOf(raw, note) {
  const places = new Map();
  let text = "", from = 0;
  for (const task of note.tasks) {
    const end = raw[task.end] === "\n" ? task.end + 1 : task.end;
    text += raw.slice(from, task.start);
    places.set(task.data.id, { at: text.length, gap: raw.slice(task.end, end) });
    from = end;
  }
  return { text: text + raw.slice(from), places };
}

function spansIn(from, to, matches) {
  if (from === to) return at => ({ low: at, high: at });
  const before = lines(from), after = lines(to), pairs = new Map(matches(before, after));
  const startsOf = list => { let at = 0; return [0, ...list.map(line => (at += line.length))]; }, was = startsOf(before), now = startsOf(after);
  return at => {
    let above = was.indexOf(at), below = above;
    while (above > 0 && !pairs.has(above - 1)) above--;
    while (below < before.length && !pairs.has(below)) below++;
    return { low: above > 0 ? now[pairs.get(above - 1) + 1] : 0, high: below < before.length ? now[pairs.get(below)] : to.length };
  };
}

function placeTasks(shell, frame, results, sides) {
  const placed = [];
  for (const [index, status] of STATUSES.entries()) {
    const start = shell.headings[index].end, end = shell.headings[index + 1]?.start ?? shell.end.start, list = [];
    const here = id => list.findIndex(entry => entry.id === id), belongs = ({ data, section }) => section === status && results.get(data.id)?.section === status;
    const [mine, other] = sides.map(({ note, spanOf }) => new Map(note.tasks.filter(belongs).map(({ data }) => [data.id, spanOf(data.id)])));
    for (const [id, { low, high }] of mine) list.push({ id, at: Math.min(high, Math.max(low, other.get(id)?.low ?? 0)) });
    let previous = -1;
    for (const [id, { low }] of other) {
      const known = here(id);
      if (known < 0) list.splice(previous + 1, 0, { id, at: low });
      previous = known < 0 ? previous + 1 : known;
    }
    for (const [id, { section }] of results) if (section === status && here(id) < 0) list.unshift({ id, at: frame.text[start] === "\n" ? start + 1 : start });
    for (let last = list.length - 1, most = end; last >= 0; last--) most = list[last].at = Math.max(start, Math.min(most, list[last].at));
    for (const entry of list) {
      const inside = frame.conflicts.find(conflict => conflict.from < entry.at && entry.at < conflict.to);
      if (inside && inside.to > end) return null;
      placed.push(inside ? { ...entry, at: inside.to } : entry);
    }
  }
  return placed;
}

function joinNotes(baseRaw, oursRaw, theirsRaw, [ours, theirs], { path = "", mergeNote, mergeText, matches }) {
  const base = baseRaw === null ? null : readNote(baseRaw), mine = frameOf(oursRaw, ours), other = frameOf(theirsRaw, theirs);
  const frame = mergeNote(base ? frameOf(baseRaw, base).text : null, mine.text, other.text), shell = readNote(frame.text);
  if (!shell || shell.tasks.length) return null;
  const results = mergeTasks(base, ours, theirs, { path, mergeText });
  const placed = placeTasks(shell, frame, results, [[ours, mine], [theirs, other]].map(([note, { text, places }]) => {
    const spanAt = spansIn(text, frame.text, matches);
    return { note, spanOf: id => spanAt(places.get(id).at) };
  }));
  if (!placed) return null;
  const out = { text: "", conflicts: [] }, moved = [];
  const add = (conflicts, shift) => { for (const entry of conflicts) out.conflicts.push({ ...entry, from: entry.from + shift, to: entry.to + shift }); };
  let from = 0;
  for (const { id, at } of placed) {
    const { text, conflicts } = results.get(id), { gap } = mine.places.get(id) || other.places.get(id);
    out.text += frame.text.slice(from, at);
    add(conflicts, out.text.length);
    out.text += text + gap;
    moved.push([at, text.length + gap.length]);
    from = at;
  }
  out.text += frame.text.slice(from);
  for (const entry of frame.conflicts) add([entry], moved.reduce((sum, [at, size]) => (at <= entry.from ? sum + size : sum), 0));
  const check = readNote(out.text), sound = task => results.get(task.data.id)?.text === task.text && results.get(task.data.id).section === task.section;
  return check?.tasks.length === results.size && check.tasks.every(sound) ? out : null;
}

function mergeTaskNotes(base, ours, theirs, options) {
  const notes = [ours, theirs].map(readNote);
  if (!notes.every(Boolean)) return null;
  const joined = joinNotes(base, ours, theirs, notes, options) ?? options.mergeNote(base, ours, theirs);
  const { text, conflicts } = writableTaskNote(ours, joined.text) ? joined : { text: ours, conflicts: [{ kind: "frontmatter", from: 0, to: ours.length, base: base ?? "", ours, theirs }] };
  return { text, conflicts: conflicts.map(entry => ([entry.base, entry.ours, entry.theirs].some(part => MANAGED.test(part)) ? { ...entry, kind: "frontmatter" } : entry)) };
}

function taskFieldOf({ kind, pointer, ours, quote, theirs }) {
  const [task, key] = kind === "frontmatter" && pointer ? pointer : [];
  if (typeof task?.id !== "string" || typeof key !== "string") return null;
  const valueIn = member => (member ? JSON.parse(`{${member}}`)[key] : undefined);
  try { return { id: task.id, title: String(task.title ?? ""), key, ours: valueIn(ours || quote), theirs: valueIn(theirs) }; } catch { return null; }
}

const taskIn = (raw, id) => readNote(raw)?.tasks.find(item => item.data.id === id);

function withTask(raw, task, block, section) {
  if (section === task.section) return raw.slice(0, task.start) + block.text + raw.slice(task.end);
  return insertBlocks(raw.slice(0, task.start) + raw.slice(raw[task.end] === "\n" ? task.end + 1 : task.end), [block]);
}

function chooseField(raw, { id, key, ours: from, theirs: to }, { path = "", stamp = {} } = {}) {
  const task = taskIn(raw, id), parts = task && partsOf(task);
  if (!parts || ![from, to].some(value => same(task.data[key], value))) return null;
  const data = { ...task.data, [key]: to, ...stamp }, moved = key === "status";
  const state = moved ? { checkbox: to === "done" ? "x" : " ", section: to } : { checkbox: task.checkbox, section: task.section };
  const written = { ...parts, words: parts.words.map(text => ({ text })), content: { text: parts.content } };
  const { text } = writeBlock({ data, state, shown: key === "title" ? retitled(parts.shown, task.data.title, to) : parts.shown, sides: [{ task, parts }], path, parts: written });
  return withTask(raw, task, { data, text }, moved ? to : task.section);
}

const unstamped = task => ({ ...task, data: { ...task.data, updatedAt: "", updatedBy: "" } });

function chooseBlock(raw, ours, theirs, { stamp = {} } = {}) {
  const task = taskIn(raw, ours.data.id), data = { ...theirs.data, ...stamp };
  if (!task || ![ours, theirs].some(version => sameTaskBlock(unstamped(task), unstamped(version)))) return null;
  return withTask(raw, task, { data, text: `${metadataLine(data)}\n${theirs.text.slice(theirs.metadataEnd - theirs.start)}` }, data.status);
}

function recordedTask(record) {
  const field = taskFieldOf(record);
  if (field) return { id: field.id, key: field.key, choose: (raw, options) => chooseField(raw, field, options) };
  const [ours, theirs] = record.kind === "frontmatter" ? [record.ours || record.quote, record.theirs].map(text => blockOf(text || "")) : [];
  return ours && ours.data.id === theirs?.data.id ? { id: ours.data.id, choose: (raw, options) => chooseBlock(raw, ours, theirs, options) } : null;
}

module.exports = { mergeTaskNotes, taskFieldOf, recordedTask, readableTaskNote, writableTaskNote };

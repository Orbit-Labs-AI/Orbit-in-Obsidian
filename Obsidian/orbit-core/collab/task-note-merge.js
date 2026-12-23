"use strict";

const { STATUSES, ARRAY_FIELDS, sameTaskBlock, retitled } = require("./task-note-format");
const { CLASH, MANAGED, same, pick, parentOf, readNote, taskIn, partsOf, commentLines, joined, writeBlock, withTask } = require("./task-block");

const LIST_MAX = 100, LINKS_MAX = 20;
const FIRST_FIELDS = new Set(["createdAt", "createdBy", "owner"]);

const lines = text => text.match(/[^\n]*\n|[^\n]+$/g) || [];
const time = text => Date.parse(text || "") || 0;
const ticked = task => /x/i.test(task.checkbox);
const readableTaskNote = text => Boolean(readNote(text));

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

const wholeBlock = (base, ours, theirs) => ({
  data: ours.data, text: ours.text, section: ours.section,
  conflicts: [{
    kind: "frontmatter", pointer: [{ id: ours.data.id, title: ours.data.title }], from: 0, to: ours.text.length, base: base?.text || "", ours: ours.text, theirs: theirs.text,
  }],
});
const keepWhole = (base, ours, theirs) => ({ text: ours, conflicts: [{ from: 0, to: ours.length, base, ours, theirs }] });
const leavesOpen = (task, versions) => Boolean(task.unfinishedFence) && !versions.some(version => version?.unfinishedFence && version.description === task.description);

function mergeBlocks(base, ours, theirs, { path, mergeText, pinned = new Set(), away = null }) {
  const [x, y, z] = [base, ours, theirs].map(task => task && partsOf(task));
  if (!y || !z || (base && !x)) return wholeBlock(base, ours, theirs);
  const state = stateOf(base, ours, theirs), { data, disputed } = dataOf(base, ours, theirs, state, pinned);
  const words = (text, before, mine, other, kind = "text") => {
    const agreed = pick(before || "", mine, other);
    if (agreed !== CLASH) return { text: agreed };
    const merged = mergeText(before || "", mine, other), pointer = [{ id: data.id, title: data.title }, { text }];
    return { text: merged.text, conflicts: merged.conflicts.map(entry => ({ kind, pointer, ...entry })) };
  };
  const shown = (task, parts) => (task ? retitled(parts.shown, task.data.title, data.title) : "");
  const comments = pick(x?.comments || "", y.comments, z.comments), typed = [x, y, z].map(parts => commentLines(parts?.comments || ""));
  const remarks = () => (y.typed && z.typed ? joined([{ text: typed[1][0] }, words("comments", ...typed.map(part => part[1])), { text: typed[1][2] }]) : { text: (z.typed ? z : y).comments });
  const task = writeBlock({
    data, disputed, state, path, sides: [{ task: ours, parts: y, base: x && { parts: x } }, { task: theirs, parts: z }].filter(side => side.task !== away),
    shown: words("line", shown(base, x), shown(ours, y), shown(theirs, z), "frontmatter"),
    parts: {
      words: y.words.map((text, index) => words("beside", x?.words[index], text, z.words[index])), content: words("description", x?.content, y.content, z.content),
      comments: comments === CLASH ? remarks() : { text: comments }, end: y.end,
    },
  });
  if (leavesOpen(task, [ours, theirs])) throw new Error("The merged description would leave its code open.");
  return task;
}

function mergeTask(base, ours, theirs, options) {
  if (!ours || !theirs) {
    const only = ours || theirs;
    return base && sameTaskBlock(only, base) ? null : { ...only, conflicts: [] };
  }
  const pinned = options.pinned?.size || options.away;
  if (!pinned && (ours.text === theirs.text || (base && theirs.text === base.text))) {
    return { ...ours, section: base && ours.section === base.section ? theirs.section : ours.section, conflicts: [] };
  }
  if (!pinned && base && ours.text === base.text) return { ...theirs, section: theirs.section === base.section ? ours.section : theirs.section, conflicts: [] };
  for (const mergeText of [options.mergeText, keepWhole]) try { return mergeBlocks(base, ours, theirs, { ...options, mergeText }); } catch {}
  return wholeBlock(base, ours, theirs);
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

function writable(versions, after) {
  const next = readNote(after), known = versions.map(byId);
  return Boolean(next) && next.tasks.every(task => !leavesOpen(task, known.map(tasks => tasks.get(task.data.id))));
}
const writableTaskNote = (before, after) => writable([readNote(before)], after);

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

function mergeIntoNote(raw, { base = null, other, keeps }, options) {
  const { id } = other.data, here = taskIn(raw, id);
  if (!here) return null;
  const result = mergeTask(base, ...(keeps === "here" ? [here, other] : [other, here]), { ...options, away: other });
  let text = "";
  try { text = withTask(raw, here, result); } catch {}
  const placed = taskIn(text, id);
  return placed ? { text, conflicts: result.conflicts.map(entry => ({ ...entry, from: entry.from + placed.start, to: entry.to + placed.start })) } : null;
}

const aroundTasks = raw => { const note = readNote(raw); return note && frameOf(raw, note).text; };

function mergeTaskNotes(base, ours, theirs, options) {
  const notes = [ours, theirs].map(readNote);
  if (!notes.every(Boolean)) return null;
  const merged = joinNotes(base, ours, theirs, notes, options) ?? options.mergeNote(base, ours, theirs);
  const { text, conflicts } = writable(notes, merged.text) ? merged : { text: ours, conflicts: [{ kind: "frontmatter", from: 0, to: ours.length, base: base ?? "", ours, theirs }] };
  return { text, conflicts: conflicts.map(entry => ([entry.base, entry.ours, entry.theirs].some(part => MANAGED.test(part)) ? { ...entry, kind: "frontmatter" } : entry)) };
}

module.exports = { mergeTaskNotes, mergeIntoNote, aroundTasks, readableTaskNote, writableTaskNote };

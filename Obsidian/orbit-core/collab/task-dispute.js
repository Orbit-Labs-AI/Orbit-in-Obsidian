"use strict";

const { META, stableJson, metadataLine, sameTaskBlock, retitled } = require("./task-note-format");
const { MANAGED, same, readNote, taskIn, blockOf, regionOf, rewritten, withTask } = require("./task-block");

const DATA = /^<!-- orbit-task:(\{.*\}) -->$/, ANCHOR = /[ \t]\^orbit-([0-9a-f-]{36})$/, NAMED = /^<!-- orbit-(?:task:end|comments:begin|comments:end) ([0-9a-f-]{36})\b/;
const MARKER = new RegExp(`[ \\t]*${MANAGED.source}[^\\n]*?-->`, "g");
const STAMPS = new Set(["updatedAt", "updatedBy"]), UNSEEN = new Set([...STAMPS, "version", "id", "rank", "createdAt", "createdBy"]);

const linesOf = text => text.split("\n").map(line => line.trimEnd());
const idOf = value => (value.pointer || [])[0]?.id;

function dataIn(line) {
  const json = DATA.exec(line)?.[1];
  try { const data = json && JSON.parse(json); return typeof data?.id === "string" ? data : null; } catch { return null; }
}
const tasksNamed = text => new Set(linesOf(text).map(line => dataIn(line)?.id || (ANCHOR.exec(line) || NAMED.exec(line))?.[1]).filter(Boolean));
const dataOf = text => new Map(linesOf(text).map(dataIn).filter(Boolean).map(data => [data.id, data]));
const keysApart = (a, b) => Object.keys({ ...a, ...b }).filter(key => !STAMPS.has(key) && !same(a[key], b[key]));

function piecesOf(text, others) {
  const pieces = [];
  let data = null, fields = [];
  const write = line => { if (pieces.at(-1)?.text === undefined) pieces.push({ text: "" }); pieces.at(-1).text += `${line}\n`; };
  const settle = () => { pieces.push(...fields); fields = []; };
  for (const line of linesOf(text)) {
    const found = dataIn(line), primary = ANCHOR.test(line);
    if (found) {
      settle();
      data = found;
      const other = others.get(data.id), keys = other ? keysApart(data, other).filter(key => !UNSEEN.has(key)) : ["title"];
      fields = keys.map(field => ({ field, value: data[field] }));
      continue;
    }
    const plain = line.replace(MARKER, "").replace(ANCHOR, ""), words = primary ? plain.replace(/^- \[([^\]])\] /, (box, mark) => (/x/i.test(mark) ? "☑ " : "☐ ")) : plain;
    if ((words !== line && !words.trim()) || (data && line.endsWith(META))) continue;
    if (primary && data && words.includes(data.title)) fields = fields.filter(({ field }) => field !== "title");
    write(words);
    if (primary) settle();
  }
  settle();
  return pieces.map(piece => (piece.text === undefined ? piece : { text: piece.text.replace(/\n{3,}/g, "\n\n").replace(/^\n+|\s+$/g, "") })).filter(piece => piece.text !== "");
}

function apart(ours, theirs) {
  const notes = [ours, theirs].map(readNote);
  if (!notes.every(Boolean)) return [ours, theirs];
  const [mine, other] = notes.map(note => new Map(note.tasks.map(task => [task.data.id, task.text])));
  const frames = [ours, theirs].map((raw, side) => notes[side].tasks.reduceRight((text, task) => text.slice(0, task.start) + text.slice(task.end), raw));
  const blocks = (here, there) => [...here].filter(([id, text]) => there.get(id) !== text).map(([, text]) => text).join("\n");
  return [[blocks(mine, other), frames[0]], [blocks(other, mine), frames[1]]].map(([changed, frame]) => (frames[0] === frames[1] ? changed : `${frame}\n${changed}`));
}

function field(key, { ours, theirs }, { id }) {
  const valueIn = member => { try { return { value: member ? JSON.parse(`{${member}}`)[key] : undefined }; } catch { return null; } }, [from, to] = [ours, theirs].map(valueIn);
  const choose = (raw, { path, stamp = {} } = {}) => {
    const task = taskIn(raw, id);
    if (!task || ![from.value, to.value].some(value => same(task.data[key], value))) return null;
    const data = { ...task.data, [key]: to.value, ...stamp };
    if (key === "title") return rewritten(raw, task, { path, data, shown: retitled(task.shown, task.data.title, to.value) });
    return rewritten(raw, task, { path, data, ...(key === "status" ? { state: { checkbox: to.value === "done" ? "x" : " ", section: to.value } } : {}) });
  };
  return { part: "field", keys: [key], sides: [from, to].map(side => side && [{ field: key, value: side.value }]), ...(from && to ? { choose } : {}) };
}

function line({ ours, theirs }, { id, title }) {
  const choose = (raw, { path } = {}) => {
    const task = taskIn(raw, id), [mine, other] = task ? [ours, theirs].map(words => retitled(words, title, task.data.title)) : [];
    return task && [mine, other].includes(task.shown) ? rewritten(raw, task, { path, shown: other }) : null;
  };
  return { part: "line", sides: [ours, theirs].map(text => [{ text }]), choose };
}

function whole([ours, theirs]) {
  const unstamped = task => ({ ...task, data: { ...task.data, updatedAt: "", updatedBy: "" } });
  const isLeft = (task, version) => sameTaskBlock(unstamped(task), unstamped(version)) && task.description === version.description;
  const choose = (raw, { stamp = {} } = {}) => {
    const task = taskIn(raw, ours.data.id), data = { ...theirs.data, ...stamp };
    if (!task || ![ours, theirs].some(version => isLeft(task, version))) return null;
    return withTask(raw, task, { data, text: `${metadataLine(data)}\n${theirs.text.slice(theirs.metadataEnd - theirs.start)}`, section: data.status });
  };
  return { choose };
}

function disputeOf(record) {
  if (!["text", "frontmatter"].includes(record.kind)) return null;
  const versions = { ours: record.ours || record.quote || "", theirs: record.theirs || "" }, texts = Object.values(versions), named = [...new Set(texts.flatMap(text => [...tasksNamed(text)]))];
  const pointed = idOf(record), id = typeof pointed === "string" ? pointed : named.length === 1 ? named[0] : "", part = record.pointer?.[1];
  if (!id && !texts.some(text => MANAGED.test(text))) return null;
  const data = texts.map(dataOf), title = String((typeof pointed === "string" ? record.pointer[0].title : (data[0].get(id) || data[1].get(id))?.title) ?? "");
  const placeIn = raw => {
    if (typeof pointed !== "string") return { from: 0, to: raw.length };
    const task = taskIn(raw, id);
    return task ? regionOf(task, part?.text) : null;
  };
  const known = { id, title, placeIn, keys: [] };
  if (typeof part === "string") return { ...known, ...field(part, versions, known) };
  if (part?.text === "line") return { ...known, ...line(versions, known) };
  if (typeof part?.text === "string") return { ...known, part: part.text, sides: texts.map(text => [{ text }]) };
  const blocks = texts.map(blockOf), complete = blocks.every(Boolean) && blocks[0].data.id === blocks[1].data.id, shown = id ? texts : apart(...texts), others = shown.map(dataOf);
  return {
    ...known, part: complete || (typeof pointed === "string" && !named.length) ? "task" : id ? "passage" : "list",
    keys: id && data.every(side => side.has(id)) ? keysApart(...data.map(side => side.get(id))) : [],
    sides: shown.map((text, side) => piecesOf(text, others[1 - side])), ...(complete ? whole(blocks) : {}),
  };
}

module.exports = { disputeOf };

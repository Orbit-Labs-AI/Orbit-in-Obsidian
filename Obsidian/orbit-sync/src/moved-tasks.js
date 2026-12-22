"use strict";

const { lf } = require("./git");
const { conflictsIn, isCopyOf, locate, mergeText } = require("./merge");
const { readNote, taskIn, withoutTask } = require("../../orbit-core/collab/task-block");
const { mergeIntoNote, aroundTasks } = require("../../orbit-core/collab/task-note-merge");

const OTHER = { ours: "theirs", theirs: "ours" };
const textOf = blob => lf(blob.toString("utf8"));
const tasksIn = blob => new Map((blob ? readNote(textOf(blob))?.tasks || [] : []).map(task => [task.data.id, task]));

function likeFile(text, blob) {
  const was = blob.toString("utf8");
  return Buffer.from((was.startsWith("\uFEFF") ? "\uFEFF" : "") + (/\r\n/.test(was) ? text.replace(/\n/g, "\r\n") : text), "utf8");
}

async function homesOf(ids, side, old, { changed, blobs }) {
  const names = (await changed(side)).filter(name => /\.md$/i.test(name) && name !== old && !isCopyOf(name, old)), found = new Map();
  for (const [name, blob] of await blobs(side, names)) for (const id of tasksIn(blob).keys()) if (ids.has(id) && !found.has(id)) found.set(id, name);
  return found;
}

function followText(records, path, text, removed) {
  for (const record of records) {
    if (record.path !== path || !["text", "frontmatter"].includes(record.kind)) continue;
    const from = removed.reduce((place, { at, size }) => (at < place ? place - size : place), record.from), to = from + record.to - record.from, { line, prefix, suffix } = locate(text, from, to);
    Object.assign(record, { from, to, line, prefix, suffix });
  }
}

async function rejoinNote(note, mover, tools) {
  const editor = OTHER[mover], [there, here, base] = [note[mover], note[editor], note.base].map(tasksIn), result = await tools.read(note.path);
  const left = [...tasksIn(result).values()].filter(({ data }) => base.has(data.id) && here.has(data.id) && !there.has(data.id));
  const homes = left.length ? await homesOf(new Set(left.map(task => task.data.id)), mover, note.path, tools) : new Map(), gone = [];
  for (const { data: { id } } of left) {
    const home = homes.get(id), blob = home ? await tools.read(home) : null, text = blob && textOf(blob);
    if (!text || !taskIn(text, id)) continue;
    const merged = mergeIntoNote(text, { base: base.get(id), other: here.get(id), keeps: mover === "ours" ? "here" : "other" }, { path: home, mergeText });
    await tools.put(home, likeFile(merged.text, blob));
    await tools.settle(home, conflictsIn(merged.text, merged.conflicts), mover === "ours" ? note.theirs : blob, { [`${mover}Path`]: home, [`${editor}Path`]: note.path });
    gone.push(id);
  }
  if (!gone.length) return;
  let text = textOf(result);
  const removed = gone.map(id => { const { start } = taskIn(text, id), rest = withoutTask(text, taskIn(text, id)), size = text.length - rest.length; text = rest; return { at: start, size }; });
  if (!note[mover] && !note.twin && !readNote(text).tasks.length && aroundTasks(text) === aroundTasks(textOf(note.base))) return tools.drop(note.path);
  await tools.put(note.path, likeFile(text, result));
  followText(tools.records, note.path, text, removed);
}

async function rejoinMovedTasks(notes, tools) {
  for (const note of notes) if (tasksIn(note.base).size) for (const mover of ["ours", "theirs"]) await rejoinNote(note, mover, tools);
}

module.exports = { rejoinMovedTasks };

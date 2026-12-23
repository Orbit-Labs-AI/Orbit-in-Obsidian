"use strict";

const { lf } = require("./git");
const { conflictsIn, isCopyOf, locate, mergeText } = require("./merge");
const { readNote, taskIn, withoutTask } = require("../../orbit-core/collab/task-block");
const { sameMaking } = require("../../orbit-core/collab/task-note-format");
const { mergeIntoNote, aroundTasks } = require("../../orbit-core/collab/task-note-merge");

const OTHER = { ours: "theirs", theirs: "ours" };
const textOf = blob => lf(blob.toString("utf8"));
const tasksIn = blob => new Map((blob ? readNote(textOf(blob))?.tasks || [] : []).map(task => [task.data.id, task]));

function likeFile(text, blob) {
  const was = blob.toString("utf8");
  return Buffer.from((was.startsWith("\uFEFF") ? "\uFEFF" : "") + (/\r\n/.test(was) ? text.replace(/\n/g, "\r\n") : text), "utf8");
}

async function homesOf(tasks, side, old, { changed, blobs }) {
  const names = (await changed(side)).filter(name => /\.md$/i.test(name) && name !== old && !isCopyOf(name, old)), found = new Map();
  for (const [name, blob] of await blobs(side, names)) for (const [id, { data }] of tasksIn(blob)) if (tasks.has(id) && !found.has(id) && sameMaking(data, tasks.get(id).data)) found.set(id, name);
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
  if (!left.length) return;
  const homes = await homesOf(new Map(left.map(({ data: { id } }) => [id, base.get(id)])), mover, note.path, tools), removed = [];
  let text = textOf(result);
  for (const { data: { id } } of left) {
    const home = homes.get(id), blob = home ? await tools.read(home) : null, task = taskIn(text, id), rest = withoutTask(text, task);
    const merged = blob && readNote(rest) && mergeIntoNote(textOf(blob), { base: base.get(id), other: here.get(id), keeps: mover === "ours" ? "here" : "other" }, { path: home, mergeText });
    if (!merged) continue;
    await tools.put(home, likeFile(merged.text, blob));
    await tools.settle(home, conflictsIn(merged.text, merged.conflicts), mover === "ours" ? note.theirs : blob, { [`${mover}Path`]: home, [`${editor}Path`]: note.path });
    removed.push({ at: task.start, size: text.length - rest.length });
    text = rest;
  }
  if (!removed.length) return;
  if (!note[mover] && !note.twin && !readNote(text).tasks.length && aroundTasks(text) === aroundTasks(textOf(note.base))) return tools.drop(note.path);
  await tools.put(note.path, likeFile(text, result));
  followText(tools.records, note.path, text, removed);
}

async function rejoinMovedTasks(notes, tools) {
  for (const note of notes) if (tasksIn(note.base).size) for (const mover of ["ours", "theirs"]) await rejoinNote(note, mover, tools);
}

module.exports = { rejoinMovedTasks };

import assert from "node:assert/strict";
import test from "node:test";
import { readNote } from "../../../../src/modules/task/old/note.ts";
import { readTaskPage } from "../../../../src/modules/task/old/page.ts";
import { canonical } from "../../../../src/shared/old.ts";
import type { OldTask } from "../../../../src/modules/task/old/index.ts";
import { anyPage, old, oldPages, pageOf, path, uuid } from "./old-build.ts";

const lf = (text: string) => text.replace(/\r\n/g, "\n");
const asOld = (one: OldTask, data: Record<string, unknown>) => Object.fromEntries(Object.keys(data).filter(name => name !== "version").map(name => {
  const value = one[name as keyof OldTask], given = data[name];
  return [name, Array.isArray(given) ? [...new Set(given)].join() === (value as string[]).join() ? given : value : value];
}));
function agrees(raw: string) {
  const theirs = oldPages.parsePersonalTasks(raw), { tasks, remarks } = readNote(path, raw, "team");
  assert.equal(tasks.length, theirs.tasks.length);
  for (const [i, one] of theirs.tasks.entries()) {
    const { version, ...data } = one.data;
    assert.deepEqual(asOld(tasks[i]!, one.data), data);
    assert.equal(tasks[i]!.description, lf(one.description));
  }
  return remarks;
}

test("every page that dev.23 writes is read as dev.23 reads it, without a remark", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const { raw } = anyPage(seed);
    assert.deepEqual(agrees(raw), [], `seed ${seed}`);
    if (seed % 5 === 0) agrees(raw.replace(/\n/g, "\r\n"));
  }
});

test("edits by dev.23, its copy of the comments and a byte order mark change nothing", () => {
  let raw = pageOf([{ data: old(1), text: "First" }, { data: old(2), text: "```\nopen" }]);
  raw = oldPages.updatePersonalTask(raw, uuid(1), { status: "done", title: "Printed", updatedAt: "2026-09-11T00:00:00.000Z" });
  raw = oldPages.syncComments(raw, uuid(2), [{ id: "c1", values: { taskId: uuid(2), owner: "maya", text: "Which paper?\n<!-- orbit-task:end -->" }, history: [{ at: "2026-09-11T00:00:00.000Z", parents: [] }] }]);
  assert.deepEqual(agrees(raw), []);
  assert.deepEqual(agrees("\uFEFF" + raw), []);
  const typed = readTaskPage(path, raw.replace("Which paper?", "Which paper? Thick."), "team");
  assert.deepEqual(typed.remarks.map(one => [one.is, one.words?.includes("Thick."), one.id]), [["words", true, uuid(2)]]);
});

test("what belongs to nobody's task is given back by its place", () => {
  const raw = pageOf([{ data: old(1), text: "First" }]).replace("## 进行中", "A line between.\n\n## 进行中") + "\nA line below.\n";
  const { rest, region } = readTaskPage(path, raw, "team"), words = rest.map(({ from, to }) => raw.slice(from, to).trim());
  assert.deepEqual(words, ["---\nOwner: linwei\norbit_kind: personal-tasks\n---\n\n# Tasks", "A line between.", "A line below."]);
  assert.match(raw.slice(region!.from, region!.to), /^<!-- orbit-tasks:begin -->[^]*<!-- orbit-tasks:end -->\n$/);
});

test("one damaged task leaves the others readable and is given back word for word", () => {
  const raw = pageOf([{ data: old(1), text: "First" }, { data: old(2, { title: "Broken" }), text: "Second" }, { data: old(3), text: "Third" }]).replace('"owner":"linwei","permission":"team","priority":"none","status":"todo","title":"Broken"', 'MERGED,"permission":"team","priority":"high","status":"todo","title":"Broken"');
  assert.throws(() => oldPages.parsePersonalTasks(raw));
  const { tasks, remarks } = readTaskPage(path, raw, "team"), [broken] = remarks;
  assert.deepEqual(tasks.map(one => one.id).sort(), [uuid(1), uuid(3)]);
  assert.equal(remarks.length, 1);
  assert.equal(broken!.is, "damaged");
  assert.match(broken!.words!, /^<!-- orbit-task:\{[^]*MERGED[^]*Second[^]*orbit-task:end .* -->$/);
  assert.deepEqual([broken!.found!.id, broken!.found!.title, broken!.found!.priority, broken!.found!.description], [uuid(2), "Broken", "high", "Second"]);
  assert.equal(raw.split("\n").slice(broken!.line!, broken!.endLine! + 1).join("\n"), broken!.words);
});

test("a value that nobody can read is set aside, and the task stays", () => {
  const line = JSON.stringify(old(1, { status: "blocked", due: "2026-02-31", rank: "high", labels: ["a", 7], parentId: "MAP-1", colour: "red", priority: "low" }));
  const raw = pageOf([{ data: old(1), text: "First" }]).replace(/<!-- orbit-task:\{.*/, () => `<!-- orbit-task:${line} -->`);
  assert.throws(() => oldPages.parsePersonalTasks(raw));
  const { tasks: [task], remarks } = readTaskPage(path, raw, "team");
  assert.deepEqual([task!.status, task!.due, task!.labels, task!.parentId, task!.priority], ["backlog", "", ["a"], "", "low"]);
  assert.deepEqual(remarks.map(one => [one.field, one.words]).sort(), [["colour", '"red"'], ["due", "2026-02-31"], ["labels", "[7]"], ["parentId", "MAP-1"], ["rank", "high"], ["status", "blocked"]]);
});

test("box, section and recorded state are settled as dev.23 settles them", () => {
  const raw = pageOf([{ data: old(1) }]), state = (text: string) => { const { tasks, remarks } = readTaskPage(path, text, "team"); return [tasks[0]!.status, remarks.map(one => one.words).join()]; };
  assert.deepEqual(state(raw.replace("- [ ]", "- [x]")), ["done", "todo"]);
  const done = pageOf([{ data: old(1, { status: "done" }) }]);
  assert.deepEqual(state(done.replace("- [x]", "- [/]")), ["in-progress", "done"]);
  const moved = pageOf([{ data: old(1, { status: "in-progress" }) }]);
  assert.deepEqual(state(moved.replace(/(?<="status":")in-progress/, "todo").replace("- [ ]", "- [x]")), ["todo", "[x] in-progress"]);
});

test("both sides of an unsettled Git conflict are read", () => {
  const raw = pageOf([{ data: old(1), text: "Same" }, { data: old(2), text: "Mine" }]), block = /<!-- orbit-task:\{[^\n]*000000000002"[^]*?orbit-task:end [^\n]*\n/.exec(raw)![0];
  const { tasks, remarks } = readTaskPage(path, raw.replace(block, `<<<<<<< HEAD\n${block}=======\n${block.replace("Mine", "Theirs")}>>>>>>> origin\n`), "team");
  assert.deepEqual(tasks.map(one => one.description).sort(), ["Mine", "Same", "Theirs"]);
  assert.deepEqual(remarks.map(one => one.is), ["version"]);
});

test("random damage never throws, never loses a readable task, and every word is somewhere", () => {
  for (let seed = 1; seed <= 1_500; seed++) {
    const { raw, below, pick } = anyPage(seed, 5), lines = raw.split("\n"), at = below(raw.length), n = below(lines.length), other = anyPage(seed + 9_000, 5).raw;
    const hurt = pick([
      () => raw.slice(0, at) + raw.slice(at + 1), () => lines.toSpliced(n, 0, lines[n]!).join("\n"), () => raw.slice(0, at), () => raw.slice(0, at) + other.slice(other.length / 2), () => lines.toSpliced(n, 1).join("\n"), () => raw.slice(at),
      () => raw.slice(0, at) + "\0".repeat(40) + raw.slice(at + 40),
    ])();
    const { tasks, remarks, rest, region } = readTaskPage(path, hurt, "team");
    if (!region) continue;
    const said = [...rest.map(one => hurt.slice(one.from, one.to)), ...remarks.map(one => one.words ?? ""), ...tasks.map(one => one.description + "\n" + canonical(one))].join("\n");
    for (const line of hurt.split("\n")) if (line.trim() && !/orbit-(?:task|tasks|content|status-section|meta|comments)\b/.test(line) && !/\^orbit-[0-9a-f-]{36}$/.test(line)) assert.ok(said.includes(line), `seed ${seed}: ${line}`);
    for (const block of raw.match(/<!-- orbit-task:\{[^]*?\n<!-- orbit-task:end (?!.*\n~~~).*? -->(?=\n\n)/g) ?? []) {
      if (!hurt.includes(block + "\n") || block.includes("```") || block.includes("~~~")) continue;
      const one = readTaskPage(path, `<!-- orbit-tasks:begin -->\n${block}\n<!-- orbit-tasks:end -->`, "team").tasks[0]!, bare = (task: OldTask) => canonical({ ...task, place: 0, status: 0, rank: 0 });
      assert.ok(tasks.some(now => bare(now) === bare(one)), `seed ${seed}: ${one.title}`);
    }
  }
});

test("a thousand tasks are read in 30 ms locally, or 120 ms on a shared CI runner", () => {
  const raw = pageOf([]).concat("\n<!-- orbit-tasks:begin -->\n", Array.from({ length: 1_000 }, (_, i) => pageOf([{ data: old(i + 1), text: "A line.\n- [ ] and a step" }]).match(/<!-- orbit-task:\{[^]*?orbit-task:end .*\n/)![0]).join("\n"), "<!-- orbit-tasks:end -->\n");
  const times = Array.from({ length: 7 }, () => { const from = performance.now(); assert.equal(readTaskPage(path, raw, "team").tasks.length, 1_000); return performance.now() - from; });
  const budget = process.env.CI ? 120 : 30;
  assert.ok(Math.min(...times) < budget, `${Math.min(...times).toFixed(1)} ms, budget ${budget} ms`);
});

test("words outside the marked region stay words, also when they look like a task", () => {
  const page = pageOf([{ data: old(1) }]), before = 'API example: {"id":"123","title":"Hello"}\n\n- [ ] A real box\n\n> ```md\n> <!-- orbit-task:' + JSON.stringify(old(2)) + " -->\n> ```\n\n", text = page.replace("# Tasks\n", "# Tasks\n\n" + before);
  const { tasks, boxes, remarks, rest } = readNote(path, text, "team");
  assert.deepEqual([tasks.map(one => one.id), boxes.map(one => one.title), remarks], [[uuid(1)], ["A real box"], []]);
  assert.ok(rest.some(({ from, to }) => text.slice(from, to).includes("API example")));
});

test("a Team task cut before its owner is still one of the Team edition", () => {
  const raw = pageOf([{ data: old(1) }]), { remarks: [cut] } = readNote(path, raw.replace(/"owner"[^\n]*/, ""), "team");
  assert.deepEqual([cut!.is, cut!.found!.edition], ["damaged", "team"]);
});

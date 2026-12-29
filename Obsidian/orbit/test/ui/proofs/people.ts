import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;

const show = (takes: "one" | "several", refuse = false, extra = 0) => {
  orbit.speak("en");
  const record = orbit.box("record"), label = { zh: "负责人", en: "Assignees" };
  const selected = orbit.state<string[]>(takes === "one" ? ["mei"] : ["kai", "old"]);
  const calls: string[][] = [];
  const draw = (close: () => void) => orbit.people({
    label, takes, nobody: { zh: "未分配", en: "Unassigned" },
    people: () => [
      { value: "mei", name: "Mei", face: { kind: "person", also: ["spring-m", "May"] } },
      { value: "li", name: "Li", face: { kind: "person", stands: "not-joined" } },
      { value: "kai", name: "Kai", face: { kind: "person", stands: "left" } },
      { value: "robot", name: "Reviewer", face: { kind: "agent" }, refused: { zh: "离线", en: "Offline" } },
      ...Array.from({ length: extra }, (_, i) => ({ value: String(i), name: "Person " + i, face: { kind: "person" as const } })),
    ],
    chosen: () => selected.value, nameOf: id => id === "old" ? "Piper" : id,
    onApply: ({ add, remove }, event) => {
      record.dataset.gesture = event.type;
      if (refuse) { refuse = false; return false; }
      calls.push(selected.peek());
      selected.value = selected.peek().filter(id => !remove.includes(id)).concat(add);
    },
  }, "team", close);
  orbit.stand("choose", () => [
    orbit.h(orbit.Button, { label: orbit.pair(label), onPress: orbit.popover({ title: orbit.pair(label), head: "heard", draw }) }),
    orbit.h(orbit.Button, { label: ["撤销", "Undo"], onPress: () => { if (calls.length) selected.value = calls.pop()!; } }),
    orbit.createElement("output", { id: "selected" }, selected.value.join(",")),
  ], "padding:8px");
};

const rows = () => [...document.querySelectorAll('[role="option"]')].map(row => row.textContent);
const open = "#choose button", row = '.orbit-people [role="option"]', done = '.orbit-people [data-tone="main"]';
const saved = () => document.querySelector("#selected")!.textContent;
export const people: readonly Proof[] = [
  { name: "the people slip finds a former login, keeps the missing and departed names, and commits three ticks in one undoable change", async run({ screen }) {
    await screen.run(show, "several");
    await screen.click(await screen.at(open));
    const before = await screen.run(rows);
    assert.equal(before[0], "Unassigned");
    assert.match(before[1]!, /Kai.*left the team/);
    assert.match(before[2]!, /Piper.*no longer on the list/);
    assert.match(before[3]!, /also known as spring-m/);
    assert.match(before[4]!, /Not joined/);
    await screen.click(await screen.at(row, 2));
    await screen.click(await screen.at(row, 4));
    await screen.click(await screen.at(row, 5));
    assert.deepEqual(await screen.run(rows), before);
    await screen.click(await screen.at('[role="combobox"]'));
    await screen.type("spring-m");
    assert.match((await screen.run(rows))[0]!, /Mei/);
    await screen.key("Enter");
    assert.equal(await screen.run(saved), "kai,old");
    await screen.click(await screen.at(done));
    assert.equal(await screen.run(saved), "kai,li,mei");
    await screen.click(await screen.at(open, 1));
    assert.equal(await screen.run(saved), "kai,old");
  } },
  { name: "the people slip preserves every tick after refusal, applies outside, cancels on Escape and Cancel", async run({ screen }) {
    await screen.run(show, "several", true);
    await screen.click(await screen.at(open));
    await screen.click(await screen.at(row, 3));
    await screen.click({ x: 600, y: 510 });
    assert.ok(await screen.run(() => document.querySelector('[role="alert"]')?.textContent));
    assert.equal(await screen.run(() => document.querySelectorAll('[role="option"][aria-selected="true"]').length), 3);
    await screen.click({ x: 600, y: 510 });
    assert.equal(await screen.run(saved), "kai,old,mei");
    assert.equal(await screen.run(() => document.querySelector<HTMLElement>("#record")!.dataset.gesture), "pointerdown");
    for (const key of ["Escape", "Cancel"]) {
      await screen.click(await screen.at(open));
      await screen.click(await screen.at(row, 1));
      if (key === "Escape") {
        await screen.click(await screen.at('[role="combobox"]'));
        await screen.type("Li");
        await screen.key(key);
      } else await screen.click(await screen.at(".orbit-picker-list-foot button"));
      assert.equal(await screen.run(saved), "kai,old,mei");
      assert.equal((await screen.run(rows)).length, 0);
    }
  } },
  { name: "the people slip clears one choice by keyboard and keeps Done above a keyboard on a phone", async run({ screen }) {
    await screen.run(show, "one");
    await screen.click(await screen.at(open));
    await screen.key("Enter");
    assert.equal(await screen.run(saved), "");
    await screen.run(() => { orbit.clear(); });
    await screen.size(390, 844, true);
    await screen.run(show, "several", false, 20);
    await screen.click(await screen.at(open));
    await screen.click(await screen.at('[role="combobox"]'));
    await screen.run(() => {
      Object.defineProperty(window.visualViewport, "height", { configurable: true, value: 340 });
      window.visualViewport!.dispatchEvent(new Event("resize"));
    });
    await screen.rest(80);
    const at = await screen.run(selector => {
      const button = document.querySelector(selector)!, box = button.getBoundingClientRect();
      return { bottom: box.bottom, hit: button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) };
    }, done);
    assert.ok(at.bottom <= 340 && at.hit, JSON.stringify(at));
    const point = await screen.at(done);
    await screen.touch("touchStart", point);
    await screen.touch("touchEnd");
    await screen.rest(80);
    assert.equal((await screen.run(rows)).length, 0);
    await screen.run(() => { delete (window.visualViewport as unknown as Record<string, unknown>).height; });
  } },
];

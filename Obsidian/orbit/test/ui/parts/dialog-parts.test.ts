import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "preact";
import { Button, Disclosure, mount, PropertyList, state, type Fold, type Opened } from "../../../src/ui/index.ts";
import { domHost } from "../dom-host.ts";

test("PropertyList along=row renders side-by-side controls with icon signs and quiet read-only cells", t => {
  const env = domHost();
  t.after(env.dispose);
  const doc = env.win.document, root = doc.createElement("div");
  doc.body.append(root);
  const due = state("fri");
  const mounted = mount(env.host, root, () => createElement(PropertyList, {
    label: ["任务属性", "Task facts"],
    along: "row",
    properties: [
      { id: "due", name: ["截止日期", "Due date"], icon: "calendar", change: { options: [{ id: "fri", label: ["周五截止", "Due Friday"] }], value: due } },
      { id: "owner", name: ["发起人", "Asked by"], draw: ["陈博发起", "Asked by Chen"] },
    ],
  }));
  env.flushFrames();
  const box = root.querySelector(".orbit-property-list")!;
  assert.equal(box.getAttribute("data-along"), "row");
  assert.equal(box.querySelectorAll("dt").length, 0, "row mode hides visual dt labels");
  const word = box.querySelector(".orbit-editable-word")!;
  assert.ok(word.querySelector(".orbit-editable-word-sign .orbit-icon"), "icon renders as sign on EditableWord");
  const quiet = box.querySelector(".orbit-property-list-part[data-quiet]")!;
  assert.equal(quiet.textContent, "Asked by Chen");
  mounted.end();
});

test("Disclosure as=tabs keeps single fold in line form, renders tabs with counts/end, overflows behind More keeping open tab visible", async t => {
  const env = domHost();
  t.after(env.dispose);
  const doc = env.win.document, root = doc.createElement("div");
  doc.body.append(root);
  const oneFold: readonly Fold[] = [
    { id: "only", name: ["历史", "History"], says: ["历史", "History"], draw: () => createElement("span", null, "Steps") },
  ];
  const single = mount(env.host, root, () => createElement(Disclosure, { label: ["其余内容", "Everything else"], as: "tabs", place: "test:one", folds: oneFold }));
  env.flushFrames();
  assert.equal(root.querySelector(".orbit-disclosure")?.getAttribute("data-as"), null, "single fold stays in line form");
  assert.equal(root.querySelectorAll(".orbit-disclosure-word").length, 1);
  single.end();

  const open = state<Opened>("subtasks");
  const tabs: readonly Fold[] = [
    {
      id: "subtasks", name: ["子任务", "Subtasks"], count: "1/3", says: ["3 个子任务，完成 1 个", "3 subtasks, 1 done"],
      end: () => createElement(Button, { icon: "plus", label: ["添加子任务", "Add subtask"], onPress: () => {} }),
      draw: () => createElement("span", null, "Subtask rows"),
    },
    { id: "comments", name: ["评论", "Comments"], count: 2, says: ["2 条评论", "2 comments"], draw: () => createElement("span", null, "Comment stream") },
  ];
  const multi = mount(env.host, root, () => createElement(Disclosure, { label: ["其余内容", "Everything else"], as: "tabs", place: "test:tabs", open, folds: tabs }));
  env.flushFrames();
  assert.equal(root.querySelector(".orbit-disclosure")?.getAttribute("data-as"), "tabs");
  const buttons = [...root.querySelectorAll<HTMLButtonElement>(".orbit-disclosure-tab")];
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0]!.getAttribute("data-open"), "");
  const labelled = buttons[0]!.getAttribute("aria-labelledby");
  assert.ok(labelled);
  assert.equal(doc.getElementById(labelled!)?.textContent, "3 subtasks, 1 done");
  assert.equal(buttons[0]!.querySelector(".orbit-disclosure-count")?.textContent, "1/3");
  assert.ok(root.querySelector(".orbit-disclosure-end .orbit-button"), "open tab end action renders at the right end");
  assert.equal(root.querySelector(".orbit-disclosure-body")?.textContent, "Subtask rows");

  buttons[1]!.click();
  await Promise.resolve();
  env.flushFrames();
  assert.equal(root.querySelector(".orbit-disclosure-body")?.textContent, "Comment stream");
  assert.equal(root.querySelector(".orbit-disclosure-end"), null, "end action follows the open tab");

  buttons[1]!.click();
  await Promise.resolve();
  env.flushFrames();
  assert.equal(root.querySelector(".orbit-disclosure-body"), null, "pressing the open tab closes it");
  multi.end();

  // Seven tabs at 320px width: open 7th tab stays visible while overflow moves behind More
  const seven: readonly Fold[] = ["subtasks", "alphaino", "vote", "comments", "relations", "history", "facts"].map(id => ({
    id, name: [id, id] as const, count: 2, says: [id, id] as const, draw: () => createElement("span", null, `Body:${id}`),
  }));
  const sevenRoot = doc.createElement("div");
  doc.body.append(sevenRoot);
  const narrow = mount(env.host, sevenRoot, () => createElement(Disclosure, {
    label: ["其余内容", "Everything else"], as: "tabs", place: "test:seven", open: state<Opened>("facts"), folds: seven,
  }));
  const bar = sevenRoot.querySelector<HTMLElement>(".orbit-disclosure-line")!;
  Object.defineProperty(bar, "clientWidth", { value: 320, configurable: true });
  for (const btn of bar.querySelectorAll<HTMLElement>(".orbit-disclosure-tab")) {
    btn.getBoundingClientRect = () => ({ width: 88, height: 28, top: 0, left: 0, right: 88, bottom: 28, x: 0, y: 0, toJSON() {} });
  }
  env.flushFrames();
  await Promise.resolve();
  env.flushFrames();
  const shownIds = [...sevenRoot.querySelectorAll<HTMLElement>(".orbit-disclosure-tab")].map(el => el.dataset["fold"]);
  assert.ok(shownIds.includes("facts"), "open 7th tab stays visible at 320px: " + JSON.stringify(shownIds));
  assert.ok(shownIds.length < 7, "overflowing tabs moved behind More: " + JSON.stringify(shownIds));
  assert.ok(sevenRoot.querySelector(".orbit-disclosure-more"), "More overflow button renders");
  assert.equal(sevenRoot.querySelector(".orbit-disclosure-body")?.textContent, "Body:facts");
  narrow.end();
});

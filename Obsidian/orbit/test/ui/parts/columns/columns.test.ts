import assert from "node:assert/strict";
import { test } from "node:test";
import { state } from "../../../../src/ui/component.ts";
import type { Fact } from "../../../../src/ui/entries.ts";
import { mount } from "../../../../src/ui/mount.ts";
import { columns, type ColumnsProps, type Lane, type Widths } from "../../../../src/ui/parts/columns/columns.ts";
import type { Words } from "../../../../src/ui/words.ts";
import { domHost } from "../../dom-host.ts";
import { entries, facts, type Task } from "../list/examples.ts";

test("columns refuse a fact, a lane or part name and a saved width that are not valid before they lay anything out", t => {
  const env = domHost();
  t.after(env.dispose);
  const root = env.win.document.createElement("div");
  env.win.document.body.append(root);
  const lane: Lane = { id: "todo", name: ["待处理", "Planned"] };
  const board = (more: Partial<ColumnsProps<Task>> = {}): ColumnsProps<Task> => ({ ...entries("columns-check"), lanes: [lane], lane: () => "todo", ...more });
  const take = (props: ColumnsProps<Task>) => {
    env.errors.length = 0;
    root.replaceChildren();
    const mounted = mount(env.host, root, () => columns<Task>(props));
    const said = env.errors.map(error => error instanceof Error ? error.message : String(error)), laid = root.querySelector(".orbit-columns") !== null;
    mounted.end();
    return { said, laid };
  };
  const blank = ["", ""] as unknown as Words, first = facts[0]!, bad = (more: Partial<Fact<Task>>): Fact<Task> => ({ ...first, ...more });

  assert.deepEqual(take(board()), { said: [], laid: true });
  assert.deepEqual(take(board({ facts: [bad({ name: blank })] })), { said: [`columns.facts.${first.id}: words must not be empty in either language`], laid: false });
  assert.deepEqual(take(board({ facts: [bad({ width: 0 })] })), { said: [`columns.facts.${first.id}: width must be a number above zero, got 0`], laid: false });
  assert.deepEqual(take(board({ lanes: [{ ...lane, name: blank }] })), { said: ["columns.lanes.todo: words must not be empty in either language"], laid: false });
  assert.deepEqual(take(board({ parts: [{ id: "late", name: blank }] })), { said: ["columns.parts.late: words must not be empty in either language"], laid: false });
  assert.deepEqual(take(board({ widths: state<Widths>({ todo: Number.NaN }) })), { said: ["columns.widths.todo: width must be a number above zero, got NaN"], laid: false });
});

test("each part is classified once for both the band counts and the visible cards", t => {
  const env = domHost();
  t.after(env.dispose);
  const root = env.win.document.body.appendChild(env.win.document.createElement("div"));
  const rows: readonly Task[] = [
    { id: "a", title: "候鸟", state: "todo", project: "guide" },
    { id: "b", title: "环志", state: "todo", project: "rings" },
  ];
  const classified: string[] = [];
  const mounted = mount(env.host, root, () => columns<Task>({
    ...entries("columns-bands", rows),
    lanes: [{ id: "todo", name: ["待处理", "Planned"] }], lane: task => task.state,
    bands: [{ id: "guide", name: ["手册", "Guide"] }, { id: "rings", name: ["环志", "Rings"], folded: true }],
    band: task => { classified.push(task.id); return task.project; },
  }));
  t.after(() => mounted.end());
  assert.deepEqual([...root.querySelectorAll(".orbit-columns-band-head .orbit-columns-count")].map(el => el.textContent), ["1", "1"]);
  assert.deepEqual([...root.querySelectorAll(".orbit-columns-band [data-id]")].map(el => el.getAttribute("data-id")), ["a"]);
  assert.deepEqual(classified.sort(), ["a", "b"]);
});

test("on a phone a card with facts leaves its path to the detail, and a card without facts keeps it in the one line below its title", t => {
  const env = domHost();
  t.after(env.dispose);
  const root = env.win.document.createElement("div");
  env.win.document.body.append(root);
  const lane: Lane = { id: "todo", name: ["待处理", "Planned"] };
  const finger = (on: boolean) => { Object.assign(env.win, { matchMedia: (query: string) => ({ matches: on && query === "(hover: none)" }) }); };
  const paths = (props: ColumnsProps<Task>) => {
    root.replaceChildren();
    const mounted = mount(env.host, root, () => columns<Task>(props));
    const found = root.querySelectorAll('.orbit-columns-entry[data-id="root"] .orbit-path-step').length;
    mounted.end();
    return found;
  };
  const rows: readonly Task[] = [{ id: "root", title: "交付候鸟手册第一版给印厂", state: "todo", project: "guide", who: "林澈", due: "2027-01-29" }, { id: "child", title: "向保护区申请 2026 年的航拍底图", state: "todo", project: "guide", parent: "root" }];
  const withFacts = { ...entries("columns-facts", rows), lanes: [lane], lane: () => "todo" }, bare = { ...withFacts, facts: [] };

  finger(false);
  assert.ok(paths(withFacts) > 0, "with a mouse a card with facts shows its path");
  assert.ok(paths(bare) > 0, "with a mouse a card without facts shows its path");
  finger(true);
  assert.equal(paths(withFacts), 0, "on a phone a card with facts has no path");
  assert.ok(paths(bare) > 0, "on a phone a card without facts keeps its path");
});

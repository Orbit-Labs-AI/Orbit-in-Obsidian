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

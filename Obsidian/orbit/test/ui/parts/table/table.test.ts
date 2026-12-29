import assert from "node:assert/strict";
import { test } from "node:test";
import { mount } from "../../../../src/ui/mount.ts";
import { TEXT_PX } from "../../../../src/ui/needs.ts";
import { table } from "../../../../src/ui/parts/table/table.ts";
import { domHost } from "../../dom-host.ts";
import { entries, type Task } from "../list/examples.ts";

const PLACE = "saved-widths";
/** What a person left of the columns: the title and the four facts of the fixture, in pixels at the size of text that Obsidian begins with. */
const SAVED = { "": 320, page: 260, state: 120, who: 180, due: 200 };

/** The widths that the grid gives its columns, in the same pixels. */
const columns = (root: Element) => {
  const view = root.querySelector<HTMLElement>(".orbit-table-view");
  assert.ok(view, "the grid is shown");
  return [...view.style.getPropertyValue("--orbit-columns").matchAll(/([\d.]+)em/g)].map(found => Math.round(Number(found[1]) * TEXT_PX));
};
const settle = async (env: ReturnType<typeof domHost>) => { for (let turn = 0; turn < 3; turn += 1) { env.flushFrames(); await new Promise(done => setImmediate(done)); } };

test("the widths a person saved stay when the viewport narrows to a list, when it widens again and when the table is made anew", async t => {
  const env = domHost(), wanted = Object.values(SAVED);
  t.after(env.dispose);
  const root = env.win.document.createElement("div");
  env.win.document.body.append(root);
  env.keep.write(`table:${PLACE}`, { widths: SAVED, order: [] });
  env.dom.resize({ width: 1440, height: 900 });
  const mounted = mount(env.host, root, () => table<Task>(entries(PLACE)));
  await settle(env);
  assert.deepEqual(columns(root).slice(0, wanted.length), wanted, "shown from what was saved");

  env.dom.resize({ width: 320, height: 900 });
  await settle(env);
  assert.equal(root.querySelector(".orbit-table-view"), null, "a narrow place has no grid");
  assert.ok(root.querySelector(".orbit-list"), "a narrow place is a list");

  env.dom.resize({ width: 1440, height: 900 });
  await settle(env);
  assert.deepEqual(columns(root).slice(0, wanted.length), wanted, "after the viewport is as wide as it was");

  mounted.end();
  const again = mount(env.host, root, () => table<Task>(entries(PLACE)));
  await settle(env);
  assert.deepEqual(columns(root).slice(0, wanted.length), wanted, "after the table is made anew");
  assert.deepEqual(env.errors, []);
  again.end();
});

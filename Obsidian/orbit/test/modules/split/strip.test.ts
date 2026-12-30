import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExplorerItem, PaneConfig } from "../../../src/contracts/split.ts";
import { domHost } from "../../ui/dom-host.ts";
import { h, mount, state } from "../../../src/ui/index.ts";
import { foldersOf, PaneHead } from "../../../src/modules/split/strip.ts";
import { lettersOf } from "../../../src/ui/parts/icon-row/icon-row.ts";

const root: ExplorerItem = { path: "/", children: [
  ...["Reports 10", "Reports 9", "Species", "stations", "Agents only"].map(path => ({ path, children: [] })), { path: "Loose note.md" },
] };
const pane = (section: "human" | "agent", ...folders: (readonly [string, string])[]): PaneConfig => ({
  id: "middle", name: { zh: "资料", en: "Files" }, section, order: 0, hidden: false, catchAll: true, folders: folders.map(([path, icon]) => ({ path, icon })),
});
const listed = (_: string, { path }: ExplorerItem) => path !== "Agents only";
const shown = (config: PaneConfig, ...others: PaneConfig[]) => foldersOf(config, [config, ...others], root, listed).map(({ id, icon }) => icon ? `${id}=${icon}` : id);

test("the row begins with the pane's own folders in their order, then come those that nobody has assigned, by name", { tags: ["split.folder-switcher"] }, () => {
  assert.deepEqual(shown(pane("human", ["Stations", "map-pin"], ["Gone", "archive"], ["Species/Waders", "bird"])), ["stations=map-pin", "Species=bird", "Reports 9", "Reports 10"]);
  assert.deepEqual(shown(pane("agent", ["Species", "folder"])), ["Species"]);
  assert.deepEqual(shown(pane("agent")), []);
  assert.deepEqual(shown(pane("human"), pane("human", ["Species", "bird"])), ["Reports 9", "Reports 10", "Species=bird", "stations"], "a folder of a pane that is hidden here keeps its icon");
});

test("on a phone every folder is available by name through one menu, including folders without a sign", { tags: ["split.folder-switcher"] }, async t => {
  const env = domHost();
  t.after(() => env.dispose());
  const original = Object.getOwnPropertyDescriptor(globalThis, "CSS");
  Object.defineProperty(globalThis, "CSS", { configurable: true, value: env.win.CSS });
  t.after(() => { if (original) Object.defineProperty(globalThis, "CSS", original); else Reflect.deleteProperty(globalThis, "CSS"); });
  const folders = foldersOf(pane("human"), [], root, listed);
  const doc = env.win.document, head = doc.body.appendChild(doc.createElement("div"));
  const picked: (string | null)[] = [];
  const view = mount({ ...env.host, hands: state({ form: "phone", keyboard: "screen" } as const) }, head, () => h(PaneHead, {
    name: ["资料", "Files"], shows: { open: true, folders, scope: "Species", bare: false },
    options: [], onFold: () => {}, onScope: folder => picked.push(folder),
  }));
  t.after(() => view.end());
  const click = async (selector: string) => {
    const button = doc.querySelector<HTMLElement>(selector);
    assert.ok(button, selector);
    button.click();
    await Promise.resolve();
    env.flushFrames();
  };
  assert.equal(head.querySelectorAll("[data-choice]").length, 0);
  await click(".orbit-unfolding-action");
  await click('[data-line="scope"]');
  await click('[data-line="Species"]');
  assert.deepEqual(picked, [null]);
});

test("a folder without a chosen icon is told apart by the first letters of its name", { tags: ["split.folder-switcher"] }, () => {
  assert.deepEqual(["Projects", "People", "02 Areas", "Q4", "产品与研发", "A计划", "🌱 Garden", "7", " x "].map(lettersOf), ["Pr", "Pe", "02", "Q4", "产", "A", "🌱", "7", "x"]);
});

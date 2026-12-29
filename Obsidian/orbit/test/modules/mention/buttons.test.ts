import assert from "node:assert/strict";
import { test } from "node:test";
import type { NoteMark, NoteMarkHost } from "../../../src/contracts/editor.ts";
import type { Address } from "../../../src/contracts/mention.ts";
import { buttons } from "../../../src/modules/mention/buttons.ts";
import { Names } from "../../../src/modules/mention/names.ts";
import { state } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";

const pal = { to: "agent", person: "me", agent: "abc" } as const;
const roster = () => state(new Names([{ address: pal, names: ["Pal"] }], false));

test("reading view and finished fields open only real names and Orbit addresses; nested markup stays intact", { tags: ["mention.name-button"] }, () => {
  const { win, dispose } = domHost(), root = win.document.createElement("div"), opened: Address[] = [];
  try {
    const marks = buttons(roster(), target => opened.push(target));
    for (const tag of ["pre", "code", "a", "button", "mjx-container", ".math", ".mjx-container", ".frontmatter", "strong"]) {
      const el = win.document.createElement(tag.startsWith(".") ? "span" : tag);
      if (tag.startsWith(".")) el.className = tag.slice(1);
      el.textContent = "@Pal @Bob @everyone";
      root.appendChild(el);
    }
    const link = win.document.createElement("a");
    link.setAttribute("href", "obsidian://orbit?agent=me%2Fabc");
    link.textContent = "@Wrong";
    root.appendChild(link);
    marks.rendered(root);
    marks.rendered(root);
    const found = [...root.querySelectorAll<HTMLElement>(".orbit-mention-name")];
    assert.deepEqual(found.map(el => el.textContent), ["@Pal", "@Pal"]);
    assert.equal(found[0]?.parentElement?.tagName, "STRONG");
    assert.equal(opened.length, 0);
    for (const el of found) el.dispatchEvent(new win.Event("click", { bubbles: true }));
    assert.deepEqual(opened, [pal, pal]);
  } finally { dispose(); }
});

test("a finished comment names the owner and agent, not the braced spelling or internal ID", { tags: ["mention.name-button"] }, () => {
  const { win, dispose } = domHost();
  try {
    const target = { to: "agent", person: "p1", agent: "alphaino" } as const;
    const names = new Names([{ address: target, names: ["AlphainO", "alphaino"] },
      { address: { to: "person", person: "p1" }, names: ["Alice"] }], true);
    const root = win.document.createElement("p");
    root.textContent = "Please @{Alice@alphaino} read this.";
    buttons(state(names), () => {}).rendered(root);
    assert.equal(root.textContent, "Please @Alice/AlphainO read this.");
  } finally { dispose(); }
});

for (const mode of ["live", "source"] as const) test(mode + " marks track edits and renames, skipping code, math, links and properties", { tags: ["mention.name-button"] }, () => {
  let text = "---\ntitle: @Pal\n---\n\n@Pal `@Pal` $@Pal$ [@Pal](here)", current: readonly NoteMark[] = [], change: () => void = () => {};
  const names = roster(), opened: Address[] = [], marks = buttons(names, target => opened.push(target));
  const host = {
    mode, get length() { return text.length; }, version: Symbol(), slice: (a: number, b: number) => text.slice(a, b),
    set(next: NoteMark[]) { current = next; return true; },
    onChange(fn: () => void) { change = fn; return () => { change = () => {}; }; },
  } as unknown as NoteMarkHost;
  const stop = marks.watch(host);
  assert.deepEqual(current.map(m => m.from), [text.indexOf("@Pal `")]);
  marks.onClick({ mark: current[0]!, event: new Event("click") });
  assert.deepEqual(opened, [pal]);
  text += "\n\n@Pal";
  change();
  assert.equal(current.length, 2);
  names.value = new Names([], false);
  assert.equal(current.length, 0);
  stop();
});

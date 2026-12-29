import assert from "node:assert/strict";
import { test } from "node:test";
import { cardModule, openMenu, updateCard } from "../../../src/contracts/card.ts";
import { bindWidth, draggedWidth } from "../../../src/modules/card/width.ts";
import { actions, widths } from "../../../src/modules/card/menu.ts";
import type { Screens, StandPlace } from "../../../src/ui/host.ts";
import { state, type From } from "../../../src/ui/index.ts";
import type { Stay } from "../../../src/kernel/index.ts";
import { domHost } from "../../ui/dom-host.ts";

test("a card ignores a tremor, grows on both sides in the centre and never exceeds the text", { tags: ["card.width"] }, () => {
  assert.equal(draggedWidth(450, 2, 600, 240, false, false), null);
  assert.equal(draggedWidth(450, 3, 600, 240, false, false), 453);
  assert.equal(draggedWidth(450, -20, 600, 240, true, true), 490);
  assert.equal(draggedWidth(450, 120, 510, 240, false, true), 510);
  assert.equal(draggedWidth(300, -120, 510, 240, false, false), 240);
});

test("menu and switch commands act on the link under the caret", { tags: ["card.menu"] }, () => {
  const commands = cardModule.gives.filter(gift => gift.kind === "command").map(gift => gift.id);
  assert.ok(commands.includes(openMenu.id));
  assert.ok(commands.includes("card.toggle"));
});

test("a menu keeps the original fragment, checks the exact resize, and uses the current line at press", { tags: ["card.menu", "card.width"] }, () => {
  const url = "https://example.org/path#section", calls: unknown[] = [];
  let line: number | null = 7;
  const place: StandPlace = {
    link: { to: url, isNote: false, title: "card", label: "Guide" }, path: "Read.md",
    in: "reading", room: state(510), isEdited: state(false), line: () => line,
  };
  const stay = {
    setting: () => false,
    may: (_: unknown, input: { width?: number }) => ({ yes: input.width !== 510 }),
    call: (op: typeof updateCard, input: unknown) => { calls.push([op.id, input]); },
  } as unknown as Stay;
  const ui = { lines: () => [], pressed: () => undefined } as unknown as Screens;
  const shown = () => actions(ui, stay, place, 450, 240, 450, () => {});
  const sizes = () => widths(stay, place, 450, 240, 450);
  assert.deepEqual(shown().map(row => row.id), ["card.plain", "card.width", "card.renew", "card.always", "card.copy", "card.open"]);
  assert.deepEqual(sizes().map(row => row.id), ["card.narrower", "card.default"]);
  const narrower = sizes()[0]!;
  line = 11;
  narrower.onPress({} as From);
  line = null;
  narrower.onPress({} as From);
  assert.ok(!shown().some(row => row.id === "card.plain" || row.id === "card.width"));
  shown().find(row => row.id === "card.copy")!.onPress({} as From);
  assert.deepEqual(calls, [[updateCard.id, { path: "Read.md", line: 11, url, width: 370 }], ["card.copy-link", { url }]]);
});

test("a drag previews before committing once; Escape and teardown leave the note alone", { tags: ["card.width"] }, t => {
  const env = domHost(), box = env.win.document.createElement("div");
  t.after(env.dispose);
  env.win.document.body.append(box);
  box.style.setProperty("--orbit-card-width", "450px");
  Object.defineProperty(box, "clientWidth", { value: 450 });
  const commits: (number | null)[] = [];
  bindWidth(box, env.life, { centered: false, tablet: false, minimum: 240, room: () => 600, save: width => commits.push(width) });
  const end = box.querySelector<HTMLElement>(".orbit-card-edge-end")!;
  const move = (type: string, x: number) => {
    const event = new env.win.MouseEvent(type, { clientX: x, bubbles: true, cancelable: true });
    (type === "pointerdown" ? end : env.win).dispatchEvent(event);
  };
  move("pointerdown", 450);
  move("pointermove", 480);
  assert.equal(box.style.getPropertyValue("--orbit-card-width"), "480px");
  env.win.dispatchEvent(new env.win.KeyboardEvent("keydown", { key: "Escape" }));
  move("pointerup", 480);
  assert.deepEqual(commits, []);
  assert.equal(box.style.getPropertyValue("--orbit-card-width"), "450px");
  move("pointerdown", 450);
  move("pointermove", 500);
  move("pointerup", 500);
  end.dispatchEvent(new env.win.MouseEvent("dblclick", { bubbles: true }));
  assert.deepEqual(commits, [500, null]);
  move("pointerdown", 450);
  env.life.end();
  move("pointerup", 500);
  assert.deepEqual(commits, [500, null]);
});

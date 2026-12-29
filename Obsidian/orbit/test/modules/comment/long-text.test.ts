import assert from "node:assert/strict";
import { test } from "node:test";
import { addPassage, commentModule, createComment, replyTo } from "../../../src/contracts/comment.ts";
import type { FieldsService } from "../../../src/contracts/editor.ts";
import type { Key, Module } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { selectionsFor } from "../../../src/modules/comment/selections.ts";
import { drawWindow, type Around, type WindowInput } from "../../../src/modules/comment/window/index.ts";
import { foldCommentText, foldQuote, passageView } from "../../../src/modules/comment/window/standing.ts";
import { state } from "../../../src/ui/component.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { taskModules } from "../task/fixture.ts";
import { anchorStand, engine, NOTE, read, SINCE } from "./anchor-stand.ts";

async function settle(world: World, dom: ReturnType<typeof domHost>) {
  for (let i = 0; i < 8; i += 1) {
    await world.run();
    dom.flushFrames();
    await new Promise(done => setImmediate(done));
  }
  dom.flushFrames();
}

function makeFakeFields(): FieldsService {
  return (() => ({
    field: () => { throw new Error("unexpected"); },
    composer: (el: HTMLElement) => {
      const box = el.ownerDocument.createElement("div");
      const area = el.ownerDocument.createElement("textarea");
      box.appendChild(area);
      el.appendChild(box);
      return {
        field: { focus: () => {}, text: () => area.value, set: (v: string) => { area.value = v; } },
        get state() { return area.value ? "editing" : "empty"; },
        unload: () => box.remove(),
      } as any;
    },
    text: () => { throw new Error("unexpected"); },
    show: (el: HTMLElement, { text }: { readonly text: string }) => {
      el.textContent = text;
      return { unload() {}, async update() {} };
    },
  })) as unknown as FieldsService;
}

test("comment.long-text folds and expands long comment bodies and contextual passage quotes in place without losing the thread", { tags: ["comment.long-text"] }, async () => {
  const shortQuote = foldQuote("Short harbour passage.");
  assert.equal(shortQuote.full, undefined);
  assert.equal(shortQuote.text, "Short harbour passage.");

  const longQuoteRaw = "Paragraph one describes the north breakwater repairs and every stone course placed in winter.\nParagraph two covers the tidal gauge calibration across all six moorings.\nParagraph three lists the lantern bearings for entering safely at night.\nParagraph four ends with the final harbourmaster approval stamp.";
  const foldedQ = foldQuote(longQuoteRaw);
  assert.ok(foldedQ.full, "long contextual quote carries full text for expansion");
  assert.ok(!foldedQ.text.includes("harbourmaster approval stamp"), "folded quote omits tail");
  assert.ok(foldedQ.full.includes("harbourmaster approval stamp"), "full quote preserves tail");

  const pv = passageView("anchor:1", longQuoteRaw, undefined, {});
  assert.equal(pv.full, foldedQ.full);

  assert.equal(foldCommentText("Brief note."), null);
  const longComment = Array.from({ length: 10 }, (_, i) => `Line ${i + 1}: detailed harbour engineering checklist item for berth inspection and winter refit.`).join("\n");
  const foldedBody = foldCommentText(longComment);
  assert.ok(foldedBody && !foldedBody.includes("Line 10:"), "long comment body folds after threshold");

  const dom = domHost();
  const longEngine = {
    ...engine,
    async read(at: string, since: string, span?: { readonly from: number; readonly to: number }) {
      const file = at.split("/")[0] as Key<"file">;
      return { file, read: { ...read(longQuoteRaw, span?.from ?? 0), place: `${file}/p/abc` } };
    },
  };
  const commentMod: Module = { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared", nameOf: () => "Harbour", anchors: () => longEngine }) }) };
  const world = new World(410), device = new Device(world, [...taskModules.filter(m => m.of.id !== "anchor"), anchorStand, commentMod], "me");
  await device.open();
  await world.finish(device.orbit.part("comment").start());

  const { out: { thread } } = await world.finish(device.orbit.me.call(createComment, { on: { item: NOTE }, text: longComment }));
  await world.finish(device.orbit.me.call(replyTo, { thread, text: "Short follow-up reply stays visible." }));
  const { out: { anchors: [anchorKey] } } = await world.finish(device.orbit.me.call(addPassage, {
    thread,
    on: { passages: [{ at: NOTE, since: SINCE, span: { from: 0, to: longQuoteRaw.length } }] },
  }));

  const root = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(root);
  const controller = new AbortController();
  const stay = device.orbit.stay(device.orbit.me, controller.signal);
  const around: Around = {
    host: dom.host,
    fields: makeFakeFields(),
    picks: selectionsFor(dom.host.keep, stay, () => "shared", (a, b) => a === b),
    asker: state(null),
    fileOf: async () => NOTE,
    about: on => on === NOTE ? { name: "Harbour", path: "Harbour.md", key: NOTE, keys: [NOTE], scope: "shared" } : null,
    privacy: () => "shared",
    same: (a, b) => a === b,
    device: device.orbit.store.device,
    trash: { comments: () => [] },
    passages: { watch: (_, show) => { show([{ thread, anchor: anchorKey!, nth: 0, of: 1, resolved: false, shown: { standing: { is: "found" }, now: { is: "here" }, span: { from: 0, to: 10 }, version: SINCE } as any }]); return () => {}; } },
    choose: async () => {},
    show: async () => {},
    snapshot: async () => null,
    versionOf: async () => SINCE,
    release: () => {},
  };
  const screen = { el: root, signal: controller.signal, host: dom.host, input: { on: NOTE, thread } satisfies WindowInput, title: () => {}, close: () => {}, pressed: () => device.orbit.press() } as any;
  drawWindow(around)(screen, stay);
  await settle(world, dom);

  assert.ok(root.textContent?.includes("Short follow-up reply stays visible."), "surrounding discussion is present");
  assert.ok(!root.textContent?.includes("Line 10:"), "long rendered comment body starts collapsed");
  assert.ok(!root.textContent?.includes("harbourmaster approval stamp"), "long passage quote starts collapsed");

  const showMoreBtn = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Show more");
  assert.ok(showMoreBtn, "Show more button is rendered for long comment body");
  showMoreBtn.click();
  await settle(world, dom);
  assert.ok(root.textContent?.includes("Line 10:"), "Show more reveals full comment body in place");
  assert.ok(root.textContent?.includes("Short follow-up reply stays visible."), "surrounding discussion stays intact");

  const showLessBtn = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Show less");
  assert.ok(showLessBtn, "Show less button is shown when body is expanded");
  showLessBtn.click();
  await settle(world, dom);
  assert.ok(!root.textContent?.includes("Line 10:"), "Show less collapses long body again");

  const expandQuoteBtn = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Expand full text");
  assert.ok(expandQuoteBtn, "Expand full text button is rendered for long passage quote");
  expandQuoteBtn.click();
  await settle(world, dom);
  assert.ok(root.textContent?.includes("harbourmaster approval stamp"), "Expand full text reveals full contextual quote in place");

  const collapseQuoteBtn = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Collapse quote");
  assert.ok(collapseQuoteBtn, "Collapse quote button is shown when quote is expanded");
  collapseQuoteBtn.click();
  await settle(world, dom);
  assert.ok(!root.textContent?.includes("harbourmaster approval stamp"), "Collapse quote folds passage quote again");

  controller.abort();
  root.remove();
  dom.dispose();
});

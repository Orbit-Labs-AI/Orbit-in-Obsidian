import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { signal } from "@preact/signals";
import type { FieldHandle, FieldOptions, FieldsService } from "../../src/contracts/editor.ts";
import { mount } from "../../src/ui/mount.ts";
import { h, state } from "../../src/ui/component.ts";
import { WritingField } from "../../src/ui/parts/writing-field/writing-field.ts";
import { domHost } from "./dom-host.ts";

function stand(t: TestContext) {
  const env = domHost(), { document } = env.win, root = document.createElement("div");
  document.body.append(root);
  t.after(env.dispose);
  const made: { options: FieldOptions; handle: FieldHandle; box: HTMLElement; ended: boolean; write(text: string): void }[] = [];
  const service: FieldsService = life => ({
    field(parent, options) {
      const el = document.createElement("div"), box = document.createElement("div");
      box.setAttribute("contenteditable", "true");
      box.tabIndex = 0;
      el.append(box);
      parent.append(el);
      let text = options.text ?? "";
      const handle: FieldHandle = {
        el, get text() { return text; }, set text(next) { text = next; }, get empty() { return !text; }, composing: false, locked: false, kind: "native", unload() {}, focus() { box.focus(); }, insert() {},
      };
      const one = { options, handle, box, ended: false, write(next: string) { box.dispatchEvent(new env.win.Event("beforeinput", { bubbles: true })); text = next; options.onInput?.(); } };
      life.own(() => { one.ended = true; });
      made.push(one);
      return handle;
    },
    composer() { throw new Error("unused"); }, text() { throw new Error("unused"); }, show() { throw new Error("unused"); },
  });
  return { ...env, root, made, writing: signal<FieldsService | null>(service) };
}
const settled = () => new Promise(resolve => setImmediate(resolve));

test("where sentences are written stands the field of a note, and its words are the value of the form", { tags: ["editor.live-field"] }, async t => {
  const { host, root, made, writing } = stand(t), value = state("Before");
  const shown = mount({ ...host, writing }, root, () => h(WritingField, { label: ["说明", "Reason"], value, first: true, placeholder: ["写一句", "Write a line"], path: "Notes/A.md" }));
  assert.equal(made.length, 1);
  const [field] = made;
  assert.deepEqual([field!.options.text, field!.options.label, field!.options.shape, field!.options.enter, field!.options.hint, field!.options.note], ["Before", "Reason", "short", "line", "Write a line", "Notes/A.md"]);
  assert.equal(field!.options.onSubmit, undefined, "Mod+Enter is left to the dialog");
  assert.equal(field!.box.dataset["first"], "", "a dialog finds where writing begins");
  field!.write("**Two** lines\nwith [[A link]]");
  assert.equal(value.value, "**Two** lines\nwith [[A link]]");
  value.value = "";
  await settled();
  assert.equal(field!.handle.text, "", "what the form empties is empty in the field");
  assert.equal(made.length, 1, "typing never makes another field");
  shown.end();
  assert.equal(field!.ended, true);
});

test("a problem and a lock are told at the text itself", { tags: ["editor.live-field"] }, async t => {
  const { host, root, made, writing } = stand(t), problem = state(false);
  mount({ ...host, writing }, root, () => h(WritingField, { label: ["说明", "Reason"], value: state(""), ...problem.value && { problem: ["请写下原因", "Write a reason"] as const, locked: ["已结束", "It has ended"] as const } }));
  assert.equal(made[0]!.box.hasAttribute("aria-invalid"), false);
  problem.value = true;
  await settled();
  const by = made[0]!.box.getAttribute("aria-describedby")!.split(" ").map(id => root.ownerDocument.getElementById(id)?.textContent);
  assert.deepEqual([made[0]!.box.getAttribute("aria-invalid"), by, made[0]!.handle.locked], ["true", ["It has ended", "Write a reason"], true]);
});

test("a field that stores by itself does so on its key with the act of the person", { tags: ["editor.live-field"] }, async t => {
  const { host, root, made, writing } = stand(t), value = state("Old"), stored: [string, string | undefined][] = [];
  mount({ ...host, writing }, root, () => h(WritingField, { label: ["说明", "Reason"], value, lines: "one", onCommit: (text: string, event: Event | undefined) => { stored.push([text, event?.type]); } }));
  assert.equal(made[0]!.options.shape, "line");
  made[0]!.write("New");
  assert.deepEqual(stored, [], "typing alone stores nothing");
  made[0]!.box.dispatchEvent(new root.ownerDocument.defaultView!.Event("keydown", { bubbles: true }));
  made[0]!.options.onSubmit!();
  await settled();
  assert.deepEqual(stored, [["New", "keydown"]]);
  assert.equal(value.value, "New");
});

test("while the editor is off one still writes several lines", { tags: ["editor.live-field-fallback"] }, t => {
  const { host, root, win } = stand(t), value = state("One");
  mount(host, root, () => h(WritingField, { label: ["说明", "Reason"], value }));
  const area = root.querySelector("textarea")!;
  assert.equal(area.value, "One");
  assert.equal(root.querySelector("label")!.htmlFor, area.id);
  area.value = "One\nTwo";
  area.dispatchEvent(new win.Event("input", { bubbles: true }));
  assert.equal(value.value, "One\nTwo");
});

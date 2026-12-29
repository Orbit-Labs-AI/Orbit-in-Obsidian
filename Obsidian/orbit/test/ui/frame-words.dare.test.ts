import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import { signal } from "@preact/signals";
import { h } from "../../src/ui/component.ts";
import { Draft, type Keep } from "../../src/ui/draft.ts";
import { mount } from "../../src/ui/mount.ts";
import { Button } from "../../src/ui/parts/button/button.ts";
import { openDialog, type Form } from "../../src/ui/parts/dialog/matter.ts";
import { SettingListEditor } from "../../src/ui/settings-row/index.ts";
import { Writer } from "../../src/ui/writer.ts";
import { domHost } from "./dom-host.ts";
import { fakeClock, fakeKeep } from "./fakes.ts";

const turn = () => new Promise<void>(resolve => queueMicrotask(resolve));

function slowDevice() {
  const durable = fakeKeep(), writes: string[] = [];
  const waiting: Array<() => void> = [];
  const keep = {
    read: durable.read,
    write(key: string, value: unknown) {
      const copy = structuredClone(value);
      writes.push(JSON.stringify(copy));
      return new Promise<boolean>(resolve => waiting.push(() => resolve(durable.write(key, copy))));
    },
  };
  return {
    keep: keep as unknown as Keep, durable, writes, waiting,
    async answer() {
      const next = waiting.shift();
      assert.ok(next, "a write has reached the device");
      next();
      await turn();
      await turn();
    },
  };
}

function windowOf(t: TestContext) {
  const env = domHost();
  t.after(() => env.dispose());
  return env;
}

function editor(env: ReturnType<typeof domHost>) {
  let form!: Form<{ title: string; token: string }>;
  const owner = env.life.child();
  const layer = openDialog(env.ground, owner, {
    key: "account:home", title: ["账号", "Account"], secret: ["token"], start: { title: "", token: "" },
    draw(current) {
      form = current;
      return h(Button, { label: ["查看", "View"], onPress() {} });
    },
    save: { label: ["保存", "Save"], run: async () => {} },
  });
  assert.ok(layer?.open);
  return { layer, form, owner };
}

describe("what survives the end of a field", () => {
  it("the first key is on its way without a timer; after an answer only the latest edit follows", async () => {
    const clock = fakeClock(), disk = slowDevice(), start = { body: "" };
    const draft = new Draft("decision:option", start, disk.keep, clock);
    draft.fields.body.value = "一";
    assert.equal(disk.writes.length, 1);
    draft.fields.body.value = "一条";
    draft.fields.body.value = "一条建议";
    clock.pass(1000);
    assert.equal(disk.waiting.length, 1);
    await disk.answer();
    assert.equal(new Draft("decision:option", start, disk.durable, fakeClock()).values.peek().body, "一");
    assert.equal(disk.waiting.length, 1);
    await disk.answer();
    assert.equal(new Draft("decision:option", start, disk.durable, fakeClock()).values.peek().body, "一条建议");
    assert.equal(disk.writes.length, 2);
  });

  it("a zero-delay restart and a restart a second later keep different words on each device", async () => {
    const start = { name: "Published" }, devices = [fakeKeep(), fakeKeep()];
    for (const [index, keep] of devices.entries()) {
      const clock = fakeClock(), draft = new Draft("task:one", start, keep, clock);
      draft.fields.name.value = index ? "Second draft" : "First draft";
      clock.pass(index * 1000);
      await turn();
    }
    assert.deepEqual(devices.map(keep => new Draft("task:one", start, keep, fakeClock()).values.peek().name),
      ["First draft", "Second draft"]);
    assert.equal(start.name, "Published");
  });

  it("a Chinese composition is a durable draft, not a change to publish, even if the field's owner disappears", async () => {
    const keep = fakeKeep(), clock = fakeClock(), owner = {}, sent: string[] = [];
    const open = () => Writer.open(signal("原文"), { may: () => true, left() {}, save: text => { sent.push(text); } }, keep, clock);
    const writer = open();
    writer.compose(owner);
    writer.type("原文草gao", 0, owner);
    await turn();
    assert.equal(open().words.peek(), "原文草gao");
    writer.close(owner);
    await turn();
    clock.pass(1000);
    assert.deepEqual(sent, []);
    assert.equal(open().words.peek(), "原文草gao");
  });

  it("closing a new list entry before disk acknowledgement never tells the person it was kept", async t => {
    const env = windowOf(t), disk = slowDevice(), entry = signal(""), added: string[] = [];
    const place = env.dom.document.createElement("div");
    env.dom.document.body.appendChild(place);
    const field = mount(env.host, place, () => h(SettingListEditor, {
      label: ["目录", "Folders"], items: [], entry, keep: disk.keep, onRemove() {},
      onAdd: async value => { added.push(value); return true; },
    }));
    const input = place.querySelector<HTMLInputElement>("input");
    assert.ok(input);
    input.value = "新目录";
    input.dispatchEvent(new env.win.Event("input", { bubbles: true }));
    env.clock.pass(3);
    await turn();
    assert.equal(disk.waiting.length, 1);
    assert.equal(disk.durable.size, 0);
    const saysKept = /\bis kept\b|\bhas been saved\b|\bsaved on this device\b/i;
    assert.doesNotMatch(env.dom.document.body.textContent ?? "", saysKept);
    env.win.dispatchEvent(new env.win.Event("pagehide"));
    field.end();
    await turn();
    env.flushFrames();
    assert.deepEqual(added, []);
    assert.doesNotMatch(env.dom.document.body.textContent ?? "", saysKept);
    await disk.answer();
    assert.equal(disk.durable.size, 1);
  });

  it("a pending save cannot erase the newer words typed after the window is reopened", async () => {
    const keep = fakeKeep(), clock = fakeClock(), start = { name: "Old" };
    const first = new Draft("task:reopen", start, keep, clock);
    first.fields.name.value = "Sent";
    const saved = Promise.withResolvers<void>();
    const sending = first.save(() => saved.promise);
    const again = new Draft("task:reopen", start, keep, clock);
    again.fields.name.value = "Next";
    await turn();
    saved.resolve();
    await sending;
    assert.equal(new Draft("task:reopen", { name: "Sent" }, keep, fakeClock()).values.peek().name, "Next");
  });

  it("when a full device refuses a dialog draft, Escape leaves the words and other drafts intact", async t => {
    const env = windowOf(t);
    env.keep.write("draft:other", { safe: "other draft" });
    env.keep.full = true;
    const { form, layer } = editor(env);
    form.fields.title.value = "not on disk";
    await turn();
    env.pressKey("Escape");
    env.flushFrames();
    assert.ok(layer.open);
    assert.equal(form.fields.title.value, "not on disk");
    assert.deepEqual(env.keep.read("draft:other"), { safe: "other draft" });
    assert.doesNotMatch(env.dom.document.body.textContent ?? "", /what you typed is kept/i);
  });

  it("not one write contains a secret, and Escape asks before it abandons one", async t => {
    const env = windowOf(t), writes: string[] = [];
    const original = env.keep.write.bind(env.keep);
    t.mock.method(env.keep, "write", (key: string, body: unknown) => {
      writes.push(JSON.stringify([key, body]));
      return original(key, body);
    });
    const { form, layer } = editor(env);
    form.fields.token.value = "not-for-the-device";
    form.fields.title.value = "personal profile";
    await turn();
    env.clock.pass(1000);
    env.pressKey("Escape");
    await turn();
    env.flushFrames();
    assert.ok(writes.some(value => value.includes("personal profile")));
    assert.doesNotMatch(writes.join("\n"), /not-for-the-device/);
    assert.doesNotMatch(env.dom.document.body.textContent ?? "", /not-for-the-device/);
    assert.ok(layer.open);
  });

  it("if the owner goes before the device answers, the last edit is still written after the first", async t => {
    const env = windowOf(t), disk = slowDevice();
    Object.assign(env.host, { keep: disk.keep });
    const { form, owner } = editor(env);
    form.fields.title.value = "before";
    form.fields.title.value = "after";
    owner.end();
    assert.equal(disk.waiting.length, 1);
    await disk.answer();
    await disk.answer();
    const restored = new Draft("account:home", { title: "", token: "" }, disk.durable, fakeClock());
    assert.equal(restored.values.peek().title, "after");
  });
});

import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import { signal } from "@preact/signals";
import { h } from "../../src/ui/component.ts";
import type { DraftKey, DraftRecord, EditorDraftPort } from "../../src/contracts/editor.ts";
import { Draft } from "../../src/ui/draft.ts";
import { DeviceWords, keepWords } from "../../src/ui/unsent.ts";
import { mount } from "../../src/ui/mount.ts";
import { Button } from "../../src/ui/parts/button/button.ts";
import { openDialog, type Form } from "../../src/ui/parts/dialog/matter.ts";
import { SettingListEditor } from "../../src/ui/settings-row/index.ts";
import { Writer } from "../../src/ui/writer.ts";
import { domHost } from "./dom-host.ts";
import { fakeClock, fakeKeep } from "./fakes.ts";

const turn = () => new Promise<void>(resolve => queueMicrotask(resolve));

const dialogKey: DraftKey = ["ui", "dialog", "account:home"];
const listKey: DraftKey = ["config", "shared.folders", "alice"];

async function slowDevice(key: DraftKey = dialogKey) {
  const durable = new Map<string, DraftRecord>(), writes: string[] = [], waiting: Array<(error?: Error) => void> = [];
  const port: EditorDraftPort = {
    list: async () => [...durable.values()],
    get: async id => durable.get(JSON.stringify(id)),
    put(record, options) {
      assert.equal(options?.replace, false);
      writes.push(JSON.stringify(record));
      return new Promise<void>((resolve, reject) => waiting.push(error => {
        if (error) { reject(error); return; }
        durable.set(JSON.stringify(record.key), structuredClone(record));
        resolve();
      }));
    },
    async delete(id) { durable.delete(JSON.stringify(id)); },
  };
  const device = async () => {
    const unsent = new DeviceWords(port, fakeClock());
    await unsent.ready;
    return { unsent, keep: keepWords({ unsent, keep: fakeKeep() }, key, { dialog: key === dialogKey }) };
  };
  return {
    ...await device(), durable, writes, waiting, restart: async () => (await device()).keep,
    async answer(error?: Error) {
      const next = waiting.shift();
      assert.ok(next, "a write has reached the device");
      next(error);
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

async function discardAndClose(env: ReturnType<typeof domHost>) {
  const questions = () => env.dom.document.querySelectorAll('[role="alertdialog"]');
  assert.equal(questions().length, 1);
  const discard = [...questions()[0]!.querySelectorAll("button")].find(button => button.textContent?.includes("Discard and close")) as HTMLButtonElement | undefined;
  assert.ok(discard);
  discard.click();
  await turn();
  env.flushFrames();
  assert.equal(questions().length, 0);
}

describe("what survives the end of a field", () => {
  it("kept drafts: deleting a refused draft clears the retry as well as the words", async () => {
    const disk = await slowDevice();
    const draft = new Draft("account:home", { title: "" }, disk.keep, fakeClock());
    draft.fields.title.value = "before";
    await disk.answer();
    draft.fields.title.value = "refused";
    await disk.answer(new Error("full"));
    assert.equal(draft.receipt!.state.peek(), "failed");
    disk.durable.delete(JSON.stringify(dialogKey));
    disk.unsent.forget(dialogKey);
    const visible = disk.unsent.read(dialogKey)?.text;
    const closing = disk.unsent.flush();
    await turn();
    if (disk.waiting.length) await disk.answer();
    await closing;
    assert.equal(visible, undefined);
    assert.equal(disk.durable.size, 0);
    assert.equal(disk.writes.length, 2);
    assert.equal(draft.receipt!.state.peek(), "kept");
  });

  it("kept drafts: a refusal is reported only after the other draft reaches disk", async () => {
    const disk = await slowDevice();
    const a = new Draft("account:home", { title: "" }, disk.keep, fakeClock());
    const other = keepWords({ unsent: disk.unsent, keep: fakeKeep() }, listKey);
    const b = new Draft("list", { value: "" }, other, fakeClock());
    a.fields.title.value = "refused";
    b.fields.value.value = "safe";
    let finished = false;
    const closing = disk.unsent.flush().catch(error => { finished = true; return error; });
    await turn();
    const failure = new Error("full");
    await disk.answer(failure);
    await turn();
    const premature = finished;
    await disk.answer();
    assert.equal(await closing, failure);
    assert.equal(premature, false);
    assert.equal(disk.durable.get(JSON.stringify(listKey))?.text, "safe");
  });

  it("the first key is on its way without a timer; after an answer only the latest edit follows", async () => {
    const clock = fakeClock(), disk = await slowDevice(), start = { body: "" };
    const draft = new Draft("decision:option", start, disk.keep, clock);
    draft.fields.body.value = "一";
    assert.equal(disk.writes.length, 1);
    draft.fields.body.value = "一条";
    draft.fields.body.value = "一条建议";
    clock.pass(1000);
    assert.equal(disk.waiting.length, 1);
    await disk.answer();
    assert.equal(new Draft("decision:option", start, await disk.restart(), fakeClock()).values.peek().body, "一");
    assert.equal(disk.waiting.length, 1);
    await disk.answer();
    assert.equal(new Draft("decision:option", start, await disk.restart(), fakeClock()).values.peek().body, "一条建议");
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
    const disk = await slowDevice(listKey), clock = fakeClock(), owner = {}, sent: string[] = [];
    const open = (keep: typeof disk.keep) => Writer.open(signal("原文"), { may: () => true, left() {}, save: text => { sent.push(text); } }, keep, clock);
    const writer = open(disk.keep);
    writer.compose(owner);
    writer.type("原文草gao", 0, owner);
    await disk.answer();
    assert.equal(open(await disk.restart()).words.peek(), "原文草gao");
    writer.close(owner);
    await turn();
    clock.pass(1000);
    assert.deepEqual(sent, []);
    assert.equal(open(await disk.restart()).words.peek(), "原文草gao");
  });

  it("closing a new list entry before disk acknowledgement never tells the person it was kept", async t => {
    const env = windowOf(t), disk = await slowDevice(listKey), entry = signal(""), added: string[] = [];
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
    assert.equal(disk.keep.receipt?.state.peek(), "waiting");
    assert.equal((await disk.restart()).read("draft:plain"), null);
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
    assert.equal(disk.keep.receipt?.state.peek(), "kept");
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

  it("double Escape during a failed write asks once, and discarding clears the draft on reopen", async t => {
    const env = windowOf(t), disk = await slowDevice();
    Object.assign(env.host, { unsent: disk.unsent });
    const { form, layer } = editor(env);
    form.fields.title.value = "do not restore";
    await turn();
    env.pressKey("Escape");
    env.pressKey("Escape");
    await disk.answer(new Error("full"));
    await turn();
    env.flushFrames();
    assert.ok(layer.open);
    await discardAndClose(env);
    assert.equal(disk.waiting.length, 0);
    await disk.unsent.flush();
    assert.equal(layer.open, false);
    assert.equal(form.changed.peek(), false);
    assert.equal(editor(env).form.fields.title.value, "");
    assert.equal(disk.unsent.read(dialogKey), undefined);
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
    await discardAndClose(env);
    assert.equal(layer.open, false);
    assert.equal(form.changed.peek(), true);
    assert.equal(form.fields.token.value, "");
    assert.doesNotMatch(env.dom.document.body.textContent ?? "", /not-for-the-device/);
    const reopened = editor(env).form;
    assert.equal(reopened.fields.title.value, "personal profile");
    assert.equal(reopened.fields.token.value, "");
    assert.doesNotMatch(writes.join("\n"), /not-for-the-device/);
  });

  it("if the owner goes before the device answers, the last edit is still written after the first", async t => {
    const env = windowOf(t), disk = await slowDevice();
    Object.assign(env.host, { unsent: disk.unsent });
    const { form, owner } = editor(env);
    form.fields.title.value = "before";
    form.fields.title.value = "after";
    owner.end();
    assert.equal(disk.waiting.length, 1);
    await disk.answer();
    await disk.answer();
    const restored = new Draft("account:home", { title: "", token: "" }, await disk.restart(), fakeClock());
    assert.equal(restored.values.peek().title, "after");
  });

  it("excluding a previously saved field scrubs it from durable storage even without typing", async () => {
    const disk = await slowDevice();
    const saved = new Draft("account:home", { title: "", note: "" }, disk.keep, fakeClock());
    saved.fields.title.value = "old heading";
    await disk.answer();
    assert.equal(disk.durable.size, 1);
    const hiddenKeep = keepWords({ unsent: disk.unsent, keep: fakeKeep() }, dialogKey, { dialog: true, secret: ["title"] });
    const restricted = new Draft("account:home", { title: "", note: "" }, hiddenKeep, fakeClock());
    assert.equal(restricted.values.peek().title, "");
    await disk.unsent.flush();
    assert.equal(disk.durable.size, 0);
    const reopened = new Draft("account:home", { title: "", note: "" }, await disk.restart(), fakeClock());
    assert.equal(reopened.values.peek().title, "");
  });

  it("forgetting an acknowledged draft clears the in-memory cache without dropping an in-flight edit", async () => {
    const disk = await slowDevice();
    const first = new Draft("account:home", { title: "" }, disk.keep, fakeClock());
    first.fields.title.value = "settled heading";
    await disk.answer();
    await disk.durable.delete(JSON.stringify(dialogKey));
    disk.unsent.forget(dialogKey);
    assert.equal(disk.unsent.read(dialogKey), undefined);
    const second = new Draft("account:home", { title: "" }, disk.keep, fakeClock());
    second.fields.title.value = "in flight";
    disk.unsent.forget(dialogKey);
    assert.ok(disk.unsent.read(dialogKey)?.text.includes("in flight"));
    await disk.answer();
  });
});

// What somebody typed is there again after the web view was killed, in every field with a draft: node test/modules/editor/kill.app.check.ts [phone | tablet]
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { openOrbitApp } from "../../e2e/app.ts";
import { walk } from "../../e2e/hand.ts";
import { Touch } from "../../e2e/touch.ts";

export const appParts = ["phone", "tablet"] as const;
const form = appParts.find(name => name === (process.argv[2] ?? "phone"));
if (!form) throw new Error("Choose " + appParts.join(" or "));

const session = await openOrbitApp({ name: "editor-kill-" + form, deadlineMs: 195_000, seedFiles: { "Forms.md": "# Forms\n" } });
const hand = new Touch(session), cdp = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params);
const call = (who: "me" | "agent", name: string, input: object) => hand.run(async (who, name, input) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await (who === "me" ? orbit.me : orbit.as({ person: orbit.me.me, agent: { id: "AlphainO" } }, "agent")).call(orbit.named(name), input)).out;
}, who, name, input);

interface Place { readonly name: string; readonly module: string; readonly box: string; open(): Promise<void> }
const COMPOSER = form === "phone" ? ".orbit-dialog .orbit-composer .cm-content" : ":is(.orbit-dialog, .orbit-margin-card[data-open]) .orbit-composer .cm-content", INBOX = ".workspace-leaf-content[data-type='orbit-inbox.main']";
const REPLY_COMPOSER = ":is(.orbit-dialog, .orbit-margin-card[data-open]) .orbit-thread .orbit-composer .cm-content";
const note = async () => { await hand.run(async () => {
  const { app } = window as any, leaf = app.workspace.getLeaf(false);
  await leaf.openFile(app.vault.getAbstractFileByPath("Forms.md"));
  app.workspace.setActiveLeaf(leaf, { focus: true });
}); };
const shown = async (place: Pick<Place, "name" | "box">) => {
  await hand.until("the field of " + place.name, selector => !!document.querySelector(selector)?.getClientRects().length, place.box);
  await hand.run(selector => { document.querySelector<HTMLElement>(selector)!.focus(); }, place.box);
  await hand.until("the caret in " + place.name, selector => document.querySelector(selector)!.contains(document.activeElement), place.box);
  await hand.key("End", "End", 35, process.platform === "darwin" ? 4 : 2);
  if (process.platform === "darwin") await hand.key("ArrowDown", "ArrowDown", 40, 4);
};
const words = (place: Pick<Place, "box">) => hand.run(selector => {
  const copy = document.querySelector(selector)?.cloneNode(true) as HTMLElement | undefined;
  for (const hint of copy?.querySelectorAll(".cm-placeholder, .cm-widgetBuffer") ?? []) hint.remove();
  return copy?.textContent ?? null;
}, place.box);

let thread = "", task = "", asked = "";
const text = (shape: "line" | "long", name: string): Place => {
  const at = `.orbit-dialog .orbit-text[data-shape=${shape}]`, box = at + " .cm-content";
  return { name, module: "task", box, async open() {
    await call("me", "detail.open", { item: task });
    await hand.until(name + " stands there", selector => (document.querySelector(selector)?.getBoundingClientRect().height ?? 0) > 0, at);
    if (!await hand.run(selector => !!document.querySelector(selector), box)) {
      const { x, y } = await hand.run(selector => { const { left, top, width, height } = document.querySelector(selector)!.getBoundingClientRect(); return { x: left + width - 30, y: top + height / 2 }; }, at);
      await hand.click(x, y);
    }
    await shown({ name, box });
  } };
};
const title = text("line", "the title"), description = text("long", "the description");
const comment: Place = { name: "a comment", module: "comment", box: COMPOSER, async open() { await note(); await hand.command("comment.open-new"); await shown(this); } };
const reply: Place = { name: "a reply", module: "comment", box: REPLY_COMPOSER, async open() { await note(); await call("me", "comment.open", { thread }); await shown(this); } };
const answer: Place = {
  name: "an answer in the inbox", module: "comment", box: INBOX + " .orbit-composer .cm-content",
  async open() {
    await hand.command("inbox.open");
    const row = INBOX + " [role=row][data-id*='/']";
    await hand.until("the question", (selector, asked) => { const one = [...document.querySelectorAll<HTMLElement>(selector)].find(el => el.innerText.includes(asked)); one?.focus(); return !!one && document.activeElement === one; }, row, asked);
    await hand.key("r", "KeyR", 82);
    await shown(this);
  },
};
const places = [comment, reply, title, description, answer];

const dialogs = () => hand.run(() => document.querySelectorAll(".orbit-dialog").length);
const leave = async () => {
  for (let before; (before = await dialogs());) {
    await hand.reach("Close", () => [...document.querySelectorAll(".orbit-dialog")].at(-1)?.querySelector(".orbit-dialog-controls > button:last-of-type"));
    await hand.until("the dialog is closed", before => document.querySelectorAll(".orbit-dialog").length < before, before);
  }
};
const survives = async (place: Place, age: number, type: () => Promise<string>) => {
  await leave();
  await place.open();
  const before = await words(place) ?? "", added = await type(), typed = performance.now();
  assert.equal(await words(place), before + added, "the words never reached " + place.name);
  await hand.killAndReturn(typed, age);
  await place.open();
  const after = await words(place);
  if (after !== before + added) {
    await hand.picture(`lost-${place.name.replaceAll(" ", "-")}-${age}`);
    const drafts = (await call("me", "editor.list-drafts", {})).drafts.map((one: { key: string; preview: string }) => one.key + " " + one.preview);
    assert.fail(`${place.name}: "${after}" instead of "${before + added}"; drafts: ${JSON.stringify(drafts)}`);
  }
};
const nothingSent = async () => {
  assert.equal((await call("me", "task.get", { task })).fields.title, "Count the rings");
  assert.equal((await call("me", "task.get-description", { task })).text, "Every ring twice.");
  assert.equal(await hand.run(() => [...(window as any).app.plugins.plugins.orbit.running.orbit.store.table({ id: "comment.comments" }).all()].length), 2, "the comment and the question, nothing more");
};
/** Two edits as far apart as two keys of somebody who types fast. */
const twice = (n: number) => async () => { await hand.type(` first ${n}`); await delay(40); await hand.type(" 然后这些"); return ` first ${n} 然后这些`; };
const compose = (before: string, steps: readonly string[]) => async () => {
  await hand.type(before);
  for (const step of steps) await cdp("Input.imeSetComposition", { text: step, selectionStart: step.length, selectionEnd: step.length });
  return before + steps.at(-1);
};

const steps: [string, () => Promise<void>][] = [["the fields are Obsidian's own editor, and there is a task, a thread and a question", async () => {
  assert.equal((await call("me", "editor.status", {})).mode, "native");
  const { file } = await call("me", "document.ensure-key", { path: "Forms.md" });
  asked = "Shall I take the new form?";
  ({ thread } = await call("me", "comment.create", { on: { item: file }, text: "The old form is out of print." }));
  await call("agent", "comment.create", { on: { item: file }, text: asked });
  [task] = (await call("me", "task.create", { title: "Count the rings", description: "Every ring twice." })).tasks;
}]];
for (const [n, age] of (form === "phone" ? [0, 50, 300] : [0, 300]).entries()) for (const place of places) steps.push([`${place.name}, killed ${age} ms after the last of two edits`, () => survives(place, age, twice(n))]);
for (const age of [0, 300]) steps.push([`a Chinese word and an English one still being composed, killed after ${age} ms`, async () => {
  await survives(comment, age, compose(" 我们明天去", ["h", "ha", "hai", "hai'b", "hai'bian"]));
  await survives(comment, age, compose(" Buy ", ["m", "mi", "mil", "milk"]));
}]);
const refuse = (on: boolean) => hand.run(on => {
  const w = window as any;
  w.refused ??= (() => {
    const put = IDBObjectStore.prototype.put, state = { on, times: 0 };
    IDBObjectStore.prototype.put = function (value, key) {
      if (state.on && String(key).includes("device.editor.drafts")) { state.times++; throw new DOMException("refused for this walk", "DataCloneError"); }
      return put.call(this, value, key);
    };
    return state;
  })();
  w.refused.on = on;
  return w.refused.times as number;
}, on);
const afterRefusal = (box: string, then: () => Promise<unknown>) => async () => {
  await refuse(true);
  const added = await twice(9)();
  await hand.until("the field says that its words are only here", selector => /can’t be kept|无法保存/.test(document.querySelector<HTMLElement>(selector)?.closest<HTMLElement>(".orbit-composer")?.innerText ?? ""), box);
  assert.ok(await refuse(false) > 0, "the disk refused nothing");
  await then();
  return added;
};
steps.push(["words that the disk refused go when the app is put away, then killed", () => survives(reply, 50, afterRefusal(reply.box, () => hand.run(() => {
  Object.defineProperty(document, "hidden", { configurable: true, value: true });
  document.dispatchEvent(new Event("visibilitychange"));
})))]);
steps.push(["words that the disk refused go when the field is left, then killed", () => survives(comment, 50, afterRefusal(comment.box, () =>
  hand.run(() => {
    const button = document.querySelector<HTMLElement>(".orbit-dialog-controls > button, .orbit-margin-head button");
    if (!button) throw new Error("no control beside the field");
    button.focus();
  })))]);
steps.push(["of two edits in the same moment, killed at once, the first is whole and the second is whole or missing", async () => {
  await leave();
  await reply.open();
  const before = await words(reply) ?? "", both = before + " one two";
  await hand.type(" one");
  await hand.type(" two");
  assert.equal(await words(reply), both, "the words never reached a reply");
  await hand.until("the first edit is kept", async (first, both) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const { drafts } = (await orbit.me.call(orbit.named("editor.list-drafts"), { module: "comment" })).out;
    return drafts.some((one: { preview: string }) => one.preview === first || one.preview === both);
  }, (before + " one").trim(), both.trim());
  await hand.killAndReturn(performance.now(), 0);
  await reply.open();
  const after = await words(reply);
  console.log("    of \" one two\" there is:", JSON.stringify(after?.slice(before.length)));
  assert.ok([before + " one", both].includes(after!), `"${after}" after "${before}"`);
}]);
steps.push(["nothing was sent and nothing was stored by itself", nothingSent]);
/** Obsidian itself may be killed while it writes its settings, and then says so at the next start. */
await walk(session, hand, "kill " + form, () => hand.emulate(form), steps, /failed to read JSON \.obsidian\//);

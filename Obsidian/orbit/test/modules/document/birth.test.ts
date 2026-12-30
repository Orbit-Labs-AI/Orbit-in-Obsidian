import assert from "node:assert/strict";
import test from "node:test";
import { probeBorrowed } from "../../../src/platform/borrowed.ts";
import { auto, handOver, propertyModule, teamScheme, updatePeople } from "../../../src/contracts/property.ts";
import { World } from "../../kit/world/world.ts";
import { Desk, desk } from "../docmodel/desk.ts";
import { checkName, createNote, localNotes, noteBirth, type Birth, type LocalNotes, type NoteBirth } from "../../../src/contracts/document.ts";
import { contract, flag, implement, offer, operation, Refusal, shape, text, type Context, type Setup, type Speaker } from "../../../src/kernel/index.ts";
import { localAttribution } from "../../../src/modules/document/birth.ts";
import { compileScope, judgeScope } from "../../../src/modules/document/scope.ts";
import { localNoteHost } from "../../../src/platform/services/local-notes.ts";
import { createObsidianTemplateHost } from "../../../src/platform/services/templates.ts";
import type { TFile, Vault } from "obsidian";

test("native new notes have an explicit local source, missing on a sync or Git create", { tags: ["document.auto-attribution"] }, () => {
  const fileManager = { async createNewMarkdownFile() { return { path: "New.md", stat: { size: 0 } }; } };
  const native = probeBorrowed({ fileManager }, { desktop: false });
  assert.equal(native.get("newMarkdown"), fileManager);
  const pulled = probeBorrowed({ vault: { create() {} } }, { desktop: false });
  assert.equal(pulled.get("newMarkdown"), undefined);
});

test("a native create must return the very blank file just created, never a pulled or replaced note", { tags: ["document.auto-attribution"] }, async () => {
  let observer: ((file: TFile) => void) | undefined;
  const blank = (path: string) => ({ path, stat: { size: 0, mtime: 1 } }) as TFile;
  let current = blank("Native.md");
  const vault = {
    on(_event: string, see: typeof observer) { observer = see; },
    offref() { observer = undefined; },
    getFileByPath() { return current; },
  } as unknown as Vault;
  const create = async () => {
    observer?.(blank("Git.md"));
    observer?.(current);
    return current;
  };
  const manager = { createNewMarkdownFile: create, createNewNote: create };
  const seen: string[] = [];
  const templates = createObsidianTemplateHost({ vault } as Parameters<typeof createObsidianTemplateHost>[0]);
  const host = localNoteHost(vault, manager, templates, error => { throw error; });
  const stop = host.watch(async path => { seen.push(path); });
  assert.equal(await manager.createNewMarkdownFile(), current);
  const check = host.current(current.path)!;
  assert.ok(check());
  assert.equal(templates.takeLocalCreation!("Git.md"), false);
  assert.equal(templates.takeLocalCreation!(current.path), true);
  assert.equal(templates.takeLocalCreation!(current.path), false);
  await manager.createNewNote();
  assert.equal(templates.takeLocalCreation!(current.path), true);
  await manager.createNewNote();
  current = blank(current.path);
  assert.equal(templates.takeLocalCreation!(current.path), false);
  assert.ok(!check());
  current.stat.size = 1;
  await manager.createNewMarkdownFile();
  stop();
  assert.equal(manager.createNewMarkdownFile, create);
  assert.equal(manager.createNewNote, create);
  assert.equal(observer, undefined);
  assert.deepEqual(seen, ["Native.md"]);
});

test("Orbit routes native births to property.credit and finishes explicit creation after a credit refusal", { tags: ["document.auto-attribution"] }, async t => {
  let native!: Parameters<LocalNotes["watch"]>[0];
  const host: LocalNotes = { watch(fn) { native = fn; return () => {}; }, current: () => () => true };
  class LocalDesk extends Desk {
    override setup(): Setup {
      const base = super.setup();
      return { ...base, services: [...base.services!, offer(localNotes, host)] };
    }
  }
  const creditNote = operation({
    id: "property.credit", feature: "property.edit-credit", does: "reach", agent: "may",
    name: auto.name, what: auto.what, says: () => "Credit", input: shape({ path: text(1000) }), output: flag(),
  });
  const property = contract({ id: "property", name: auto.name, what: auto.what, operations: { creditNote }, settings: [auto, teamScheme] });
  const original = Object.getOwnPropertyDescriptor(propertyModule.operations, "creditNote");
  Object.defineProperty(propertyModule.operations, "creditNote", { configurable: true, value: creditNote });
  t.after(() => {
    if (original) Object.defineProperty(propertyModule.operations, "creditNote", original);
    else Reflect.deleteProperty(propertyModule.operations, "creditNote");
  });
  const calls: { path: string; text: string; via: string }[] = [];
  const proofs: Birth[] = [];
  const one = new LocalDesk(new World(), undefined, true, [{ of: property, load: async () => ({ default: implement(property, context => {
    let birth: NoteBirth | undefined;
    context.defer(context.items(noteBirth, items => { birth = items.find(item => item.module === "document")?.code; }));
    return { operations: { creditNote: { async run({ path }, turn) {
      const proof = birth?.(path, turn);
      assert.ok(proof && proof.valid());
      proofs.push(proof);
      calls.push({ path, text: proof.text, via: turn.via });
      if (path === "Refused.md") throw new Refusal("changed", auto.name);
      return true;
    } } } };
  }) }) }]);
  one.pages.files.set("Native.md", "");
  one.pages.files.set("Cafe\u0301/Here.md", "");
  await one.open();
  t.after(() => one.close());
  await one.finish(one.orbit.me.call(checkName, { title: "Ready" }));
  await t.test("a real automatic speaker crosses the gate and the proof expires", async () => {
    await one.world.finish(native("Native.md"));
    assert.deepEqual(calls.at(-1), { path: "Native.md", text: "", via: "automatic" });
    assert.equal(proofs.at(-1)?.valid(), false);
  });
  await t.test("a refusal cannot turn a saved note into a failed create", async () => {
    const made = await one.finish(one.orbit.me.call(createNote, { title: "Refused", text: "Saved" }));
    assert.equal(calls.at(-1)?.path, made.path);
    assert.equal(one.pages.files.get(made.path), "Saved");
    assert.equal(proofs.at(-1)?.valid(), false);
  });
  await t.test("the proof matches the NFC path and LF text written by docmodel", async () => {
    const made = await one.finish(one.orbit.me.call(createNote, { title: "Lines", path: "Cafe\u0301/Here.md", text: "one\r\ntwo\rthree" }));
    assert.equal(calls.at(-1)?.path, "Café/Lines.md");
    assert.equal(calls.at(-1)?.text, "one\ntwo\nthree");
    assert.equal(one.pages.files.get(made.path), calls.at(-1)?.text);
  });
});

test("only eligible creations get a short-lived proof for the same caller and unchanged text", { tags: ["document.auto-attribution", "document.set-people"] }, async () => {
  const compiled = compileScope({ archive: "Stored", excluded: ["Skip"], watched: [] });
  let enabled = true, team = true, current = true, scheme = "four";
  let proof: Birth | undefined;
  const calls: string[] = [];
  const templates = createObsidianTemplateHost({ plugins: { plugins: { "templater-obsidian": { settings: { templates_folder: "Patterns" } } } } } as unknown as Parameters<typeof createObsidianTemplateHost>[0]);
  const host: LocalNotes = {
    watch() { return () => {}; },
    current(path) { return () => current && !templates.reserved(path); },
  };
  const turn = {
    by: { person: "ada" }, signal: new AbortController().signal, may: () => ({ yes: true }),
    async call(_op: unknown, { path }: { path: string }) {
      calls.push(path);
      assert.equal(attribution.birth(path, { by: { person: "bo" } }), undefined);
      proof = attribution.birth(path, turn);
      assert.ok(proof && proof.valid());
      current = false;
      assert.ok(!proof.valid());
      current = true;
    },
  } as unknown as Speaker;
  const context = {
    me: "ada", own: turn, signal: turn.signal, get workspace() { return { kind: team ? "team" : "solo" }; },
    has: () => true, use: () => host, defer() {}, isOn: () => true,
    setting: (key: unknown) => key === auto ? enabled : key === teamScheme ? "seven" : scheme,
  } as unknown as Context;
  const attribution = localAttribution(context, { check: path => judgeScope(path, compiled) },
    path => !path.startsWith("Private/"), { id: "property", name: auto.name, what: auto.what, operations: { creditNote: updatePeople } });
  const native = (path: string) => attribution.record(path, "", turn);
  for (const path of ["Stored/Old.md", "Archive/Old.md", "Skip/A.md", "Private/A.md", "patterns/Draft.md", "Orbit-Ob/Data.md", "Plan.excalidraw.md"])
    await native(path);
  for (const key of ["Owner", "Author", "authors", "orbit_owner", "orbit_author", "Reviewer"])
    assert.equal(await attribution.record("Given.md", "---\n" + key + ": bo\n---\nText", turn), false);
  await native("Team.md");
  assert.equal(proof?.text, "");
  assert.equal(proof?.valid(), false);
  assert.equal(attribution.birth("Team.md", turn), undefined);
  enabled = false;
  await native("Off.md");
  team = false;
  await attribution.record("Solo.md", "Draft", turn);
  assert.equal(proof?.text, "Draft");
  scheme = "none";
  await native("Empty.md");
  assert.deepEqual(calls, ["Team.md", "Solo.md"]);
});

test("solo creation keeps the caller’s text without adding team co-authors or reviewers", { tags: ["document.set-people"] }, async () => {
  const one = await desk({});
  const input = { title: "Solo", text: "Local draft", authors: ["bo"] };
  const made = await one.finish(one.orbit.me.call(createNote, input));
  assert.deepEqual(made.missed, []);
  assert.equal(one.pages.files.get(made.path), input.text);
});

test("only the two team people operations replace the four legacy requests", { tags: ["document.set-people"] }, () => {
  const path = "team/orbit-identity/operation/document.";
  assert.deepEqual(updatePeople.replaces, ["author", "authors", "reviewers"].map(key => path + key));
  assert.deepEqual(handOver.replaces, [path + "owner"]);
  for (const op of [updatePeople, handOver]) assert.equal(op.when?.workspace, "team");
});

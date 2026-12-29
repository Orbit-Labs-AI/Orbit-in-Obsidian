import assert from "node:assert/strict";
import test from "node:test";
import { probeBorrowed } from "../../../src/platform/borrowed.ts";
import { auto, handOver, teamScheme, updatePeople } from "../../../src/contracts/property.ts";
import { desk } from "../docmodel/desk.ts";
import { createNote, type Birth, type LocalNotes } from "../../../src/contracts/document.ts";
import type { Context, Speaker } from "../../../src/kernel/index.ts";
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
  const manager = { createNewMarkdownFile: create };
  const seen: string[] = [];
  const host = localNoteHost(vault, manager, { reserved: path => path.startsWith("Template/") }, error => { throw error; });
  const stop = host.watch(async path => { seen.push(path); });
  assert.equal(await manager.createNewMarkdownFile(), current);
  const check = host.current(current.path)!;
  assert.ok(check());
  current = blank(current.path);
  assert.ok(!check());
  current.stat.size = 1;
  await manager.createNewMarkdownFile();
  stop();
  assert.equal(manager.createNewMarkdownFile, create);
  assert.equal(observer, undefined);
  assert.deepEqual(seen, ["Native.md"]);
});

test("only eligible creations get a short-lived proof for the same caller and unchanged text", { tags: ["document.auto-attribution", "document.set-people"] }, async () => {
  const compiled = compileScope({ archive: "Stored", excluded: ["Skip"], watched: [] });
  let enabled = true, team = true, current = true, scheme = "four";
  let proof: Birth | undefined;
  const calls: string[] = [];
  const templates = createObsidianTemplateHost({ plugins: { plugins: { "templater-obsidian": { settings: { templates_folder: "Patterns" } } } } } as unknown as Parameters<typeof createObsidianTemplateHost>[0]);
  let native!: Parameters<LocalNotes["watch"]>[0];
  const host: LocalNotes = {
    watch(fn) { native = fn; return () => {}; },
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

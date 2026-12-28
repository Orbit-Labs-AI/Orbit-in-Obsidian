import assert from "node:assert/strict";
import { test } from "node:test";
import type { App, TFile } from "obsidian";
import { coalesceFileEvents, createObsidianFiles } from "../../../src/platform/services/files.ts";
import type { FileChange } from "../../../src/platform/services/contract.ts";
import { Device, World } from "../../kit/world/world.ts";

test("a batch that holds an arrived revision and a typed one isn't typed", () => {
  const change = coalesceFileEvents([
    { kind: "changed", path: "a.md", bytes: 40, changed: 1, origin: { is: "carrier" } },
    { kind: "changed", path: "a.md", bytes: 41, changed: 2, origin: { is: "typed" } },
  ]);
  assert.notEqual(change?.files[0]?.origin.is, "typed");
});

test("a foreign edit taints the whole revision but not a later clean save", async () => {
  const life = new AbortController();
  const changes: FileChange[] = [];
  const file = { path: "page.md", stat: { size: 10, mtime: 1 } } as TFile;
  const events = new Map<string, (file: TFile) => void>();
  let saved = "start";
  let ready!: () => void;
  const app = {
    workspace: { onLayoutReady(callback: () => void) { ready = callback; } },
    vault: {
      getAllLoadedFiles: () => [file],
      on(name: string, handler: (file: TFile) => void) { events.set(name, handler); return name; },
      offref(name: string) { events.delete(name); },
      read: async () => saved,
    },
  } as unknown as App;
  const controller = createObsidianFiles({
    app, signal: life.signal, clock: new Device(new World(27), []).clock,
    emit: (_, change) => changes.push(change),
  });
  try {
    events.get("create")?.(file);
    ready();
    controller.flush();
    assert.equal(changes.length, 0);
    assert.equal(controller.service.get(file.path)?.bytes, 10);
    const save = async (text: string) => {
      controller.edited(file, text);
      saved = text;
      events.get("modify")!(file);
      await Promise.resolve();
      controller.flush();
    };
    controller.edited(file, null);
    controller.edited(file, "start pasted x");
    await save("start pasted xy");
    await save("start pasted xyz");
    assert.deepEqual(changes.map(change => change.files[0]?.origin.is), ["other", "typed"]);
  } finally {
    life.abort();
    assert.equal(events.size, 0);
  }
});

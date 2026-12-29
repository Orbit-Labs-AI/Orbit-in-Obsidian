import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import {
  checkNote,
  excludedFolders,
  noteScope,
  vaultIgnores,
  watchedFolders,
  type NoteScope,
  type VaultIgnores,
} from "../../../src/contracts/document.ts";
import { archiveFolder } from "../../../src/contracts/lifecycle.ts";
import {
  contract,
  deviceSettings,
  offer,
  settings,
  updateSettings,
  type Module,
  type Setup,
} from "../../../src/kernel/index.ts";
import { World } from "../../kit/world/world.ts";
import { assertLocalBudget } from "../../kit/timing.ts";
import { VaultDevice } from "./harness.ts";

const lifecycleSettingContract = contract({
  id: "lifecycle",
  name: { en: "Archive and delete", zh: "归档与删除" },
  what: { en: "Supplies the archive folder setting for tests.", zh: "在测试中提供归档文件夹设置。" },
  settings: [archiveFolder],
});

const lifecycleSettingModule: Module = {
  of: lifecycleSettingContract,
  load: async () => ({ default: () => ({}) }),
};

class FakeIgnores {
  #patterns = new Set<string>();
  #listeners = new Set<() => void>();

  readonly service: VaultIgnores = {
    ignored: path => {
      for (const prefix of this.#patterns) {
        if (path === prefix || path.startsWith(prefix)) return true;
      }
      return false;
    },
    watch: listener => {
      this.#listeners.add(listener);
      return () => { this.#listeners.delete(listener); };
    },
  };

  set(patterns: readonly string[]): void {
    this.#patterns = new Set(patterns);
    for (const listener of [...this.#listeners]) listener();
  }

  get listenerCount(): number {
    return this.#listeners.size;
  }
}

class ScopeDevice extends VaultDevice {
  readonly ignores: FakeIgnores | undefined;

  constructor(world: World, options: { extraModules?: readonly Module[]; ignores?: FakeIgnores } = {}) {
    super(world, options.extraModules ?? [lifecycleSettingModule], "ada");
    this.ignores = options.ignores;
  }

  override setup(): Setup {
    const base = super.setup();
    return {
      ...base,
      services: [
        ...(base.services ?? []),
        ...(this.ignores ? [offer(vaultIgnores, this.ignores.service)] : []),
      ],
    };
  }

  async scope(): Promise<NoteScope> {
    let found: NoteScope | undefined;
    const stop = this.orbit.me.items(noteScope, items => {
      found = items[0]?.code;
    });
    await this.world.finish(this.orbit.still());
    stop();
    if (!found) throw new Error("document.scope point did not provide NoteScope");
    return found;
  }
}

test("noteScope and document.check classify hidden, archived, excluded, Obsidian-ignored, Orbit store, and outside notes accurately", { tags: ["document.scan-scope"] }, async t => {
  const world = new World(70);
  const ignores = new FakeIgnores();
  const device = new ScopeDevice(world, { ignores });
  await device.open();
  t.after(() => device.close());
  const scope = await device.scope();

  strictEqual(scope.why("Notes/Plan.md"), null);
  deepStrictEqual(
    (await world.finish(device.orbit.me.call(checkNote, { path: "Notes/Plan.md" }))).out,
    { reads: true, why: null, setting: null },
  );

  for (const hidden of [".obsidian/app.json", ".trash/Old.md", ".git/HEAD", "Notes/.hidden/Draft.md", "Notes/.secret.md", "../Escape.md"]) {
    strictEqual(scope.why(hidden), "hidden", hidden);
  }
  deepStrictEqual(
    (await world.finish(device.orbit.me.call(checkNote, { path: "Notes/.hidden/Draft.md" }))).out,
    { reads: false, why: "hidden", setting: null },
  );

  for (const archived of ["Archive/Old.md", "archive/sub/Note.md", "Archive\\Win\\Note.md"]) {
    strictEqual(scope.why(archived), "archive", archived);
  }
  strictEqual(scope.why("Archive 2/Live.md"), null);
  strictEqual(scope.why("Notes/Archive/Live.md"), null);
  deepStrictEqual(
    (await world.finish(device.orbit.me.call(checkNote, { path: "Archive/Old.md" }))).out,
    { reads: false, why: "archive", setting: "lifecycle.archive-folder" },
  );

  for (const folder of excludedFolders.normal) {
    strictEqual(scope.why(`${folder}/Sample.md`), "excluded", folder);
  }
  strictEqual(scope.why("Templates 2/Sample.md"), null);
  deepStrictEqual(
    (await world.finish(device.orbit.me.call(checkNote, { path: "Templates/Daily.md" }))).out,
    { reads: false, why: "excluded", setting: "document.excluded-folders" },
  );

  strictEqual(scope.why("Orbit-Ob/Tasks.md"), "excluded");
  strictEqual(scope.why("Orbit-Ob/log/dev/001.jsonl"), "excluded");
  deepStrictEqual(
    (await world.finish(device.orbit.me.call(checkNote, { path: "Orbit-Ob/Tasks.md" }))).out,
    { reads: false, why: "excluded", setting: null },
  );

  ignores.set(["Drafts/", "Scratch.md"]);
  strictEqual(scope.why("Drafts/Idea.md"), "excluded");
  strictEqual(scope.why("Scratch.md"), "excluded");
  strictEqual(scope.why("Notes/Plan.md"), null);
  deepStrictEqual(
    (await world.finish(device.orbit.me.call(checkNote, { path: "Drafts/Idea.md" }))).out,
    { reads: false, why: "excluded", setting: null },
  );

  await world.finish(device.orbit.me.call(updateSettings, {
    for: "team",
    set: { "document.watched-folders": ["Projects", "Work/Été"] },
  }));
  strictEqual(scope.why("Projects/Alpha.md"), null);
  strictEqual(scope.why("WORK\\e\u0301te\u0301\\Plan.md"), null);
  strictEqual(scope.why("Work/Été 2/Other.md"), "outside");
  strictEqual(scope.why("Inbox/Note.md"), "outside");
  deepStrictEqual(
    (await world.finish(device.orbit.me.call(checkNote, { path: "Inbox/Note.md" }))).out,
    { reads: false, why: "outside", setting: "document.watched-folders" },
  );

  await world.finish(device.orbit.me.call(updateSettings, {
    for: "team",
    set: { "lifecycle.archive-folder": "Old/归档" },
  }));
  strictEqual(scope.why("Archive/Old.md"), "outside");
  strictEqual(scope.why("Old/归档/Note.md"), "archive");
  strictEqual(scope.why("old/归档/Sub/Note.md"), "archive");

  await world.finish(device.orbit.me.call(updateSettings, {
    for: "team",
    set: { "document.watched-folders": [] },
  }));
  await world.finish(device.orbit.me.call(updateSettings, {
    for: "device",
    set: { "document.excluded-folders": [] },
  }));
  strictEqual(scope.why("Templates/Daily.md"), null);
  strictEqual(scope.why("Inbox/Note.md"), null);
  strictEqual(scope.why("Archive/Old.md"), null);
  strictEqual(scope.why("Old/归档/Note.md"), "archive");
});

test("noteScope.watch fires on setting changes, archive folder changes, and Obsidian ignore changes, and stops cleanly", { tags: ["document.scan-scope"] }, async t => {
  const world = new World(71);
  const ignores = new FakeIgnores();
  const device = new ScopeDevice(world, { ignores });
  await device.open();
  t.after(() => device.close());
  const scope = await device.scope();

  let calls = 0;
  const stop = scope.watch(() => { calls++; });
  strictEqual(ignores.listenerCount, 1);

  await world.finish(device.orbit.me.call(updateSettings, {
    for: "team",
    set: { "document.watched-folders": ["Projects"] },
  }));
  await world.finish(device.orbit.still());
  strictEqual(calls, 1);

  await world.finish(device.orbit.me.call(updateSettings, {
    for: "team",
    set: { "document.excluded-folders": ["Projects/PrivateDrafts"] },
  }));
  await world.finish(device.orbit.still());
  strictEqual(calls, 2);

  await world.finish(device.orbit.me.call(updateSettings, {
    for: "team",
    set: { "lifecycle.archive-folder": "VaultArchive" },
  }));
  await world.finish(device.orbit.still());
  strictEqual(calls, 3);

  ignores.set(["Projects/Ignored/"]);
  strictEqual(calls, 4);
  strictEqual(scope.why("Projects/Ignored/A.md"), "excluded");

  stop();
  ignores.set([]);
  await world.finish(device.orbit.me.call(updateSettings, {
    for: "team",
    set: { "document.watched-folders": [] },
  }));
  await world.finish(device.orbit.still());
  strictEqual(calls, 4);

  await device.close();
  strictEqual(ignores.listenerCount, 0);
  strictEqual(scope.why("Notes/AfterStop.md"), "excluded");
});

test("unusable folder settings are rejected at the setting boundary and never block the workspace or noteScope", { tags: ["document.scan-scope"] }, async t => {
  const world = new World(72);
  const device = new ScopeDevice(world);
  await device.open();
  t.after(() => device.close());
  const scope = await device.scope();

  await rejects(
    world.finish(device.orbit.me.call(updateSettings, {
      for: "team",
      set: { [watchedFolders.id]: ["../outside"] },
    })),
    { code: "invalid" },
  );
  await rejects(
    world.finish(device.orbit.me.call(updateSettings, {
      for: "team",
      set: { [excludedFolders.id]: ["bad:name"] },
    })),
    { code: "invalid" },
  );

  strictEqual(scope.why("Notes/StillWorking.md"), null);

  await world.finish(device.orbit.store.commit({
    by: { person: "ada" },
    via: "automatic",
    op: "test.corrupt-device-settings",
    do: [
      { in: deviceSettings.id, id: "document", made: true, seen: [], set: { values: { [watchedFolders.id]: ["../escape"], [excludedFolders.id]: "not-a-list" } } },
    ],
  }));
  await world.finish(device.orbit.store.commit({
    by: { person: "ada" },
    via: "automatic",
    op: "test.corrupt-archive-setting",
    do: [
      { in: settings.id, id: "lifecycle", made: true, seen: [], set: { values: { "lifecycle.archive-folder": ".hidden" } } },
    ],
  }));
  await world.finish(device.orbit.still());

  strictEqual(scope.why("Notes/StillWorking.md"), null);
  strictEqual(scope.why("Archive/Fallback.md"), "archive");
  strictEqual(scope.why("Templates/Fallback.md"), "excluded");

  await world.finish(device.orbit.me.call(updateSettings, {
    for: "team",
    set: { [watchedFolders.id]: ["Active"] },
  }));
  await world.finish(device.orbit.me.call(updateSettings, {
    for: "device",
    set: { [excludedFolders.id]: ["Active/Skip"] },
  }));
  await world.finish(device.orbit.still());

  strictEqual(scope.why("Active/Task.md"), null);
  strictEqual(scope.why("Active/Skip/Draft.md"), "excluded");
  strictEqual(scope.why("Other/Task.md"), "outside");
  deepStrictEqual(device.orbit.problems, []);
});

test("noteScope judges 10,000 paths in under 20 ms", { tags: ["document.scan-scope"] }, async t => {
  const world = new World(73);
  const device = new ScopeDevice(world);
  await device.open();
  t.after(() => device.close());
  await world.finish(device.orbit.me.call(updateSettings, {
    for: "team",
    set: {
      "document.watched-folders": ["Projects", "Areas", "Notes", "Work/Été"],
      "document.excluded-folders": ["Templates", "Attachments", "Tools", "Memory", "Guides", "Collaboration", "Projects/Scratch"],
      "lifecycle.archive-folder": "Archive",
    },
  }));
  await world.finish(device.orbit.still());
  const scope = await device.scope();

  const paths: string[] = [];
  for (let i = 0; i < 10_000; i++) {
    const bucket = i % 10;
    if (bucket === 0) paths.push(`Archive/2026/Note-${i}.md`);
    else if (bucket === 1) paths.push(`Templates/Daily-${i}.md`);
    else if (bucket === 2) paths.push(`Projects/Scratch/Note-${i}.md`);
    else if (bucket === 3) paths.push(`.obsidian/plugins/p-${i}.json`);
    else if (bucket === 4) paths.push(`Inbox/Note-${i}.md`);
    else if (bucket === 5) paths.push(`Work/Été/Doc-${i}.md`);
    else paths.push(`Projects/Team${i % 20}/Note-${i}.md`);
  }

  for (let i = 0; i < 200; i++) scope.why(paths[i]!);

  const samples: number[] = [];
  for (let run = 0; run < 3; run++) {
    const started = performance.now();
    let readable = 0;
    for (const path of paths) if (scope.why(path) === null) readable++;
    samples.push(performance.now() - started);
    strictEqual(readable, 5_000);
  }
  t.diagnostic(`10,000 paths (ms): ${samples.map(ms => ms.toFixed(2)).join(", ")}`);
  assertLocalBudget(t, Math.min(...samples), 20, "10,000 paths, best of three");
});

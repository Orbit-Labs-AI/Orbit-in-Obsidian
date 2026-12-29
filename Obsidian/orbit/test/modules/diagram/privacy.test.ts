import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import { checkDiagrams, diagramHost, diagramModule, type DiagramHost } from "../../../src/contracts/diagram.ts";
import { documentModule, ensureFile } from "../../../src/contracts/document.ts";
import { guardModule, privateFolder, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { agentEntry, contract, files, implement, offer, updateSettings, type AgentEntry, type FileInfo, type Files, type Module, type Setup } from "../../../src/kernel/index.ts";
import diagramImpl from "../../../src/modules/diagram/index.ts";
import documentImpl from "../../../src/modules/document/index.ts";
import guardImpl from "../../../src/modules/guard/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const VALID_HM = "```heatmap\ncolumns [A, B]\nrow X [1, 2]\n```";
const BROKEN_HM = "```heatmap\ncolumns [A, B]\nrow X [1, nope]\n```";

class TestVault {
  readonly entries = new Map<string, { text: string; info: FileInfo }>();
  readonly readCalls: string[] = [];
  readonly caseInsensitive: boolean;
  beforeRead?: (path: string) => Promise<void> | void;

  constructor(caseInsensitive = false) {
    this.caseInsensitive = caseInsensitive;
  }

  seed(path: string, text: string): void {
    this.entries.set(path, { text, info: { path, folder: false, bytes: text.length, changed: 1 } });
  }

  seedFolder(path: string): void {
    this.entries.set(path, { text: "", info: { path, folder: true, bytes: 0, changed: 0 } });
  }

  #lookup(path: string): { text: string; info: FileInfo } | undefined {
    const clean = path.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
    const exact = this.entries.get(clean);
    if (exact) return exact;
    if (!this.caseInsensitive) return undefined;
    const lower = clean.toLowerCase();
    for (const [k, v] of this.entries) if (k.toLowerCase() === lower) return v;
    return undefined;
  }

  readonly service: Files = {
    all: () => [...this.entries.values()].map(e => e.info),
    get: path => this.#lookup(path)?.info,
    read: async path => {
      this.readCalls.push(path);
      await this.beforeRead?.(path);
      const found = this.#lookup(path);
      if (!found || found.info.folder) throw new Error(`ENOENT: ${path}`);
      return found.text;
    },
    bytes: async path => new TextEncoder().encode(await this.service.read(path)),
    write: async () => false,
    move: async () => false,
    trash: async () => {},
  };
}

async function openDesk(t: TestContext, opts: { readonly caseInsensitive?: boolean; readonly team?: boolean; readonly host?: DiagramHost } = {}) {
  const world = new World();
  const vault = new TestVault(opts.caseInsensitive);
  let entry!: AgentEntry;
  let guard!: Guard;
  const agentMod = contract({ id: "agent", name: { en: "Agent", zh: "智能体" }, uses: [agentEntry] });
  const mods: Module[] = [
    { of: guardModule, load: async () => ({ default: guardImpl }) },
    { of: documentModule, load: async () => ({ default: documentImpl }) },
    { of: diagramModule, load: async () => ({ default: diagramImpl }) },
    { of: agentMod, load: async () => ({ default: implement(agentMod, ctx => { entry = ctx.use(agentEntry); return {}; }) }) },
  ];
  class DeskDevice extends Device {
    override host() { return { ...super.host(), privacy: { tell: () => {} } }; }
    override setup(): Setup {
      const base = super.setup();
      return {
        ...base,
        ...(opts.team ? { workspace: { kind: "team" as const, name: "Team" } } : {}),
        services: [
          ...base.services ?? [],
          offer(files, vault.service),
          ...(opts.host ? [offer(diagramHost, opts.host)] : []),
        ],
      };
    }
  }
  const device = new DeskDevice(world, mods, "ada");
  const orbit = await device.open();
  t.after(() => device.close());
  if (opts.team) {
    await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  }
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.part("document").start());
  await world.finish(orbit.part("diagram").start());
  await world.finish(orbit.part("agent").start());
  orbit.me.items(transferGuard, items => { guard = items[0]?.code ?? guard; });
  await world.run();
  guard.ignoresChanged(() => false);
  const run = (at: "own-chat" | `comment:${string}`) => entry.open({
    from: orbit.me,
    agent: { id: "alphaino" },
    signal: new AbortController().signal,
    bounds: () => ({ yes: true }),
    answer: { at },
  });
  return { world, orbit, vault, entry, guard, run };
}

describe("diagram.check privacy and single reader", () => {
  test("shared agent gets identical answer for private and absent notes across spelling, traversal, trailing blank, folder and .canvas", { tags: ["diagram.check"] }, async t => {
    const { world, orbit, vault, entry, run } = await openDesk(t, { caseInsensitive: true, team: true });
    vault.seed("Shared/Plan.md", VALID_HM);
    vault.seed("Shared/Board.canvas", VALID_HM);
    vault.seed("Private/Secret.md", BROKEN_HM);
    vault.seed("Private/Board.canvas", BROKEN_HM);
    vault.seed("Orbit/Hidden.md", BROKEN_HM);
    vault.seedFolder("Product");
    vault.seedFolder("Private");
    vault.seedFolder("Private/Sub");

    const { file: privateKey } = (await world.finish(orbit.me.call(ensureFile, { path: "Private/Secret.md" }))).out;
    await world.finish(orbit.still());

    const shared = run("comment:shared");
    const absentMd = (await world.finish(shared.call(checkDiagrams, { target: "Shared/Absent.md" }))).out;
    const absentCanvas = (await world.finish(shared.call(checkDiagrams, { target: "Shared/Absent.canvas" }))).out;
    const absentFolder = (await world.finish(shared.call(checkDiagrams, { target: "AbsentFolder" }))).out;
    const absentKey = (await world.finish(shared.call(checkDiagrams, { target: "file:0000000000" }))).out;
    assert.equal(absentMd.failed, 1);
    assert.match(absentMd.results[0]?.error ?? "", /not found/i);

    vault.readCalls.length = 0;
    for (const target of [
      "Private/Secret.md",
      "PRIVATE/SECRET.MD",
      "private/secret.md",
      "Shared/../Private/Secret.md",
      "../Private/Secret.md",
      "Private/Secret.md ",
      "Private /Secret.md",
      "Orbit/Hidden.md",
    ]) {
      const report = (await world.finish(shared.call(checkDiagrams, { target }))).out;
      assert.deepEqual(report, absentMd, `target "${target}" must match absent note`);
    }

    for (const target of ["Private/Board.canvas", "PRIVATE/BOARD.CANVAS", "Private/Board.canvas "]) {
      const report = (await world.finish(shared.call(checkDiagrams, { target }))).out;
      assert.deepEqual(report, absentCanvas, `canvas "${target}" must match absent canvas`);
    }

    assert.deepEqual((await world.finish(shared.call(checkDiagrams, { target: privateKey }))).out, absentKey);

    for (const target of ["Private", "Private/", "Private/Sub"]) {
      const report = (await world.finish(shared.call(checkDiagrams, { target }))).out;
      assert.deepEqual(report, absentFolder, `private folder "${target}" must match absent folder`);
    }

    assert.deepEqual(vault.readCalls, [], "shared agent must never read private files from disk");
    assert.equal(entry.drew(shared), false);

    const sharedFolder = (await world.finish(shared.call(checkDiagrams, { target: "Product" }))).out;
    assert.match(sharedFolder.results[0]?.error ?? "", /Folder/);

    const sharedOk = (await world.finish(shared.call(checkDiagrams, { target: "Shared/Plan.md" }))).out;
    assert.equal(sharedOk.blocks, 1);
    assert.equal(sharedOk.failed, 0);
    const sharedCanvas = (await world.finish(shared.call(checkDiagrams, { target: "Shared/Board.canvas" }))).out;
    assert.equal(sharedCanvas.blocks, 1);
    assert.equal(sharedCanvas.failed, 0);
    assert.equal(entry.drew(shared), false);
  });

  test("own-chat agent may read private notes and is confined from shared writes afterwards; person sees everything", { tags: ["diagram.check"] }, async t => {
    const { world, orbit, vault, entry, run } = await openDesk(t, { caseInsensitive: true, team: true });
    vault.seed("Shared/Plan.md", VALID_HM);
    vault.seed("Shared/After.md", VALID_HM);
    vault.seed("Private/Secret.md", BROKEN_HM);
    vault.seed("Private/Board.canvas", VALID_HM);
    vault.seed("Orbit/Hidden.md", VALID_HM);
    vault.seedFolder("Private");

    const { file: privateKey } = (await world.finish(orbit.me.call(ensureFile, { path: "Private/Secret.md" }))).out;
    await world.finish(orbit.still());

    const ownSharedOnly = run("own-chat");
    const sharedRes = (await world.finish(ownSharedOnly.call(checkDiagrams, { target: "Shared/Plan.md" }))).out;
    assert.equal(sharedRes.failed, 0);
    assert.equal(entry.drew(ownSharedOnly), false);

    const own = run("own-chat");
    const privRes = (await world.finish(own.call(checkDiagrams, { target: "Private/Secret.md" }))).out;
    assert.equal(privRes.blocks, 1);
    assert.equal(privRes.failed, 1);
    assert.equal(privRes.results[0]?.type, "heatmap");
    assert.equal(entry.drew(own), true);
    await assert.rejects(world.finish(own.call(ensureFile, { path: "Shared/After.md" })), { code: "private" });

    for (const target of ["PRIVATE/SECRET.MD", "Private/Secret.md ", "Private/Board.canvas", "Orbit/Hidden.md", privateKey]) {
      const r = run("own-chat");
      const out = (await world.finish(r.call(checkDiagrams, { target }))).out;
      assert.equal(out.blocks, 1, `own-chat should read ${target}`);
      assert.equal(entry.drew(r), true, `own-chat must be marked private after reading ${target}`);
      await assert.rejects(world.finish(r.call(ensureFile, { path: "Shared/After.md" })), { code: "private" });
    }

    for (const target of ["Shared/Plan.md", "Private/Secret.md", "Private/Board.canvas", "Orbit/Hidden.md", privateKey]) {
      const out = (await world.finish(orbit.me.call(checkDiagrams, { target }))).out;
      assert.equal(out.blocks, 1, `person should read ${target}`);
    }
    const personFolder = (await world.finish(orbit.me.call(checkDiagrams, { target: "Private" }))).out;
    assert.match(personFolder.results[0]?.error ?? "", /Folder/);
  });

  test("a note that becomes private between two calls or mid-read is refused identically to an absent note", { tags: ["diagram.check"] }, async t => {
    const { world, orbit, vault, guard, run } = await openDesk(t, { team: true });
    vault.seed("VaultNote/Live.md", VALID_HM);
    vault.seed("VaultNote/MidRead.md", VALID_HM);
    const shared = run("comment:shared");
    const absent = (await world.finish(shared.call(checkDiagrams, { target: "VaultNote/Absent.md" }))).out;

    const first = (await world.finish(shared.call(checkDiagrams, { target: "VaultNote/Live.md" }))).out;
    assert.equal(first.blocks, 1);
    assert.equal(first.failed, 0);

    await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "VaultNote" } }));
    await world.finish(orbit.still());

    vault.readCalls.length = 0;
    const second = (await world.finish(shared.call(checkDiagrams, { target: "VaultNote/Live.md" }))).out;
    assert.deepEqual(second, absent);
    assert.deepEqual(vault.readCalls, []);

    await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
    await world.finish(orbit.still());

    vault.beforeRead = () => { guard.ignoresChanged(path => path === "VaultNote/MidRead.md"); };
    const mid = (await world.finish(shared.call(checkDiagrams, { target: "VaultNote/MidRead.md" }))).out;
    assert.deepEqual(mid, absent);
  });

  test("diagramHost receives the single privacy-checked reader and folder filter for orbit-folders blocks", { tags: ["diagram.check", "diagram.folders"] }, async t => {
    const seenFolders: string[] = [];
    const mockHost: DiagramHost = {
      applySettings() {},
      followLanguage() { return false; },
      redrawAll() {},
      async check(target, readNote, canSeeFolder) {
        const note = await readNote(target);
        if (note === "not-found") return { path: null, engine: "pele", blocks: 0, failed: 1, results: [{ line: 0, ok: false, error: "Note not found." }] };
        if (note === "folder") return { path: target, engine: "pele", blocks: 0, failed: 1, results: [{ line: 0, ok: false, error: "Folder, not a note." }] };
        if (canSeeFolder) {
          for (const folder of ["Product", "Private"]) if (canSeeFolder.list(folder)) seenFolders.push(folder);
          if (canSeeFolder.get("Private")) seenFolders.push("get:Private");
        }
        return { path: note ? note.path : null, engine: "pele", blocks: 1, failed: 0, results: [{ line: 1, ok: true, type: "orbit-folders" }] };
      },
      mountHeatmap() {},
      mountFolderMap() {},
    };
    const { world, vault, run } = await openDesk(t, { team: true, host: mockHost });
    vault.seed("Shared/Map.md", "```orbit-folders\ndepth: 2\n```");
    vault.seed("Private/Secret.md", BROKEN_HM);
    const shared = run("comment:shared");
    const absent = (await world.finish(shared.call(checkDiagrams, { target: "Shared/Absent.md" }))).out;
    const priv = (await world.finish(shared.call(checkDiagrams, { target: "Private/Secret.md" }))).out;
    assert.deepEqual(priv, absent);
    assert.deepEqual(vault.readCalls, []);
    const ok = (await world.finish(shared.call(checkDiagrams, { target: "Shared/Map.md" }))).out;
    assert.equal(ok.failed, 0);
    assert.deepEqual(seenFolders, ["Product"]);
  });
});

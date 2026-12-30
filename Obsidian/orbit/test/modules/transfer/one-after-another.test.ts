import assert from "node:assert/strict";
import { readdirSync, existsSync } from "node:fs";
import { test } from "node:test";
import { comments } from "../../../src/contracts/comment.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { maintainerRoster } from "../../../src/contracts/guard-team.ts";
import { messages } from "../../../src/contracts/message.ts";
import { oldKinds } from "../../../src/contracts/old-records.ts";
import { evaluateReview, reviews } from "../../../src/contracts/review.ts";
import { surroundings } from "../../../src/contracts/services.ts";
import { transport, type CarrierState, type HeldWhy, type Transport } from "../../../src/contracts/sync.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { deviceTakers, start } from "../../../src/contracts/transfer.ts";
import { digest, files, offer, updateSettings, type FileInfo, type Files, type Of, type Orbit, type Setup } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { hostDevice } from "../../../src/platform/host/form.ts";
import { legacyVault } from "../../../src/platform/services/transfer.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { FIXTURE_CLOCK, readStore } from "../../../../orbit-testkit/old-stores/index.mjs";

const settledState: CarrierState = { phase: "settled", waiting: 0, since: "2026-12-29T10:00:00.000Z", says: null, cause: null };

class SettledTransport implements Transport {
  state: CarrierState = settledState;
  readonly files = new Map<string, HeldWhy>();
  watch() { return () => {}; }
  held() { return this.files; }
  choices() { return null; }
  async choose() { return false; }
  async keepBranch() { return false; }
  async followAgain() { return false; }
  place() { return null; }
  use() {}
  nudge() {}
  suspend() {}
  async drained() {}
  async now() {}
}

class MemoryVault implements Files {
  readonly texts = new Map<string, string>();
  readonly empty = new Set<string>();
  constructor(initial: ReadonlyMap<string, string> = new Map()) {
    for (const [path, text] of initial) {
      if (path.endsWith("/")) this.empty.add(path.slice(0, -1));
      else this.texts.set(path, text);
    }
  }
  #folders(): Set<string> {
    const out = new Set(this.empty);
    for (const path of [...this.texts.keys(), ...this.empty]) {
      for (let i = path.lastIndexOf("/"); i > 0; i = path.lastIndexOf("/", i - 1)) out.add(path.slice(0, i));
    }
    return out;
  }
  *all(): Iterable<FileInfo> {
    for (const path of this.#folders()) yield { path, bytes: 0, changed: 1, folder: true };
    for (const [path, text] of this.texts) yield { path, bytes: Buffer.byteLength(text), changed: 1, folder: false };
  }
  get(path: string) { return [...this.all()].find(one => one.path === path); }
  async read(path: string) { return this.texts.get(path)!; }
  async bytes(path: string) { return new TextEncoder().encode(this.texts.get(path)); }
  async write(path: string, seen: string | null, text: string) {
    if (seen === null && this.texts.has(path)) return false;
    this.texts.set(path, text);
    return true;
  }
  async move(from: string, to: string) {
    if (this.get(to)) return false;
    for (const [path, text] of [...this.texts]) {
      if (path === from || path.startsWith(from + "/")) { this.texts.delete(path); this.texts.set(to + path.slice(from.length), text); }
    }
    if (this.empty.delete(from)) this.empty.add(to);
    return true;
  }
  async trash() {}
}

function fakeApp(vaultFiles: ReadonlyMap<string, string>) {
  return {
    appId: "move-vault",
    loadLocalStorage: () => null,
    vault: {
      configDir: ".obsidian",
      getFiles: () => [...vaultFiles.keys()].filter(path => !path.split("/").some(part => part.startsWith("."))).map(path => ({ path })),
      adapter: {
        stat: async (path: string) => vaultFiles.has(path) ? { type: "file", size: Buffer.byteLength(vaultFiles.get(path)!) } : null,
        read: async (path: string) => vaultFiles.get(path)!,
        exists: async (path: string) => vaultFiles.has(path) || [...vaultFiles.keys()].some(name => name.startsWith(path + "/")),
        list: async (path: string) => {
          const children = [...vaultFiles.keys()].filter(name => name.startsWith(path + "/"));
          const top = (name: string) => name.split("/").slice(0, path.split("/").length + 1).join("/");
          return { files: children.filter(name => name === top(name)), folders: [...new Set(children.filter(name => name !== top(name)).map(top))] };
        },
      },
    },
  } as unknown as Parameters<typeof legacyVault>[0];
}

interface Machine {
  readonly device: Device;
  readonly vault: MemoryVault;
  orbit(): Orbit;
  restart(): Promise<void>;
  transfer(): Promise<Of<typeof start.output>>;
}

async function machine(world: World, person: string, initial: ReadonlyMap<string, string>, reversed = false): Promise<Machine> {
  const vault = new MemoryVault(new Map(reversed ? [...initial].reverse() : initial));
  const app = fakeApp(vault.texts);
  const device = new Device(world, modules, person, { privacy: { git: async () => "excluded" } });
  const road = new SettledTransport();
  device.setup = (): Setup => ({
    person, language: () => "en", workspace: { kind: "team", name: "OrbitTeam" },
    environment: { device: "computer", role: "maintainer" },
    services: [
      offer(files, { for: () => vault }),
      offer(surroundings, { ...hostDevice({ isPhone: false }), app: "1.16", language: "en", dark: false, fontSize: 16, timeZone: "UTC", reducedMotion: false, online: true, carrier: "git" }),
      offer(transport, road),
      ...legacyVault(app, () => ({ me: person, team: true })),
    ],
  });
  let orbit: Orbit;
  const open = async () => {
    orbit = await device.open();
    await world.finish(orbit.still());
    await world.finish(orbit.part("sync").start());
    await world.finish(orbit.part("guard").start());
    await world.finish(orbit.part("document").start());
    await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
    await world.finish(orbit.me.call(updateSettings, { set: { [privateFolder.id]: "Private" }, for: "team" }));
    await world.finish(orbit.still());
  };
  await open();
  return {
    device, vault, orbit: () => orbit,
    async restart() { device.cut("killed"); await open(); },
    async transfer() {
      const res = await world.finish(orbit.me.call(start, {}, { press: orbit.press() }));
      await world.finish(orbit.still());
      return res.out;
    },
  };
}

const baseFiles = () => {
  const files = new Map<string, string>();
  for (const [path, bytes] of readStore("team-dev23").files as Map<string, Buffer>) files.set(path, bytes.toString("utf8"));

  const reviewId = "40000000-0000-4000-8000-000000000009";
  const waitingId = "40000000-0000-4000-8000-000000000010";
  const event = (name: string, entity: string, entityId: string, actor: string, at: string, patch: object, parents: string[] = []) =>
    files.set("Collaboration/log/events/2026-09/" + name + ".json", JSON.stringify({ schema: 1, id: name, entity, entityId, actor, at, parents, patch }));
  files.set("Docs/Review.md", "---\nReviewer: [chenmo]\n---\n> [!success|orbit-review-" + reviewId + "] Agent 撰写 · chenmo 已审阅通过\n");
  event("00000017-0000-4000-8000-000000000040", "decision", reviewId, "linwei", "2026-09-03T11:00:00.000Z", {
    title: "审阅：Review", status: "open", eligible: ["chenmo"], owner: "linwei", allowOther: false,
    options: [{ id: "approve", label: "同意" }, { id: "revise", label: "要求修改" }], rationale: "审阅 [[Docs/Review|Review]]",
  });
  event("00000017-0000-4000-8000-000000000041", "ballot", reviewId + "--chenmo", "chenmo", "2026-09-04T12:00:00.000Z", { decisionId: reviewId, choices: ["approve"], withdrawn: false });
  event("00000017-0000-4000-8000-000000000042", "decision", reviewId, "chenmo", "2026-09-04T12:00:00.000Z", { status: "closed", outcome: "approve" }, ["00000017-0000-4000-8000-000000000040"]);
  files.set("Docs/AskReview.md", "---\nReviewer: [chenmo]\n---\n> [!warning|orbit-review-" + waitingId + "] Agent 撰写 · 待 chenmo 审阅\n");
  event("00000017-0000-4000-8000-000000000043", "decision", waitingId, "linwei", "2026-09-03T11:00:00.000Z", {
    title: "审阅：AskReview", status: "open", eligible: ["chenmo"], owner: "linwei", allowOther: false,
    options: [{ id: "approve", label: "同意" }, { id: "revise", label: "要求修改" }], rationale: "审阅 [[Docs/AskReview|AskReview]]",
  });

  files.set("Tools/obsidian/projects.json", JSON.stringify({ schema: 1, projects: [{ id: "docs-site", name: "Docs site", repo: "orbit-labs/docs-site", folder: "Docs", branch: "main", docs: "Docs" }] }));
  files.set("Tools/obsidian/protection.json", JSON.stringify({ schema: 1, privateFolder: "Private", paths: [], allow: [], topLevel: false, gitHook: false }));
  files.set("Tools/obsidian/collaboration-plugins.json", JSON.stringify({ schema: 1, plugins: { "orbit-board": { assets: { "main.js": "a".repeat(64) } } } }));
  files.set("Tools/obsidian/allowed_signers", "linwei ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISyntheticKeyForMoveTest000000000000000000000000\n");
  return files;
};

const ANN = "gh-linwei", BOB = "gh-chenmo";

function stampOf(s: any): unknown {
  if (!s) return null;
  const old = s.old && { from: s.old.from, place: s.old.place, edition: s.old.edition, ...(s.old.bound && { bound: s.old.bound }) };
  return { ...(s.by && { by: s.by }), ...(s.at && { at: s.at }), ...(old && { old }) };
}

const importable = [...new Set(modules.flatMap(m => m.of.collections ?? []))].filter((of: any) => of.oldRights || of.oldStates);

function snapshot(orbit: Orbit): Map<string, string> {
  const out = new Map<string, string>();
  const fileMap = new Map<string, string>();
  for (const of of importable.filter((one: any) => one.id === "document.files")) {
    for (const row of orbit.store.lookUp.all(of as any)) fileMap.set(String((row as any).file).slice("file:".length), String((row as any).path));
  }
  const norm = (text: string) => {
    let outText = text;
    for (const [digestKey, path] of fileMap) {
      outText = outText.split("file:" + digestKey).join("file@" + path).split("review:" + digestKey).join("review@" + path);
    }
    return outText;
  };
  for (const of of importable) {
    const field = Object.keys((of as any).key)[0]!;
    const rows = [...orbit.store.lookUp.all(of as any), ...orbit.store.lookUp.deletedOf(of as any)];
    for (const row of rows) {
      if (!(row as any).$.made.old) continue;
      const { $, ...values } = row as any;
      const id = (of as any).id as string;
      if (id === "access.places" && values.note) values.place = "place@" + norm(String(values.note));
      if (id === "task.tasks") delete values.rank;
      let identity = String(row[field]);
      if (id === "document.files") identity = "file@" + values.path;
      else if (id === "review.reviews") identity = "review@" + norm(String(values.file));
      else if (id === "access.places" && values.note) identity = "note@" + norm(String(values.note));
      const name = id + " " + norm(identity);
      const key = out.has(name) ? name + " (twice)" : name;
      out.set(key, norm(JSON.stringify({ values, private: $.private, open: $.open, made: stampOf($.made), last: stampOf($.last) })));
    }
  }
  return out;
}

function assertSame(got: Map<string, string>, want: Map<string, string>, what: string) {
  const missing = [...want.keys()].filter(k => !got.has(k));
  const extra = [...got.keys()].filter(k => !want.has(k));
  const changed = [...want.keys()].filter(k => got.has(k) && want.get(k) !== got.get(k));
  assert.deepEqual([missing.length, extra.length, changed.length], [0, 0, 0],
    what + ": missing=" + JSON.stringify(missing.slice(0, 4)) + " extra=" + JSON.stringify(extra.slice(0, 4)) + " changed=" + JSON.stringify(changed.slice(0, 4)));
}

const localModules = readdirSync(new URL("../../../src/modules", import.meta.url), { withFileTypes: true })
  .filter(entry => entry.isDirectory() && (existsSync(new URL("../../../src/modules/" + entry.name + "/old.ts", import.meta.url)) || existsSync(new URL("../../../src/modules/" + entry.name + "/old", import.meta.url))))
  .map(entry => entry.name).sort();

const complete = (move: { counts: readonly { kind: string; waiting: number; unread: number }[] }) =>
  assert.deepEqual(move.counts.filter(row => row.waiting || row.unread).map(row => row.kind), ["unclaimed"]);

test("a team moves from dev.23 in one go", { tags: ["transfer.import-records"] }, async () => {
  const referenceWorld = new World(1);
  referenceWorld.now = Date.parse(FIXTURE_CLOCK);
  const reference = await machine(referenceWorld, ANN, baseFiles());
  const firstImport = await reference.transfer();
  const referenceSnapshot = snapshot(reference.orbit());
  let kindItems: readonly any[] = [];
  reference.orbit().me.items(oldKinds, items => { kindItems = items; });
  const readers: { gift: string; module: string; collection: string }[] = [];
  for (const item of kindItems) readers.push({ gift: item.id, module: item.module, collection: (await item.load()).writer.of.id });
  let takerItems: readonly any[] = [];
  reference.orbit().me.items(deviceTakers, items => { takerItems = items; });
  await reference.device.close();
  const imported = new Map(firstImport.counts.map((row: any) => [row.kind, row]));
  assert.equal(readers.length > 0 && takerItems.length > 0, true);

  for (const variant of [{ restart: false, reverse: false }, { restart: true, reverse: true }]) {
    const world = new World(variant.restart ? 7 : 3), hub = new Hub(world);
    world.now = Date.parse(FIXTURE_CLOCK);
    const initial = baseFiles();
    const ann = await machine(world, ANN, initial);
    const bob = await machine(world, BOB, initial, variant.reverse);
    complete(await ann.transfer());
    if (variant.restart) await ann.restart();
    await world.finish(hub.meet(ann.device, "git"));
    await world.finish(hub.meet(bob.device, "git"));
    await world.finish(bob.orbit().still());
    const roster = () => bob.orbit().me.get(maintainerRoster, "roster:team");
    assert.deepEqual(roster()?.members, [ANN]);
    const first = roster()!.$.last.act;
    const second = await bob.transfer();
    complete(second);
    assert.equal(second.counts.find(row => row.kind === maintainerRoster.id)?.added, 0);
    assert.equal(roster()!.$.last.act, first);
    for (const one of variant.reverse ? [bob.device, ann.device, bob.device, ann.device] : [ann.device, bob.device, ann.device, bob.device]) {
      await world.finish(hub.meet(one, "git"));
      await world.finish(one.orbit.still());
    }
    if (variant.restart) { await ann.restart(); await bob.restart(); }

    const annNow = snapshot(ann.orbit()), bobNow = snapshot(bob.orbit());
    assertSame(annNow, referenceSnapshot, "Ann after the move");
    assertSame(bobNow, referenceSnapshot, "Bob after the move");
    assertSame(bobNow, annNow, "Bob against Ann");

    for (const [who, machine] of [[ANN, ann], [BOB, bob]] as const) {
      const orbit = machine.orbit();
      assert.equal(orbit.me.get(tasks, "task:30000000-0000-4000-8000-000000000001")?.status, "todo", who + " open task");
      assert.equal(orbit.me.get(tasks, "task:30000000-0000-4000-8000-000000000002")?.status, "in-progress", who + " doing task");
      const doneTask = orbit.me.get(tasks, "task:30000000-0000-4000-8000-000000000003");
      assert.equal(doneTask?.status, "done", who + " done task");
      assert.equal(doneTask?.title, "建立合成数据生成流水线 ✅", who + " done task title");
      const inReview = orbit.me.get(tasks, "task:30000000-0000-4000-8000-000000000006");
      assert.equal(inReview?.status, "in-review", who + " in-review task");
      assert.equal(inReview?.askedBy, "gh-chenmo", who + " task author");

      const root = orbit.me.get(comments, "comment:" + digest("50000000-0000-4000-8000-000000000001"));
      assert.equal(root?.said.text, "请确认这段正文位移后评论锚点仍能定位 📍", who + " comment words");
      assert.equal(root?.$.made.by?.person, "linwei", who + " comment author");

      for (const [id, title] of [
        ["40000000-0000-4000-8000-000000000001", "统一存储文件夹命名策略"],
        ["40000000-0000-4000-8000-000000000002", "历史打包验证：选择基准测试时钟格式"],
      ] as const) {
        const note = "Collaboration/records/decisions/" + id + ".md";
        assert.ok(initial.get(note)?.includes(title), who + " decision words");
        assert.equal(machine.vault.texts.get(note), initial.get(note), who + " decision stays in its original file");
      }
      const notice = orbit.store.lookUp.get(messages, "message:70000000-0000-4000-8000-000000000001" as any) as any;
      assert.equal(notice?.said.text, "请两位同事在周五前查看季度方案并完成投票。", who + " notice words");
      assert.equal(notice?.$.made.by?.person, "gh-linwei", who + " notice author");

      const reviewRows = [...orbit.me.all(reviews)];
      assert.deepEqual(reviewRows.map(row => evaluateReview(row, "current").state).sort(), ["approved", "waiting"], who + " review states");
      assert.ok(reviewRows.every(row => row.asked.includes("gh-chenmo")), who + " reviews keep who was asked");
    }

    await ann.device.close();
    await bob.device.close();
  }

  const seenByModule = new Set(readers.filter(one => (imported.get(one.collection)?.seen ?? 0) > 0).map(one => one.module));
  const exempt = new Set(["component", "notify", "inbox", "split"]);
  const uncovered = localModules.filter(name => !seenByModule.has(name) && !exempt.has(name));
  assert.deepEqual(uncovered, [], "every module that reads dev.23 records contributed imported records");
});

import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  agentEntry, collection, contract, each, either, flag, implement, key, list, maybe, named, offer, operation, Orbit, orNull, privateFile, Refusal, set, shape, text, undo, whole, writes,
  type AgentEntry, type Host, type Module, type Speaker, type Words,
} from "../../../src/kernel/index.ts";
import { collectPrivateFiles, hasPrivateFile } from "../../../src/kernel/store/schema.ts";
import { MAX_PRIVATE_FILE_BYTES, PRIVATE_FILE_RETENTION_MS, SYNC_STANDARD_BYTES } from "../../../src/kernel/store/private.ts";
import { privateFiles, type PrivateFiles } from "../../../src/contracts/services.ts";
import { createPrivateFiles } from "../../../src/platform/services/private-files.ts";
import { Disk, hash, random, Time } from "./disk.ts";

const DAY = 86_400_000;
const words = { en: "Chat", zh: "对话" };
const feature = "chat.attach";

const attachment = shape({
  file: privateFile(),
  title: text(200),
  type: text(100),
  size: whole(0, MAX_PRIVATE_FILE_BYTES),
});

const chats = collection({
  id: "chat.messages",
  key: { id: key("chat") },
  fields: {
    title: text(200),
    file: maybe(privateFile()),
    files: list(attachment, 20),
    tags: each(privateFile(), 20),
  },
  shownAs: "title",
  feature,
});

const createChat = operation({
  id: "chat.create",
  name: words,
  what: words,
  feature,
  does: "write",
  agent: "may",
  says: input => input.title,
  input: shape({
    title: text(200),
    secret: flag(),
    file: maybe(orNull(privateFile())),
    files: maybe(list(attachment, 20)),
    tags: maybe(list(privateFile(), 20)),
  }),
  output: key("chat"),
  writes: [writes(chats, { create: true })],
});

const editChat = operation({
  id: "chat.edit",
  name: words,
  what: words,
  feature,
  does: "write",
  agent: "may",
  says: () => "Edit chat",
  input: shape({ id: key("chat"), file: orNull(privateFile()) }),
  writes: [writes(chats, { fields: ["file"] })],
});

const deleteChat = operation({
  id: "chat.delete",
  name: words,
  what: words,
  feature,
  does: "write",
  agent: "may",
  says: () => "Delete chat",
  input: shape({ id: key("chat") }),
  writes: [writes(chats, { delete: true })],
});

const readFileOp = operation({
  id: "chat.readFile",
  name: words,
  what: words,
  feature,
  does: "read",
  agent: "may",
  input: shape({ name: text(100) }),
  output: shape({ found: flag(), text: text(2000), reach: text(40) }),
  uses: [privateFiles],
});

const putFileOp = operation({
  id: "chat.putFile",
  name: words,
  what: words,
  feature,
  does: "read",
  agent: "may",
  input: shape({ text: text(2000) }),
  output: shape({ name: text(100), reach: text(40) }),
  uses: [privateFiles],
});

const reachOp = operation({
  id: "chat.reach",
  name: words,
  what: words,
  feature,
  does: "reach",
  agent: "may",
  says: () => "Send externally",
  input: shape({ name: maybe(text(100)) }),
  output: shape({ ok: flag() }),
  uses: [privateFiles],
});

const chatContract = contract({
  id: "chat",
  name: words,
  collections: [chats],
  uses: [privateFiles],
  operations: { createChat, editChat, deleteChat, readFileOp, putFileOp, reachOp },
});

const agentContract = contract({
  id: "agent",
  name: { en: "Agent", zh: "智能体" },
  uses: [agentEntry, privateFiles],
});

const plainContract = contract({
  id: "plain",
  name: { en: "Plain", zh: "普通" },
});

type Carrier = NonNullable<Host["carrier"]>;
const carrierOf = (kind: NonNullable<Carrier["kind"]>, most = Number.MAX_SAFE_INTEGER, carries?: Carrier["carries"]): Carrier => ({
  kind,
  most,
  carries: carries ?? ((_path, bytes) => bytes <= most ? { yes: true } : { yes: false, why: "too-large", says: { en: "File exceeds sync plan limit.", zh: "文件超过同步方案上限。" } }),
  arrived: () => "not-yet",
  nudge() {},
});

const encode = (s: string) => new TextEncoder().encode(s);
const del = (me: Orbit["me"], id: string) => me.call(deleteChat, { id: id as `chat:${string}` }, { expect: me.get(chats, id as `chat:${string}`)!.$.revision });
const decode = (b: Uint8Array) => new TextDecoder().decode(b);

let seed = 100;
async function openApp(options: {
  disk?: Disk;
  local?: Disk;
  clock?: Time;
  team?: boolean;
  person?: string;
  carrier?: Carrier;
  privacy?: Host["privacy"];
  device?: Host["device"];
  extra?: Module[];
  older?: Module;
  startChat?: boolean;
} = {}) {
  const disk = options.disk ?? new Disk();
  const local = options.local ?? new Disk();
  const clock = options.clock ?? new Time();
  const pick = random(++seed);
  const told: Words[] = [];
  let entry!: AgentEntry;
  let chatFiles!: PrivateFiles;
  let agentUse!: (from?: Speaker) => PrivateFiles;
  let reached = 0;

  const chatModule: Module = {
    of: chatContract,
    load: async () => ({
      default: implement(chatContract, context => {
        chatFiles = context.use(privateFiles);
        return {
          operations: {
            createChat(tx, { title, secret, file, files, tags }) {
              return tx.create(chats, {
                title,
                files: files ?? [],
                ...(file !== undefined && { file }),
                ...(tags !== undefined && { tags }),
              }, { private: secret });
            },
            editChat(tx, { id, file }) {
              tx.change(chats, id, { file });
            },
            deleteChat(tx, { id }) {
              tx.delete(chats, id);
            },
            async readFileOp({ name }) {
              const svc = context.use(privateFiles);
              const bytes = await svc.get(name);
              return { found: bytes !== undefined, text: bytes ? decode(bytes) : "", reach: svc.reach };
            },
            async putFileOp({ text: body }) {
              const svc = context.use(privateFiles);
              const name = await svc.put(encode(body));
              return { name, reach: svc.reach };
            },
            reachOp: {
              async run({ name }, speaker) {
                reached++;
                if (name) await context.use(privateFiles, speaker).get(name);
                return { ok: true };
              },
            },
          },
        };
      }),
    }),
  };

  const agentModule: Module = {
    of: agentContract,
    load: async () => ({
      default: implement(agentContract, context => {
        entry = context.use(agentEntry);
        agentUse = from => context.use(privateFiles, from);
        return {};
      }),
    }),
  };

  let orbit!: Orbit;
  const host: Host = {
    disk,
    local,
    clock,
    hash: async s => hash(s),
    random: n => Array.from({ length: n }, () => pick(36).toString(36)).join(""),
    ...(options.carrier && { carrier: options.carrier }),
    ...(options.device && { device: options.device }),
    privacy: {
      tell: words => told.push(words),
      ...options.privacy,
    },
  };
  orbit = await Orbit.open(host, [options.older ?? chatModule, agentModule, ...(options.extra ?? [])], {
    person: options.person ?? "ann",
    workspace: { kind: options.team ? "team" : "solo", name: "" },
    services: [offer(privateFiles, createPrivateFiles(() => orbit?.store))],
  });
  await orbit.caughtUp();
  if (options.startChat !== false) await orbit.part("chat").start();
  await orbit.part("agent").start();
  return {
    orbit,
    me: orbit.me,
    disk,
    local,
    clock,
    told,
    entry,
    get chatFiles() { return chatFiles; },
    agentUse,
    get reached() { return reached; },
  };
}

test("privateFile() validates 64-hex digests and collects nested values across every schema combinator", () => {
  const h1 = "a".repeat(64), h2 = "b".repeat(64), h3 = "c".repeat(64), h4 = "d".repeat(64), h5 = "e".repeat(64);
  const t = privateFile();
  assert.equal(t.check(h1).ok, true);
  assert.equal(t.check("A".repeat(64)).ok, false);
  assert.equal(t.check("a".repeat(63)).ok, false);
  assert.equal(t.check("../" + h1).ok, false);

  const complex = shape({
    single: maybe(privateFile()),
    nullable: orNull(privateFile()),
    nested: maybe(list(shape({ file: privateFile(), title: text(50) }), 10)),
    byKey: maybe(named(privateFile(), 10)),
    keyed: named(text(20), 10, privateFile()),
    unique: set(privateFile()),
    choice: either(shape({ kind: text(10), file: privateFile() }), shape({ kind: text(10), note: text(20) })),
  });
  assert.equal(hasPrivateFile(complex), true);
  assert.equal(hasPrivateFile(shape({ title: text(20), count: whole(0, 100) })), false);

  const out = new Set<string>();
  collectPrivateFiles(complex, {
    single: h1,
    nullable: null,
    nested: [{ file: h2, title: "Pic" }],
    byKey: { cover: h3 },
    keyed: { [h4]: "ok" },
    unique: [h5],
    choice: { kind: "image", file: h1 },
  }, out);
  assert.deepEqual([...out].sort(), [h1, h2, h3, h4, h5]);
});

test("contract-level uses allows reading privateFiles.reach outside any operation and refuses unnamed modules", async () => {
  let plainHas = true;
  let plainError: unknown;
  const plainModule: Module = {
    of: plainContract,
    load: async () => ({
      default: implement(plainContract, context => {
        plainHas = context.has(privateFiles);
        try { context.use(privateFiles); }
        catch (error) { plainError = error; }
        return {};
      }),
    }),
  };
  const app = await openApp({ carrier: carrierOf("obsidian-sync"), extra: [plainModule] });
  await app.orbit.part("plain").start();
  assert.equal(app.chatFiles.reach, "my-devices");
  assert.equal(plainHas, false);
  assert.ok(plainError instanceof Refusal && plainError.code === "off");
  await app.orbit.close();
});

test("two devices of one person alone sync private attachments under neutral .bin names, deduplicate, warn above 5 MB, and refuse above 20 MB", async () => {
  const sharedVault = new Disk();
  const clock = new Time();
  const sync = carrierOf("obsidian-sync", SYNC_STANDARD_BYTES);

  const laptop = await openApp({ disk: sharedVault, clock, carrier: sync });
  assert.equal(laptop.chatFiles.reach, "my-devices");

  const raw = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const slice = raw.subarray(2, 7);
  const name1 = await laptop.chatFiles.put(slice);
  slice[0] = 255;
  assert.match(name1, /^[0-9a-f]{64}$/);
  assert.ok(sharedVault.binaries.has("private/files/" + name1 + ".bin"));
  assert.equal([...sharedVault.binaries.keys()].every(p => p.endsWith(".bin")), true);

  const writesBefore = sharedVault.counts.write;
  const name2 = await laptop.chatFiles.put(new Uint8Array([2, 3, 4, 5, 6]));
  assert.equal(name2, name1);
  assert.equal(sharedVault.counts.write, writesBefore);

  await laptop.me.call(createChat, {
    title: "Diagram chat",
    secret: true,
    files: [{ file: name1, title: "sketch.png", type: "image/png", size: 5 }],
  });

  const oversized = new Uint8Array(MAX_PRIVATE_FILE_BYTES + 1);
  const writesBeforeBig = sharedVault.counts.write;
  await assert.rejects(laptop.chatFiles.put(oversized), (error: unknown) => {
    assert.ok(error instanceof Refusal && error.code === "too-large");
    assert.match(error.says.en, /20 MB/);
    assert.match(error.says.zh, /20 MB/);
    return true;
  });
  assert.equal(sharedVault.counts.write, writesBeforeBig);
  assert.equal(laptop.told.length, 0);

  const sixMb = new Uint8Array(SYNC_STANDARD_BYTES + 1);
  sixMb[0] = 42;
  const largeName = await laptop.chatFiles.put(sixMb);
  assert.equal(laptop.told.length, 1);
  assert.match(laptop.told[0]!.en, /5 MB/);
  assert.match(laptop.told[0]!.en, /Obsidian Sync/);
  assert.match(laptop.told[0]!.zh, /5 MB/);
  const health = await laptop.orbit.health();
  assert.ok(health.held.some(item => item.path === "private/files/" + largeName + ".bin" && item.why === "too-large"));

  const phone = await openApp({ disk: sharedVault, clock, carrier: sync });
  assert.equal(phone.chatFiles.reach, "my-devices");
  const chatsOnPhone = [...phone.me.all(chats)];
  assert.equal(chatsOnPhone.length, 1);
  assert.equal(chatsOnPhone[0]!.files[0]!.file, name1);
  const fetched = await phone.chatFiles.get(name1);
  assert.deepEqual(fetched, new Uint8Array([2, 3, 4, 5, 6]));
  fetched![0] = 99;
  assert.deepEqual(await phone.chatFiles.get(name1), new Uint8Array([2, 3, 4, 5, 6]));

  assert.equal(phone.orbit.count().timers, 0);
  await laptop.orbit.close();
  await phone.orbit.close();
});

test("in a team with Obsidian Sync, private files stay on this device with zero trace in the vault or shared log", async () => {
  const sharedVault = new Disk();
  const app = await openApp({ disk: sharedVault, team: true, carrier: carrierOf("obsidian-sync") });
  assert.equal(app.chatFiles.reach, "this-device");

  const secret = encode("confidential PDF bytes");
  const name = await app.chatFiles.put(secret);
  await app.me.call(createChat, { title: "Private Q&A", secret: true, file: name });

  assert.equal(sharedVault.counts.write, 0);
  assert.equal(sharedVault.data.size, 0);
  assert.equal(sharedVault.binaries.size, 0);
  assert.ok(app.local.binaries.has("private/files/" + name + ".bin"));
  assert.deepEqual(await app.chatFiles.get(name), secret);
  assert.equal(app.told.some(w => /this device/i.test(w.en)), true);

  await assert.rejects(
    Promise.resolve(app.me.call(createChat, { title: "Shared note", secret: false, file: name })),
    { code: "private" },
  );
  await app.me.call(createChat, { title: "Shared note without attachment", secret: false, file: null });
  assert.ok([...sharedVault.data.keys()].some(p => p.startsWith("log/")));
  assert.ok(![...sharedVault.data.values()].some(v => v.includes(name)));

  const teammate = await openApp({ disk: sharedVault, team: true, person: "ben", carrier: carrierOf("obsidian-sync") });
  assert.equal(await teammate.chatFiles.get(name), undefined);
  assert.equal([...teammate.me.all(chats)].some(row => row.file === name), false);
  await app.orbit.close();
  await teammate.orbit.close();
});

test("reach tracks PrivateFolder single source of truth across solo Git, solo none, and team", async () => {
  const soloNone = await openApp({ carrier: carrierOf("none") });
  assert.equal(soloNone.chatFiles.reach, "this-device");
  await soloNone.orbit.close();

  const soloGit = await openApp({ carrier: carrierOf("git") });
  assert.equal(soloGit.chatFiles.reach, "this-device");
  await soloGit.orbit.close();

  const soloGitBackup = await openApp({ carrier: carrierOf("git"), privacy: { includeInBackup: true } });
  assert.equal(soloGitBackup.chatFiles.reach, "my-devices");
  await soloGitBackup.orbit.close();

  const teamGit = await openApp({ team: true, carrier: carrierOf("git"), privacy: { git: async () => "excluded" } });
  assert.equal(teamGit.chatFiles.reach, "this-device");
  await teamGit.orbit.close();
});

test("shared-answer agent runs can neither put nor get; private-answer runs can and are marked as having read private material", async () => {
  const app = await openApp({ carrier: carrierOf("obsidian-sync") });
  const secret = encode("salary slip");
  const name = await app.chatFiles.put(secret);
  const { out: privateChatId } = await app.me.call(createChat, { title: "Private chat", secret: true, file: name });
  const { out: sharedChatId } = await app.me.call(createChat, { title: "Public comment", secret: false });

  const sharedRun = app.entry.open({
    agent: { id: "alphaino" },
    from: app.me,
    signal: new AbortController().signal,
    bounds: () => ({ yes: true }),
    answer: { at: sharedChatId },
  });
  const sharedSvc = app.agentUse(sharedRun);
  const writesBefore = app.disk.counts.write;
  await assert.rejects(sharedSvc.put(encode("forbidden")), { code: "private" });
  await assert.rejects(sharedSvc.put(new Uint8Array(MAX_PRIVATE_FILE_BYTES + 10)), { code: "private" });
  await assert.rejects(sharedSvc.get(name), { code: "private" });
  await assert.rejects(Promise.resolve(sharedRun.call(readFileOp, { name })), { code: "private" });
  await assert.rejects(Promise.resolve(sharedRun.call(putFileOp, { text: "nope" })), { code: "private" });
  assert.equal(app.disk.counts.write, writesBefore);

  const privateRun = app.entry.open({
    agent: { id: "alphaino" },
    from: app.me,
    signal: new AbortController().signal,
    bounds: () => ({ yes: true }),
    answer: { at: "own-chat" },
  });
  assert.equal(app.entry.drew(privateRun), false);
  const privateSvc = app.agentUse(privateRun);
  assert.deepEqual(await privateSvc.get(name), secret);
  assert.equal(app.entry.drew(privateRun), true);
  await assert.rejects(Promise.resolve(privateRun.call(createChat, { title: "Leak to shared", secret: false })), { code: "private" });
  await assert.rejects(Promise.resolve(privateRun.call(reachOp, {})), { code: "private" });
  assert.equal(app.reached, 0);
  const privateOut = await privateRun.call(createChat, { title: "Private reply", secret: true, file: name });
  assert.ok(privateOut.out.startsWith("chat:"));

  const privateNoteRun = app.entry.open({
    agent: { id: "alphaino" },
    from: app.me,
    signal: new AbortController().signal,
    bounds: () => ({ yes: true }),
    answer: { at: privateChatId },
  });
  const readRes = await privateNoteRun.call(readFileOp, { name });
  assert.equal(readRes.out.found, true);
  assert.equal(readRes.out.text, "salary slip");
  assert.equal(app.entry.drew(privateNoteRun), true);

  const reachRun = app.entry.open({
    agent: { id: "alphaino" },
    from: app.me,
    signal: new AbortController().signal,
    bounds: () => ({ yes: true }),
    answer: { at: "own-chat" },
  });
  await assert.rejects(Promise.resolve(reachRun.call(reachOp, { name })), { code: "private" });

  await app.orbit.close();
});

test("two people on one device stay isolated across local storage, Git-excluded disk, solo-to-team upgrade, and same-Orbit calls", async () => {
  const sharedVault = new Disk();
  const rootLocal = new Disk();
  const clock = new Time();
  const photo = encode("alice-private-photo");

  const ann = await openApp({ disk: sharedVault, local: rootLocal, clock, team: true, person: "ann", carrier: carrierOf("obsidian-sync") });
  const name = await ann.chatFiles.put(photo);
  await ann.me.call(createChat, { title: "Ann chat", secret: true, file: name });

  const benInAnn = ann.orbit.as({ person: "ben" }, "window");
  assert.equal(await ann.agentUse(benInAnn).get(name), undefined);
  await assert.rejects(ann.agentUse(benInAnn).put(encode("ben-bytes")), { code: "private" });
  const benRead = await benInAnn.call(readFileOp, { name });
  assert.equal(benRead.out.found, false);
  await assert.rejects(Promise.resolve(benInAnn.call(putFileOp, { text: "ben-bytes" })), { code: "private" });
  await ann.orbit.close();

  const ben = await openApp({ disk: sharedVault, local: rootLocal, clock, team: true, person: "ben", carrier: carrierOf("obsidian-sync") });
  assert.equal(await ben.chatFiles.get(name), undefined);
  await ben.orbit.close();

  const gitVault = new Disk();
  const gitLocal = new Disk();
  const gitClock = new Time();
  const gitOpts = { disk: gitVault, local: gitLocal, clock: gitClock, team: true, carrier: carrierOf("git"), privacy: { git: async () => "excluded" as const } };

  const annGit = await openApp({ ...gitOpts, person: "ann" });
  const gitName = await annGit.chatFiles.put(photo);
  await annGit.me.call(createChat, { title: "Ann Git chat", secret: true, file: gitName });
  await annGit.orbit.close();

  const benGit = await openApp({ ...gitOpts, person: "ben" });
  assert.equal(await benGit.chatFiles.get(gitName), undefined);
  const benSame = await benGit.chatFiles.put(photo);
  assert.equal(benSame, gitName);
  const { out: benChatId } = await benGit.me.call(createChat, { title: "Ben Git chat", secret: true, file: benSame });
  await del(benGit.me, benChatId);
  await benGit.orbit.close();

  gitClock.advance(31 * DAY);
  const benLater = await openApp({ ...gitOpts, person: "ben" });
  await benLater.orbit.still();
  assert.equal(await benLater.chatFiles.get(gitName), undefined);
  assert.ok(gitVault.binaries.has("private/files/" + gitName + ".bin"));
  await benLater.orbit.close();

  const annBack = await openApp({ ...gitOpts, person: "ann" });
  assert.deepEqual(await annBack.chatFiles.get(gitName), photo);
  await annBack.orbit.close();

  const soloDisk = new Disk();
  const soloLocal = new Disk();
  const soloAnn = await openApp({ disk: soloDisk, local: soloLocal, person: "ann" });
  const soloName = await soloAnn.chatFiles.put(photo);
  await soloAnn.me.call(createChat, { title: "Solo chat", secret: true, file: soloName });
  await soloAnn.orbit.close();

  const teamAnn = await openApp({ disk: soloDisk, local: soloLocal, team: true, person: "ann", carrier: carrierOf("obsidian-sync") });
  assert.deepEqual(await teamAnn.chatFiles.get(soloName), photo);
  await teamAnn.orbit.close();

  const teamBen = await openApp({ disk: soloDisk, local: soloLocal, team: true, person: "ben", carrier: carrierOf("obsidian-sync") });
  assert.equal(await teamBen.chatFiles.get(soloName), undefined);
  await teamBen.orbit.close();
});

test("kill between file and record, kill mid-write, and record arriving before file all recover cleanly", async () => {
  const disk = new Disk();
  const local = new Disk();
  const clock = new Time();

  const crashing = await openApp({ disk, local, clock });
  disk.hook = (kind, path) => {
    if (kind === "flush" && path.includes("private/files/")) throw new Error("power loss");
  };
  await assert.rejects(crashing.chatFiles.put(encode("half-written")), { code: "failed" });
  delete disk.hook;
  assert.equal([...disk.binaries.keys()].filter(p => p.startsWith("private/files/")).length, 0);

  const orphanBytes = encode("orphan before record");
  const orphanName = await crashing.chatFiles.put(orphanBytes);
  await crashing.orbit.close();

  clock.advance(10 * DAY);
  const day10 = await openApp({ disk, local, clock });
  await day10.orbit.still();
  assert.deepEqual(await day10.chatFiles.get(orphanName), orphanBytes);
  await day10.orbit.close();

  clock.advance(21 * DAY);
  const day31 = await openApp({ disk, local, clock });
  await day31.orbit.still();
  assert.equal(await day31.chatFiles.get(orphanName), undefined);
  assert.equal(disk.binaries.has("private/files/" + orphanName + ".bin"), false);

  const laterBytes = encode("arrives later via sync");
  const probe = await openApp({ disk: new Disk(), clock });
  const laterName = await probe.chatFiles.put(laterBytes);
  await probe.orbit.close();

  await day31.me.call(createChat, { title: "Arrived first", secret: true, file: laterName });
  assert.equal(await day31.chatFiles.get(laterName), undefined);
  assert.deepEqual((await day31.orbit.health()).aside, []);

  disk.binaries.set("private/files/" + laterName + ".bin", { bytes: laterBytes, changed: clock.now() });
  assert.deepEqual(await day31.chatFiles.get(laterName), laterBytes);
  await day31.orbit.close();
});

test("full disk refuses with code full and leaves no partial file or owned marker", async () => {
  const disk = new Disk();
  const local = new Disk();
  const app = await openApp({ disk, local });
  disk.hook = (kind, path) => {
    if (kind === "write" && path.includes("private/files/")) {
      const err = Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
      throw err;
    }
  };
  await assert.rejects(app.chatFiles.put(encode("won't fit")), (error: unknown) => {
    assert.ok(error instanceof Refusal && error.code === "full");
    assert.match(error.says.en, /space/i);
    assert.match(error.says.zh, /空间/);
    return true;
  });
  assert.equal(disk.binaries.size, 0);
  await app.orbit.close();

  const teamDisk = new Disk();
  const teamLocal = new Disk();
  const teamApp = await openApp({ disk: teamDisk, local: teamLocal, team: true, carrier: carrierOf("obsidian-sync") });
  teamLocal.hook = (kind, path) => {
    if (kind === "write" && path.includes("private/files/")) throw new DOMException("quota exceeded", "QuotaExceededError");
  };
  await assert.rejects(teamApp.chatFiles.put(encode("quota full")), { code: "full" });
  assert.equal(teamLocal.binaries.size, 0);
  await teamApp.orbit.close();
});

test("same picture in two chats: deleting one keeps it; deleting both keeps through day 29 and sweeps on day 30+ on idle after start and after deletion", async () => {
  const disk = new Disk();
  const local = new Disk();
  const clock = new Time();
  const pic = encode("shared-between-two-chats");

  const app = await openApp({ disk, local, clock });
  const picName = await app.chatFiles.put(pic);
  const { out: chat1 } = await app.me.call(createChat, { title: "Chat 1", secret: true, file: picName });
  const { out: chat2 } = await app.me.call(createChat, { title: "Chat 2", secret: true, tags: [picName] });
  await del(app.me, chat1);
  await app.orbit.close();

  clock.advance(35 * DAY);
  const restarted = await openApp({ disk, local, clock, startChat: false });
  await restarted.orbit.still();
  assert.ok(disk.binaries.has("private/files/" + picName + ".bin"));

  await restarted.orbit.part("chat").start();
  await del(restarted.me, chat2);
  await restarted.orbit.still();
  assert.deepEqual(await restarted.chatFiles.get(picName), pic);

  clock.advance(29 * DAY);
  const { out: otherChat } = await restarted.me.call(createChat, { title: "Trigger deletion", secret: true });
  await del(restarted.me, otherChat);
  await restarted.orbit.still();
  assert.deepEqual(await restarted.chatFiles.get(picName), pic);

  clock.advance(2 * DAY);
  const { out: trigger2 } = await restarted.me.call(createChat, { title: "Trigger deletion 2", secret: true });
  await del(restarted.me, trigger2);
  await restarted.orbit.still();
  assert.equal(await restarted.chatFiles.get(picName), undefined);
  assert.equal(disk.binaries.has("private/files/" + picName + ".bin"), false);
  clock.advance(300_000);
  await restarted.orbit.still();
  assert.equal(restarted.orbit.count().timers, 0);

  const keepBytes = encode("restored-before-expiry");
  const keepName = await restarted.chatFiles.put(keepBytes);
  const { out: restoredId } = await restarted.me.call(createChat, { title: "Will restore", secret: true, file: keepName });
  const deleted = await del(restarted.me, restoredId);
  clock.advance(10 * DAY);
  await restarted.me.call(undo, { act: deleted.act! });
  clock.advance(25 * DAY);
  await restarted.orbit.close();

  const afterRestore = await openApp({ disk, local, clock, startChat: false });
  await afterRestore.orbit.still();
  assert.ok(disk.binaries.has("private/files/" + keepName + ".bin"));
  await afterRestore.orbit.close();
});

test("30-day sweep never touches a file when private records are unread, missing, or fail to load", async () => {
  const disk = new Disk();
  const local = new Disk();
  const clock = new Time();

  const app = await openApp({ disk, local, clock });
  const bytes = encode("protected-while-unloaded");
  const name = await app.chatFiles.put(bytes);
  disk.data.set("private/log/dev2/broken-1-1." + "0".repeat(20) + ".jsonl", "{not-json}\n");
  await app.orbit.close();

  clock.advance(PRIVATE_FILE_RETENTION_MS + DAY);
  const reopened = await openApp({ disk, local, clock, startChat: false });
  await reopened.orbit.still();
  assert.ok(disk.binaries.has("private/files/" + name + ".bin"));
  await reopened.orbit.close();

  disk.data.delete("private/log/dev2/broken-1-1." + "0".repeat(20) + ".jsonl");
  const clean = await openApp({ disk, local, clock, startChat: false });
  await clean.orbit.still();
  assert.equal(disk.binaries.has("private/files/" + name + ".bin"), false);
  await clean.orbit.close();
});

test("a damaged private file counts as missing, is named in health(), and heals when re-put", async () => {
  const disk = new Disk();
  const app = await openApp({ disk });
  const intact = encode("original-image-bytes");
  const name = await app.chatFiles.put(intact);
  const rel = "private/files/" + name + ".bin";

  const entry = disk.binaries.get(rel)!;
  const tampered = new Uint8Array(entry.bytes);
  tampered[0] = tampered[0]! ^ 0xff;
  disk.binaries.set(rel, { bytes: tampered, changed: entry.changed });

  assert.equal(await app.chatFiles.get(name), undefined);
  const brokenHealth = await app.orbit.health();
  const found = brokenHealth.aside.find(item => item.path === rel);
  assert.ok(found);
  assert.equal(found.why, "altered");
  assert.ok(found.says.en.length > 0 && found.says.zh.length > 0);

  assert.equal(await app.chatFiles.put(intact), name);
  assert.deepEqual(await app.chatFiles.get(name), intact);
  assert.deepEqual((await app.orbit.health()).aside, []);
  await app.orbit.close();
});

test("re-attaching renews local retention without rewriting the file and missing private parents block sweeping", async () => {
  const disk = new Disk();
  const local = new Disk();
  const clock = new Time();

  const app = await openApp({ disk, local, clock });
  const bytes = encode("re-attached-old-image");
  const name = await app.chatFiles.put(bytes);
  const written = disk.binaries.get(pathOf(name))!.changed;
  await app.orbit.close();

  clock.advance(28 * DAY);
  const reattach = await openApp({ disk, local, clock });
  assert.equal(await reattach.chatFiles.put(bytes), name);
  assert.equal(disk.binaries.get(pathOf(name))!.changed, written);
  await reattach.orbit.close();

  clock.advance(5 * DAY);
  const day33 = await openApp({ disk, local, clock, startChat: false });
  await day33.orbit.still();
  assert.ok(disk.binaries.has("private/files/" + name + ".bin"));
  await day33.orbit.close();

  clock.advance(26 * DAY);
  const devA = new Disk();
  const appA = await openApp({ disk: devA, clock });
  const orphan = encode("kept-when-gap-exists");
  const orphanName = await appA.chatFiles.put(orphan);
  const { out: c1 } = await appA.me.call(createChat, { title: "First", secret: true });
  await del(appA.me, c1);
  await appA.orbit.close();

  const logNames = [...devA.data.keys()].filter(p => p.startsWith("private/log/")).sort();
  assert.ok(logNames.length >= 2);
  devA.data.delete(logNames[0]!);

  clock.advance(35 * DAY);
  const gapApp = await openApp({ disk: devA, local: new Disk(), clock, startChat: false });
  await gapApp.orbit.still();
  assert.ok(devA.binaries.has("private/files/" + orphanName + ".bin"));
  await gapApp.orbit.close();
});

test("competing rival heads on a privateFile field keep both attachments past 30 days and non-run agents are refused", async () => {
  const clock = new Time();
  const diskA = new Disk();
  const devA = await openApp({ disk: diskA, clock });
  const baseBytes = encode("base-attachment");
  const baseName = await devA.chatFiles.put(baseBytes);
  const { out: chatId } = await devA.me.call(createChat, { title: "Conflict chat", secret: true, file: baseName });

  const rawAgent = devA.orbit.as({ person: "ann", agent: { id: "raw-bot" } }, "window");
  await assert.rejects(devA.agentUse(rawAgent).put(encode("nope")), { code: "private" });
  await assert.rejects(devA.agentUse(rawAgent).get(baseName), { code: "private" });

  const diskB = diskA.fork();
  const devB = await openApp({ disk: diskB, clock });

  const rivalA = await devA.chatFiles.put(encode("rival-a"));
  await devA.me.call(editChat, { id: chatId, file: rivalA });
  const rivalB = await devB.chatFiles.put(encode("rival-b"));
  await devB.me.call(editChat, { id: chatId, file: rivalB });

  for (const [k, v] of diskB.data) diskA.data.set(k, v);
  for (const [k, v] of diskB.binaries) diskA.binaries.set(k, v);
  await devA.orbit.close();
  await devB.orbit.close();

  clock.advance(35 * DAY);
  const merged = await openApp({ disk: diskA, local: new Disk(), clock });
  await merged.orbit.still();
  assert.ok(diskA.binaries.has("private/files/" + rivalA + ".bin"));
  assert.ok(diskA.binaries.has("private/files/" + rivalB + ".bin"));
  assert.equal(diskA.binaries.has("private/files/" + baseName + ".bin"), false);
  await merged.orbit.close();
});

const synced = () => ({ disk: new Disk(), local: new Disk(), clock: new Time(), carrier: carrierOf("obsidian-sync") });
const pathOf = (file: string) => "private/files/" + file + ".bin";

test("Undo a one-day-old attachment edit after an idle restart", async () => {
  const env = synced(), a = await openApp(env);
  const bytes = encode("original drawing");
  const file = await a.chatFiles.put(bytes);
  const { out: id } = await a.me.call(createChat, { title: "Plans", secret: true, file });
  env.clock.advance(35 * DAY);
  const edit = await a.me.call(editChat, { id, file: null });
  await a.orbit.close();
  env.clock.advance(DAY);
  const b = await openApp(env);
  try {
    await b.orbit.still();
    await b.me.call(undo, { act: edit.act! });
    assert.equal(b.me.get(chats, id)!.file, file, "Undo should restore the reference");
    assert.deepEqual(await b.chatFiles.get(file), bytes, "Undo restored the reference, but the original drawing disappeared");
  } finally { await b.orbit.close(); }
});

test("New device receives an older file before its private record", async () => {
  const env = synced(), a = await openApp(env);
  const file = await a.chatFiles.put(encode("photo from last month"));
  const { out: id } = await a.me.call(createChat, { title: "Trip", secret: true, file });
  await a.orbit.close();
  env.clock.advance(35 * DAY);
  const second = { ...env, disk: new Disk(), local: new Disk() };
  second.disk.binaries = env.disk.fork().binaries;
  assert.ok(second.disk.binaries.has(pathOf(file)));
  const b = await openApp(second);
  await b.orbit.still();
  assert.ok(second.disk.binaries.has(pathOf(file)), "An old mtime is not the arrival date on this device");
  await b.orbit.close();
  env.clock.advance(29 * DAY);
  second.disk.data = new Map(env.disk.data);
  const c = await openApp(second);
  try {
    await c.orbit.still();
    assert.equal(c.me.get(chats, id)!.file, file);
    env.clock.advance(2 * DAY);
    const trigger = await c.me.call(createChat, { title: "Another chat", secret: true });
    await del(c.me, trigger.out);
    await c.orbit.still();
    assert.deepEqual(await c.chatFiles.get(file), encode("photo from last month"));
  } finally { await c.orbit.close(); }
});

for (const missing of ["collection", "field"] as const) {
  test("An older build must not sweep with an unknown private " + missing, async () => {
    const env = synced(), a = await openApp(env);
    const bytes = encode("scan of sources"), file = await a.chatFiles.put(bytes);
    const { out: id } = await a.me.call(createChat, { title: "Sources", secret: true, tags: [file] });
    await a.orbit.close();
    const legacy = collection({
      id: missing === "collection" ? "chat.drafts" : "chat.messages",
      key: { id: key("chat") },
      fields: { title: text(200), file: maybe(privateFile()), files: list(attachment, 20) },
      shownAs: "title", feature,
    });
    const old = contract({ id: "chat", name: words, collections: [legacy] });
    const older = { of: old, load: async () => ({ default: implement(old, () => ({})) }) };
    env.clock.advance(35 * DAY);
    const local = missing === "collection" ? new Disk() : env.local;
    for (const days of [0, 31]) {
      env.clock.advance(days * DAY);
      const b = await openApp({ ...env, local, older, startChat: false });
      await b.orbit.still();
      await b.orbit.close();
      assert.ok(env.disk.binaries.has(pathOf(file)), "Unknown data still owns the scan");
    }
    const c = await openApp(env);
    try {
      assert.deepEqual(c.me.get(chats, id)!.tags, [file]);
      assert.deepEqual(await c.chatFiles.get(file), bytes);
    } finally { await c.orbit.close(); }
  });
}

test("Undo after a transient forward clock jump during a restart", async () => {
  const env = synced(), a = await openApp(env);
  const bytes = encode("just attached");
  const file = await a.chatFiles.put(bytes);
  const { out: id } = await a.me.call(createChat, { title: "Draft", secret: true, file });
  env.clock.advance(DAY);
  const gone = await del(a.me, id);
  await a.orbit.close();
  env.clock.advance(DAY);
  const correct = env.clock.now();
  assert.ok(env.disk.binaries.has(pathOf(file)));
  env.clock.advance(45 * DAY);
  const b = await openApp(env);
  await b.orbit.still();
  assert.ok(env.disk.binaries.has(pathOf(file)), "One boot with a fast clock must not empty the trash");
  await b.orbit.close();
  env.clock.date = correct;
  const c = await openApp(env);
  try {
    await c.me.call(undo, { act: gone.act! });
    assert.equal(c.me.get(chats, id)!.file, file);
    assert.deepEqual(await c.chatFiles.get(file), bytes);
  } finally { await c.orbit.close(); }
});

test("A replacement starts the Undo window when the last reference changes, not at upload", async () => {
  const env = synced(), a = await openApp(env);
  const bytes = encode("first version"), file = await a.chatFiles.put(bytes);
  const { out: id } = await a.me.call(createChat, { title: "Design", secret: true, file });
  env.clock.advance(35 * DAY);
  const next = await a.chatFiles.put(encode("second version"));
  await a.me.call(editChat, { id, file: next });
  await a.orbit.close();
  env.clock.advance(29 * DAY);
  const b = await openApp(env);
  try {
    await b.orbit.still();
    assert.deepEqual(await b.chatFiles.get(file), bytes);
    env.clock.advance(2 * DAY);
    const trigger = await b.me.call(createChat, { title: "Another chat", secret: true });
    await del(b.me, trigger.out);
    await b.orbit.still();
    assert.equal(await b.chatFiles.get(file), undefined);
    assert.deepEqual(await b.chatFiles.get(next), encode("second version"));
  } finally { await b.orbit.close(); }
});

test("An old file arriving without its log gets one local grace period across restarts", async () => {
  const env = synced(), a = await openApp(env);
  const file = await a.chatFiles.put(encode("no record yet"));
  await a.orbit.close();
  const second = { ...env, local: new Disk(), disk: env.disk.fork() };
  for (const [days, kept] of [[35, true], [29, true], [2, false]] as const) {
    env.clock.advance(days * DAY);
    const b = await openApp(second);
    await b.orbit.still();
    await b.orbit.close();
    assert.equal(second.disk.binaries.has(pathOf(file)), kept);
  }
});

test("One late boot stages expired trash; another idle a day later confirms expiry", async () => {
  const env = synced(), a = await openApp(env);
  const file = await a.chatFiles.put(encode("old draft"));
  const { out: id } = await a.me.call(createChat, { title: "Draft", secret: true, file });
  await del(a.me, id);
  await a.orbit.close();
  for (const [days, kept] of [[31, true], [0, true], [1, false]] as const) {
    env.clock.advance(days * DAY);
    const b = await openApp(env);
    await b.orbit.still();
    await b.orbit.close();
    assert.equal(env.disk.binaries.has(pathOf(file)), kept);
  }
});

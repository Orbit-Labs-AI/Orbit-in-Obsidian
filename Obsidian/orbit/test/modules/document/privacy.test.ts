import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { privacy, type PrivacyClassifier } from "../../../src/contracts/context.ts";
import { comments, threads } from "../../../src/contracts/comment.ts";
import { ensureFile, fileKey, fileRegister, getFile, pagePrivacy, registeredFiles, type FileKey, type FileRegister } from "../../../src/contracts/document.ts";
import { agentEntry, contract, files, implement, offer, operation, shape, text, updateSettings, writes, type AgentEntry, type Module } from "../../../src/kernel/index.ts";
import { guardModule, privateFolder, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { Device, World } from "../../kit/world/world.ts";
import { documentEntry, expectState, VaultDevice, VaultFiles } from "./harness.ts";
import preview from "./preview-a9fef3178.json" with { type: "json" };

test("privacy checks never clean away ambiguous separators before deciding", { tags: ["document.move-tracking"] }, () => {
  const solo = { kind: "solo" } as const;
  strictEqual(pagePrivacy(solo, "Notes//Page.MD"), "unknown");
  strictEqual(pagePrivacy(solo, "Notes/\\Page.MD"), "unknown");
  strictEqual(pagePrivacy(solo, "Notes\\Private\\Page.MD"), "private");
  strictEqual(pagePrivacy(solo, "Notes\\Page.MD"), "shared");
});

const add = operation({
  id: "comment.add", feature: "comment.write", does: "write", agent: "may",
  name: { en: "Comment", zh: "评论" }, what: { en: "Attach a comment to a file.", zh: "为文件添加评论。" },
  input: shape({ path: text(500), body: text(500) }), output: fileKey,
  with: [ensureFile], writes: [writes(threads, { create: true }), writes(comments, { create: true })],
  says: ({ body }) => body,
});
const talk = contract({ id: "comment", fixed: true, collections: [threads, comments], operations: { add } });
const writer: Module = {
  of: talk,
  load: async () => ({
    default: implement(talk, context => ({
      operations: {
        add(tx, { path, body }) {
          const { file } = tx.do(ensureFile, { path });
          const scope = { private: pagePrivacy(context.workspace, path) === "private" };
          const thread = tx.create(threads, { on: file, anchors: [], last: null }, scope);
          tx.create(comments, { thread, said: { text: body, names: [] } }, scope);
          return file;
        },
      },
    })),
  }),
};

class CommentDevice extends VaultDevice {
  constructor(world: World, person = "ada") {
    super(world, [writer], person);
  }

  override async open() {
    const orbit = await super.open();
    await this.world.finish(orbit.part(talk.id).start());
    await this.world.run();
    return orbit;
  }
}

function log(device: VaultDevice, prefix = "log/") {
  return device.disk.names(prefix).map(name => device.disk.peek(name)).join("");
}

function copy(source: VaultDevice, person: string) {
  const next = new CommentDevice(source.world, person);
  for (const name of source.disk.names()) {
    if (person === source.person || name.startsWith("log/")) next.disk.put(name, source.disk.peek(name)!);
  }
  return next;
}

async function comment(device: VaultDevice, path: string, body: string) {
  const { out } = await device.world.finish(device.orbit.me.call(add, { path, body }));
  await device.world.run();
  return out;
}

function words(device: VaultDevice, keys: readonly FileKey[]) {
  const { me } = device.orbit;
  return [...me.all(comments)].flatMap(row => {
    const thread = row.thread && me.get(threads, row.thread);
    if (!thread || !keys.includes(thread.on as FileKey)) return [];
    strictEqual(row.$.private, thread.$.private);
    strictEqual(row.$.private, me.get(registeredFiles, thread.on as FileKey)?.$.private);
    return [row.said.text];
  }).sort();
}

test("The first lookup of a private preview note reports it present only to the owner while its private key is pending", { tags: ["document.move-tracking"] }, async () => {
  const path = "私有/Pay.md", file = "file:x07b32bd9g";
  for (const who of ["owner", "path", "agent", "colleague", "register"]) {
    const world = new World(6908), vault = new VaultFiles(() => world.now, () => {});
    const device = new class extends Device {
      override setup() { return { ...super.setup(), services: [offer(files, vault.service)] }; }
    }(world, [documentEntry], "ada");
    for (const [name, contents] of Object.entries(preview)) device.disk.put(name, contents);
    vault.seed(path, "Pay", 1000);
    const orbit = await device.open();
    if (who === "register") {
      const states: string[] = [];
      const stop = orbit.me.items(fileRegister, items => {
        const register = items[0]?.code;
        if (register) states.push(register.about(file, orbit.me).is);
      });
      await world.finish(orbit.still());
      stop();
      strictEqual(states[0], "unknown");
    } else {
      const reader = who === "agent" ? orbit.as({ person: "ada", agent: { id: "bot" } }, "agent")
        : who === "colleague" ? orbit.as({ person: "ben" }, "window") : orbit.me;
      const { out } = await world.finish(reader.call(getFile, who === "path" ? { path } : { file }));
      if (who === "owner" || who === "path") {
        strictEqual(out.is, "here");
        strictEqual(out.private, true);
        strictEqual(out.path, path);
      } else {
        strictEqual(out.is, "deleted");
        strictEqual(out.path, null);
        deepStrictEqual(out.keys, [file]);
      }
    }
    await world.finish(orbit.still());
    const settled = (await world.finish(orbit.me.call(getFile, { file }))).out;
    strictEqual(settled.is, "here");
    strictEqual(settled.keys.length, 2);
    await device.close();
  }
});

test("Opening the preview store restores discussions before a command, only for notes on this device, and only once", { tags: ["document.move-tracking"] }, async () => {
  const world = new World(6653), device = new CommentDevice(world);
  const path = "私有/Pay.md", old = "file:x07b32bd9g";
  for (const [name, contents] of Object.entries(preview)) device.disk.put(name, contents);
  const shared = log(device);
  await device.open();
  strictEqual((await device.register()).about(old, device.orbit.me).is, "deleted");
  strictEqual(log(device, "private/log/"), "");
  await device.close();
  device.vault.seed(path, "Pay", 1000);
  await device.open();
  const register = await device.register();
  const current = register.keyOf(path, device.orbit.me);
  ok(current && current !== old);
  deepStrictEqual(register.keysOf(path, device.orbit.me), [current, old]);
  strictEqual(expectState(register.about(old, device.orbit.me), "here").private, true);
  deepStrictEqual(words(device, register.keysOf(path, device.orbit.me)), ["Before the update"]);
  strictEqual(log(device), shared);
  const acts = await device.countActs();
  const privateLog = log(device, "private/log/");
  ok(privateLog.includes(old) && privateLog.includes(current));
  await device.close();
  await device.open();
  deepStrictEqual((await device.register()).keysOf(path, device.orbit.me), [current, old]);
  strictEqual(await device.countActs(), acts);
  strictEqual(log(device, "private/log/"), privateLog);
  strictEqual(log(device), shared);
  strictEqual(device.orbit.problems.length, 0);
  await device.close();
});

for (const scenario of ["preview a9fef3178", "move in", "move out", "make a folder private"] as const) {
  test(`The owner can still read both discussions after ${scenario}, on restart and on another device`, { tags: ["document.move-tracking"] }, async () => {
    const world = new World(6434), d = new CommentDevice(world);
    const mine = "私有/Pay.md", shared = "Work/Pay.md", out = scenario === "move out";
    const path = out ? shared : mine, start = out || scenario === "preview a9fef3178" ? mine : shared;
    d.vault.seed(start, "Pay", 1000);
    if (scenario === "preview a9fef3178") for (const [name, data] of Object.entries(preview)) d.disk.put(name, data);
    const before = new Map(d.disk.names("log/").map(name => [name, d.disk.peek(name)]));
    await d.open();
    let old: FileKey;
    if (scenario === "preview a9fef3178") {
      old = "file:x07b32bd9g";
      deepStrictEqual(words(d, [old]), ["Before the update"]);
    } else {
      old = await comment(d, start, "Before the update");
      if (scenario === "make a folder private") {
        d.vault.seed("Work/Other.md", "Other");
        const other = await comment(d, "Work/Other.md", "Unrelated");
        d.vault.moveFolder("Work", "私有");
        await world.run();
        ok((await d.register()).keysOf("私有/Other.md", d.orbit.me).includes(other));
      } else ok(d.vault.rename(start, path));
      await world.run();
    }

    const current = await comment(d, path, "After the update");
    ok(current !== old);
    const personal = out ? old : current, common = out ? current : old;
    const check = async (device: VaultDevice) => {
      const register = await device.register();
      const keys = [current, old];
      strictEqual(register.keyOf(path, device.orbit.me), current);
      deepStrictEqual(register.keysOf(path, device.orbit.me), keys);
      deepStrictEqual(words(device, keys), ["After the update", "Before the update"]);
      for (const key of keys) {
        const about = expectState(register.about(key, device.orbit.me), "here");
        strictEqual(about.key, current);
        strictEqual(about.path, path);
        strictEqual(about.private, !out);
        deepStrictEqual(about.keys, keys);
        deepStrictEqual(register.keysOf(key, device.orbit.me), keys);
        strictEqual(register.canonical(key, device.orbit.me), current);
        const answer = (await world.finish(device.orbit.me.call(getFile, { file: key }))).out;
        strictEqual(answer.is, "here");
        strictEqual(answer.path, path);
        strictEqual(answer.private, !out);
        deepStrictEqual(answer.keys, keys);
      }
      ok(register.same(current, old, device.orbit.me));
      const bot = device.orbit.as({ person: "ben", agent: { id: "bot" } }, "agent");
      const hidden = (await world.finish(bot.call(getFile, { file: personal }))).out;
      strictEqual(hidden.is, "unknown");
      const visible = (await world.finish(bot.call(getFile, { file: common }))).out;
      strictEqual(visible.is, out ? "here" : "deleted");
      deepStrictEqual(visible.keys, [common]);
      ok(!JSON.stringify(visible).includes(mine));
      deepStrictEqual(register.keysOf(path, device.orbit.me), keys);
      strictEqual(device.orbit.problems.length, 0);
    };
    await check(d);
    await d.close();
    await d.open();
    await check(d);
    const other = copy(d, "ada");
    other.vault.seed(path, "Pay", 1000);
    await other.open();
    await check(other);
    await other.close();

    for (const [name, contents] of before) strictEqual(d.disk.peek(name), contents);
    const extra = d.disk.names("log/").filter(name => !before.has(name)).map(name => d.disk.peek(name)).join("");
    for (const token of [personal, mine, out ? "Before the update" : "After the update"]) ok(!extra.includes(token), token);
    ok(log(d, "private/log/").includes(personal));
    const colleague = copy(d, "ben");
    if (out) colleague.vault.seed(path, "Pay", 1000);
    await colleague.open();
    const theirs = await colleague.register();
    deepStrictEqual(theirs.keysOf(common, colleague.orbit.me), [common]);
    strictEqual(theirs.about(common, colleague.orbit.me).is, out ? "here" : "deleted");
    strictEqual(theirs.about(personal, colleague.orbit.me).is, "unknown");
    deepStrictEqual(words(colleague, [common, personal]), [out ? "After the update" : "Before the update"]);
    ok(!log(colleague).includes(personal));
    await colleague.close();
    await d.close();
  });
}

test("A colleague renaming a formerly private note cannot strand the owner's private discussion", { tags: ["document.move-tracking"] }, async () => {
  const world = new World(6759), owner = new CommentDevice(world);
  const mine = "Private/Note.md", shared = "Work/Report.md", next = "Work/Archived report.md";
  owner.vault.seed(mine, "report", 1000);
  await owner.open();
  const register = await owner.register();
  const personal = await comment(owner, mine, "Only for me");
  ok(owner.vault.rename(mine, shared));
  await world.run();
  const common = await comment(owner, shared, "For everyone");
  deepStrictEqual(register.keysOf(shared, owner.orbit.me), [common, personal]);
  const colleague = copy(owner, "ben");
  colleague.vault.seed(shared, "report", 1000);
  await colleague.open();
  ok(colleague.vault.rename(shared, next));
  await world.run();
  strictEqual((await colleague.register()).keyOf(next, colleague.orbit.me), common);
  ok(owner.vault.rename(shared, next, { is: "carrier" }));
  await world.run();
  for (const name of colleague.disk.names("log/")) {
    if (!owner.disk.peek(name)) owner.disk.put(name, colleague.disk.peek(name)!);
  }
  await world.run();
  const check = (reg: typeof register) => {
    deepStrictEqual(reg.keysOf(next, owner.orbit.me), [common, personal]);
    strictEqual(expectState(reg.about(personal, owner.orbit.me), "here").path, next);
    deepStrictEqual(words(owner, reg.keysOf(next, owner.orbit.me)), ["For everyone", "Only for me"]);
  };
  check(register);
  strictEqual(log(owner), log(colleague));
  ok(!log(owner).includes(personal));
  ok(log(owner, "private/log/").includes(common));
  await owner.close();
  await owner.open();
  check(await owner.register());
  strictEqual(owner.orbit.problems.length, 0);
  await owner.close();
  await colleague.close();
});

test("Repeated moves, even to different private paths, reuse the same two keys", { tags: ["document.move-tracking"] }, async () => {
  const world = new World(6403), d = new CommentDevice(world);
  d.vault.seed("Plan.md", "Plans");
  await d.open();
  const first = await comment(d, "Plan.md", "First");
  const register = await d.register();
  let second: FileKey | undefined;
  for (const path of ["Private/One.md", "私人/Two.md", "Private/Three.md"]) {
    ok(d.vault.rename("Plan.md", path));
    await world.run();
    second ??= register.keyOf(path, d.orbit.me);
    ok(second);
    deepStrictEqual(register.keysOf(path, d.orbit.me), [second, first]);
    ok(d.vault.rename(path, "Plan.md"));
    await world.run();
    deepStrictEqual(register.keysOf("Plan.md", d.orbit.me), [first, second]);
  }
  strictEqual([...d.orbit.me.all(registeredFiles)].length, 2);
  strictEqual(d.orbit.problems.length, 0);
  await d.close();
});

test("the packet classifier follows the live file into a private folder and never calls a missing source shared", { tags: ["context.privacy", "document.move-tracking"] }, async () => {
  const world = new World(), d = new VaultDevice(world);
  const start = "Plans/Launch.md", end = "Private/Launch.md";
  d.vault.seed(start, "Under wraps", 1_000);
  const orbit = await d.open();
  const { out: { file } } = await world.finish(orbit.me.call(ensureFile, { path: start }));
  let provider: PrivacyClassifier | undefined;
  const stop = orbit.me.items(privacy, items => { provider = items.find(item => item.module === "document")?.code; });
  await world.finish(orbit.still());
  stop();
  ok(provider);
  strictEqual(await provider.classify(file, start), "shared");
  strictEqual(await provider.classify(file), "unknown");
  strictEqual(await provider.classify("file:missing", start), "unknown");
  ok(d.vault.rename(start, end));
  await world.run();
  strictEqual(await provider.classify(file, end), "private");
  strictEqual(await provider.classify(file, start), "private");
  d.vault.remove(end);
  await world.run();
  strictEqual(await provider.classify(file, end), "unknown");
  await d.close();
});

test("first lookup right after startup with lazy guard classifies solo and configured team notes without waiting for a frame", { tags: ["document.move-tracking", "guard.private-folder"] }, async t => {
  const guardEntry: Module = { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") };
  for (const kind of ["solo", "team"] as const) {
    const world = new World(8301), vault = new VaultFiles(() => world.now, () => {});
    const note = kind === "solo" ? "Notes/Private/Chart.md" : "Notes/Harbour.md";
    vault.seed(note, "# Note\n", 1_000);
    vault.seed("Notes/Plain.md", "# Plain\n", 1_000);
    const makeDevice = () => new class extends Device {
      override host() { return { ...super.host(), privacy: { tell: () => {} } }; }
      override setup() { return { ...super.setup(), workspace: { kind, name: "Harbour" }, services: [offer(files, vault.service)] }; }
    }(world, [guardEntry, documentEntry], "ada");
    const device = makeDevice();
    await device.open();
    if (kind === "team") {
      await world.finish(device.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
      await device.close();
      await device.open();
    }
    t.after(() => device.close());
    strictEqual(device.orbit.part(guardModule.id).state, "idle");
    strictEqual(device.orbit.part("document").state, "idle");
    const { out } = await world.finish(device.orbit.me.call(ensureFile, { path: note }));
    ok(out.file);
    strictEqual(device.orbit.me.get(registeredFiles, out.file)?.$.private, kind === "solo");
    let found: FileRegister | undefined;
    const stop = device.orbit.me.items(fileRegister, items => { found = items[0]?.code; });
    stop();
    ok(found);
    strictEqual(found.privacy(note, device.orbit.me), kind === "solo" ? "private" : "shared");
    strictEqual(found.privacy("Notes/Plain.md", device.orbit.me), "shared");
  }
});

test("when the guard has not answered, privacy stays unknown, stores nothing as private, hides from others, and self-corrects when the guard arrives", { tags: ["document.move-tracking", "guard.private-folder"] }, async t => {
  const world = new World(8302), vault = new VaultFiles(() => world.now, () => {});
  const sharedPath = "Notes/Harbour.md";
  vault.seed(sharedPath, "# Shared\n", 1_000);
  let ready = false;
  let realGuard: Guard | undefined;
  let agentApi!: AgentEntry;
  const agentContract = contract({ id: "agent", name: { en: "Agent", zh: "智能体" }, uses: [agentEntry] });
  const agentMod: Module = {
    of: agentContract,
    load: async () => ({ default: implement(agentContract, ctx => { agentApi = ctx.use(agentEntry); return {}; }) }),
  };
  const flakyGuard: Module = {
    of: guardModule,
    load: async () => {
      if (!ready) throw new Error("guard not ready yet");
      const mod = await import("../../../src/modules/guard/index.ts");
      return {
        default: (ctx, caller) => {
          const handlers = mod.default(ctx, caller);
          return Promise.resolve(handlers).then(h => {
            realGuard = h.gives?.["guard.check"] as Guard;
            return h;
          });
        },
      };
    },
  };
  const device = new class extends Device {
    override host() { return { ...super.host(), privacy: { tell: () => {} } }; }
    override setup() { return { ...super.setup(), workspace: { kind: "team" as const, name: "Harbour" }, services: [offer(files, vault.service)] }; }
  }(world, [flakyGuard, documentEntry, agentMod], "ada");
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  await world.finish(orbit.part("agent").start());
  await world.finish(orbit.part("document").start());
  let register: FileRegister | undefined;
  const stop = orbit.me.items(fileRegister, items => { register = items[0]?.code; });
  t.after(stop);
  ok(register);
  let notifications = 0;
  const stopWatch = register.watch(() => { notifications++; });
  t.after(stopWatch);

  strictEqual(register.privacy(sharedPath, orbit.me), "unknown");
  await rejects(world.finish(orbit.me.call(ensureFile, { path: sharedPath })), { code: "private" });
  strictEqual(device.disk.names("private/log/").length, 0);
  strictEqual(device.local.names("private/log/").length, 0);
  strictEqual([...orbit.me.all(registeredFiles)].length, 0);

  const sharedRun = agentApi.open({
    from: orbit.me,
    agent: { id: "reader" },
    signal: new AbortController().signal,
    bounds: () => ({ yes: true }),
    answer: { at: "comment:shared" },
  });
  strictEqual((await world.finish(sharedRun.call(getFile, { path: sharedPath }))).out.is, "unknown");

  ready = true;
  (orbit.part(guardModule.id) as { failure?: unknown }).failure = undefined;
  await world.finish(orbit.part(guardModule.id).start());
  await world.finish(orbit.still());
  ok(realGuard);
  ok(notifications > 0);
  strictEqual(register.privacy(sharedPath, orbit.me), "shared");
  const created = (await world.finish(orbit.me.call(ensureFile, { path: sharedPath }))).out.file;
  strictEqual(orbit.me.get(registeredFiles, created)?.$.private, false);
  strictEqual((await world.finish(sharedRun.call(getFile, { file: created }))).out.is, "here");
});

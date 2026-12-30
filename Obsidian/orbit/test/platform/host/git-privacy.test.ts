import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  collection, contract, implement, kernelErase, key, operation, Orbit, shape, text, writes,
  type KernelErase, type Module,
} from "../../../src/kernel/index.ts";
import type { Host } from "../../../src/kernel/store/host.ts";
import { PrivateFolder } from "../../../src/kernel/store/private.ts";
import { Refusal } from "../../../src/kernel/store/schema.ts";
import { computer } from "../../../src/platform/desktop/disk.ts";
import { GitCarrier } from "../../../src/platform/desktop/git-carrier/index.ts";
import { device, hash, random } from "../../../src/platform/host/device.ts";
import { kernel, type Host as PlatformHost } from "../../../src/platform/host/kernel.ts";
import type { Local } from "../../../src/platform/host/local.ts";
import { vaultPrivacy } from "../../../src/platform/host/privacy.ts";
import { offline } from "../../../src/platform/host/storage.ts";
import { Time } from "../../kernel/store/disk.ts";

const signal = AbortSignal.timeout(30_000);
const proof = (answer: "excluded" | "tracked" | "history" | "missing") => ({ privateFolderProof: async () => answer });
const refused = (error: unknown) => error instanceof Refusal && error.reason === "private";

function running(privacy: Host["privacy"], kind: "git" | "folder" = "git") {
  const disk = { read: async () => undefined, write: async () => {}, remove: async () => {} };
  const local = { read: async () => undefined, write: async () => {}, remove: async () => {} };
  return { host: { disk, local, clock: { now: () => 0 }, carrier: { kind }, privacy } as unknown as Host, disk, local };
}

test("a Git team keeps private work in the vault once Git proves the private folders are excluded", { tags: ["guard.private-folder"] }, async () => {
  const told: unknown[] = [];
  const { host, disk } = running(vaultPrivacy(proof("excluded"), () => "git", signal, words => told.push(words)));
  assert.equal(await new PrivateFolder(host, "ada").destination(), disk);
  assert.deepEqual(told, []);
});

test("a Git team without a proof, or with any other proof, writes nothing private", { tags: ["guard.private-folder"] }, async () => {
  for (const source of [undefined, proof("tracked"), proof("history"), proof("missing")]) {
    const { host } = running(vaultPrivacy(source, () => "git", signal, () => {}));
    await assert.rejects(new PrivateFolder(host, "ada").destination(), refused);
  }
});

test("a proof that fails is no proof", { tags: ["guard.private-folder"] }, async () => {
  const { host } = running(vaultPrivacy({ privateFolderProof: async () => { throw new Error("git is gone"); } }, () => "git", signal, () => {}));
  await assert.rejects(new PrivateFolder(host, "ada").destination(), refused);
});

test("Obsidian Sync keeps private work on this device even while Git backs the vault up", { tags: ["guard.private-folder"] }, async () => {
  const told: unknown[] = [];
  const { host, local } = running(vaultPrivacy(proof("excluded"), () => "obsidian-sync", signal, words => told.push(words)));
  assert.equal(await new PrivateFolder(host, "ada").destination(), local);
  assert.equal(told.length, 1);
});

test("Obsidian Sync switched on after start moves private work back to this device", { tags: ["guard.private-folder"] }, async () => {
  let method: string | undefined = "git";
  const told: unknown[] = [];
  const { host, disk, local } = running(vaultPrivacy(proof("excluded"), () => method, signal, words => told.push(words)));
  assert.equal(await new PrivateFolder(host, "ada").destination(), disk);
  method = "obsidian-sync";
  assert.equal(await new PrivateFolder(host, "ada").destination(), local);
  assert.equal(told.length, 1);
});

test("a vault that Git does not carry asks Git for nothing", { tags: ["guard.private-folder"] }, async () => {
  let asked = 0;
  const { host, local } = running(vaultPrivacy({ privateFolderProof: async () => { asked++; return "excluded" as const; } }, () => undefined, signal, () => {}), "folder");
  assert.equal(await new PrivateFolder(host, "ada").destination(), local);
  assert.equal(asked, 0);
});

test("an ordinary member in a TeamHub Git team saves private work without any button, keeps it across restart, and git add -A takes nothing", { tags: ["guard.private-folder"] }, async t => {
  const root = await mkdtemp(join(tmpdir(), "orbit-member-private-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const runGit = (args: string[]) => new Promise<string>((resolve, reject) => {
    execFile("git", ["-c", "user.name=Maintainer", "-c", "user.email=m@example.invalid", "-c", "core.hooksPath=/dev/null", ...args],
      { cwd: root, timeout: 10_000, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } },
      (error, stdout) => error ? reject(error) : resolve(stdout.trimEnd()));
  });
  await runGit(["init", "-b", "work", root]);
  const teamHubGitignore = [".obsidian/*", ".trash/", ".DS_Store", "私有/", ""].join("\n");
  await writeFile(join(root, ".gitignore"), teamHubGitignore);
  await writeFile(join(root, "Note.md"), "shared\n");
  await runGit(["add", "-A"]);
  await runGit(["commit", "-m", "TeamHub initial"]);

  const notes = collection({
    id: "chat.notes",
    key: { id: key("note") },
    fields: { title: text(200) },
    shownAs: "title",
    feature: "chat.save",
  });
  const save = operation({
    id: "chat.save",
    name: { en: "Save", zh: "保存" },
    what: { en: "Save", zh: "保存" },
    feature: "chat.save",
    does: "write",
    agent: "may",
    says: input => input.title,
    input: shape({ title: text(200) }),
    output: key("note"),
    writes: [writes(notes, { create: true })],
  });
  const chatContract = contract({
    id: "chat",
    name: { en: "Chat", zh: "对话" },
    collections: [notes],
    operations: { save },
  });
  const chatModule: Module = {
    of: chatContract,
    load: async () => ({
      default: implement(chatContract, () => ({
        operations: {
          save(tx, { title }) {
            return tx.create(notes, { title }, { private: true });
          },
        },
      })),
    }),
  };

  const map = new Map<string, unknown>();
  const local: Local = {
    async read(keys) { return new Map(keys.filter(k => map.has(k)).map(k => [k, map.get(k)])); },
    async keys(prefix) { return [...map.keys()].filter(k => k.startsWith(prefix)); },
    async write(put, remove = []) {
      for (const k of remove) map.delete(k);
      for (const [k, v] of put) map.set(k, v);
    },
  };
  const dev = await device(local);

  const openBob = async () => {
    const carrier = new GitCarrier({
      root,
      clock: new Time(),
      configDir: ".obsidian",
      deviceDir: async () => assert.fail("no device dir needed"),
    });
    const files = computer(root);
    const host: PlatformHost = {
      local,
      ...offline({ ...files, watch() {} }, () => "git"),
      device: dev,
      person: { id: "bob", name: "Bob" },
      clock: new Time(),
      lacks: null,
      form: "computer",
      hash,
      random,
      privacy: vaultPrivacy(carrier, () => "git", signal, () => {}, { workspace: "team", hasGitDir: async () => true }),
    };
    const orbit = await Orbit.open(kernel(host), [chatModule], {
      person: "bob",
      workspace: { kind: "team", name: "TeamHub" },
    });
    await orbit.caughtUp();
    await orbit.part("chat").start();
    return orbit;
  };

  const first = await openBob();
  const saved = await first.me.call(save, { title: "Private AlphainO chat" });
  assert.equal(first.me.get(notes, saved.out)?.title, "Private AlphainO chat");
  await first.close();

  assert.equal(await readFile(join(root, ".gitignore"), "utf8"), teamHubGitignore);
  assert.ok((await readFile(join(root, ".git", "info", "exclude"), "utf8")).includes("/Orbit-Ob/private/"));
  await runGit(["add", "-A"]);
  assert.equal(await runGit(["diff", "--cached", "--name-only"]), "");

  const second = await openBob();
  assert.equal(second.me.get(notes, saved.out)?.title, "Private AlphainO chat");
  await second.close();
});

test("asking for erase environment or startup check never writes info/exclude, even without privateHistory", { tags: ["guard.private-folder"] }, async t => {
  const root = await mkdtemp(join(tmpdir(), "orbit-ask-readonly-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const runGit = (args: string[]) => new Promise<string>((resolve, reject) => {
    execFile("git", ["-c", "user.name=Maintainer", "-c", "user.email=m@example.invalid", "-c", "core.hooksPath=/dev/null", ...args],
      { cwd: root, timeout: 10_000, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } },
      (error, stdout) => error ? reject(error) : resolve(stdout.trimEnd()));
  });
  await runGit(["init", "-b", "work", root]);
  await writeFile(join(root, ".gitignore"), ".obsidian/*\n");
  await writeFile(join(root, "Note.md"), "shared\n");
  await runGit(["add", "-A"]);
  await runGit(["commit", "-m", "Init"]);
  const exclude = join(root, ".git", "info", "exclude");
  await rm(exclude, { force: true });

  const carrier = new GitCarrier({
    root,
    clock: new Time(),
    configDir: ".obsidian",
    deviceDir: async () => assert.fail("no device dir needed"),
  });

  assert.equal(await carrier.privateFolderProof(signal), "missing");
  await assert.rejects(lstat(exclude), { code: "ENOENT" });

  const withHistory = vaultPrivacy(carrier, () => "git", signal, () => {}, { workspace: "team", hasGitDir: async () => true });
  assert.equal(await withHistory.privateHistory?.(), "missing");
  assert.equal(await withHistory.git?.(), "missing");
  await assert.rejects(lstat(exclude), { code: "ENOENT" });

  const withoutHistory = vaultPrivacy(carrier, () => "git", signal, () => {});
  assert.equal(withoutHistory.privateHistory, undefined);

  let eraseSvc!: KernelErase;
  const inspectorContract = contract({
    id: "store",
    name: { en: "Store", zh: "存储" },
    uses: [kernelErase],
  });
  const inspectorModule: Module = {
    of: inspectorContract,
    load: async () => ({
      default: implement(inspectorContract, context => {
        eraseSvc = context.use(kernelErase);
        return {};
      }),
    }),
  };
  const map = new Map<string, unknown>();
  const local: Local = {
    async read(keys) { return new Map(keys.filter(k => map.has(k)).map(k => [k, map.get(k)])); },
    async keys(prefix) { return [...map.keys()].filter(k => k.startsWith(prefix)); },
    async write(put, remove = []) {
      for (const k of remove) map.delete(k);
      for (const [k, v] of put) map.set(k, v);
    },
  };
  const files = computer(root);
  const host: PlatformHost = {
    local,
    ...offline({ ...files, watch() {} }, () => "git"),
    device: await device(local),
    person: { id: "bob", name: "Bob" },
    clock: new Time(),
    lacks: null,
    form: "computer",
    hash,
    random,
    privacy: withoutHistory,
  };
  const orbit = await Orbit.open(kernel(host), [inspectorModule], {
    person: "bob",
    workspace: { kind: "team", name: "TeamHub" },
  });
  t.after(() => orbit.close());
  await orbit.caughtUp();
  await orbit.part("store").start();
  const env = await eraseSvc.environment("private");
  assert.equal(env.privateWasTracked, "unknown");
  await assert.rejects(lstat(exclude), { code: "ENOENT" });
});

test("two concurrent private writes share one ensurePrivateFolderExcluded call", { tags: ["guard.private-folder"] }, async () => {
  let calls = 0;
  const gate = Promise.withResolvers<"excluded">();
  const privacy = vaultPrivacy({
    privateFolderProof: async () => assert.fail("should use ensurePrivateFolderExcluded"),
    ensurePrivateFolderExcluded: async () => { calls++; return gate.promise; },
  }, () => "git", signal, () => {});
  const { host, disk } = running(privacy);
  const folder = new PrivateFolder(host, "bob");
  const p1 = folder.destination();
  const p2 = folder.destination();
  gate.resolve("excluded");
  assert.deepEqual(await Promise.all([p1, p2]), [disk, disk]);
  assert.equal(calls, 1);
});

test("read-only info/exclude refuses private write with the updated missing wording", { tags: ["guard.private-folder"] }, async t => {
  const root = await mkdtemp(join(tmpdir(), "orbit-ro-refusal-"));
  const exclude = join(root, ".git", "info", "exclude");
  t.after(async () => {
    await chmod(exclude, 0o644).catch(() => {});
    await rm(root, { recursive: true, force: true });
  });
  const runGit = (args: string[]) => new Promise<string>((resolve, reject) => {
    execFile("git", ["-c", "user.name=Maintainer", "-c", "user.email=m@example.invalid", "-c", "core.hooksPath=/dev/null", ...args],
      { cwd: root, timeout: 10_000, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } },
      (error, stdout) => error ? reject(error) : resolve(stdout.trimEnd()));
  });
  await runGit(["init", "-b", "work", root]);
  await writeFile(join(root, ".gitignore"), ".obsidian/*\n");
  await writeFile(join(root, "Note.md"), "shared\n");
  await runGit(["add", "-A"]);
  await runGit(["commit", "-m", "Init"]);
  await writeFile(exclude, "# locked\n");
  await chmod(exclude, 0o444);

  const carrier = new GitCarrier({
    root,
    clock: new Time(),
    configDir: ".obsidian",
    deviceDir: async () => assert.fail("no device dir needed"),
  });
  const { host } = running(vaultPrivacy(carrier, () => "git", signal, () => {}));
  await assert.rejects(new PrivateFolder(host, "bob").destination(), (error: unknown) => {
    assert.ok(error instanceof Refusal && error.reason === "private");
    assert.match(error.says.en, /\.git\/info\/exclude/);
    assert.match(error.says.en, /\.gitignore/);
    assert.doesNotMatch(error.says.en, /next sync/);
    assert.match(error.says.zh, /\.git\/info\/exclude/);
    assert.match(error.says.zh, /\.gitignore/);
    assert.doesNotMatch(error.says.zh, /下次同步/);
    return true;
  });
});

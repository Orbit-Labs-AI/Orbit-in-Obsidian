import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { decideDeletions, deletionLimit, filesHeld, guardStatus, policyChanged, privateFolder, privateFolderFromProtection, transferGuard, type Guard, type Moving } from "../../../src/contracts/guard.ts";
import { archiveFolder, attachmentLists } from "../../../src/contracts/lifecycle.ts";
import { logFolder, mentionsPrivateFolder, privateFolders, readmePath, taskPage } from "../../../src/shared/orbit-root.ts";
import { teamGuardStatus } from "../../../src/contracts/guard-team.ts";
import { unconfirmedList } from "./unconfirmed.ts";
import { keptVersions, listKept, portable, restoreKept, showKept, type KeptVersions } from "../../../src/contracts/guard.ts";
import { transport, type Transport } from "../../../src/contracts/sync.ts";
import { commentModule, comments, createComment } from "../../../src/contracts/comment.ts";
import { ensureFile, type FileKey, type FileRegister } from "../../../src/contracts/document.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { VaultDevice } from "../document/harness.ts";
import { explained } from "../../../src/modules/config/stay.ts";
import { problemOf } from "../../../src/modules/config/value.ts";
import { splitSentence } from "../../../src/modules/config/sentence.ts";
import { offer, updateSettings, type Json } from "../../../src/kernel/index.ts";
import { decode, encode } from "../../kernel/store/adapter.ts";
import { carrier, Hub } from "../../kit/world/carriers.ts";
import { modules } from "../../../src/modules/index.ts";
import { DeviceFolder } from "../../kit/transfer/delivery.ts";
import { Device, World } from "../../kit/world/world.ts";
import { stubIdentityModule, verifiedGit } from "./team-fixtures.ts";
import { SigningWorld } from "../../kit/world/signing-world.ts";

const signal = new AbortController().signal;
const file = (path: string, more: Partial<Moving> = {}): Moving =>
  ({ path, tracked: false, ignored: false, gone: false, ...more });

async function open(t: TestContext, kind: "solo" | "team" = "solo", world = new World(), sent?: (path: string) => boolean, person = kind === "solo" ? "me" : "ada", versions?: KeptVersions, maintained = kind === "team", extraIds: readonly string[] = []) {
  const signed = world instanceof SigningWorld, wanted = new Set(["guard", ...extraIds]);
  const device = new Device(world, [...modules.filter(m => wanted.has(m.of.id)), ...signed ? [stubIdentityModule(world)] : []], "me", {
    ...sent && { carrier: carrier(sent) }, ...signed && { keys: world.keys(person) },
  });
  device.setup = () => ({ person, services: [...versions ? [offer(keptVersions, versions)] : [], ...maintained ? [verifiedGit(person)] : []], workspace: { kind, name: "Vault" } });
  const orbit = await device.open();
  t.after(() => device.close());
  let guard: Guard | undefined;
  orbit.me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
  await device.world.finish(orbit.still());
  ok(guard, "A carrier cannot start without the guard");
  const set = (values: Record<string, Json>, layer: "person" | "team" | "device" = "team") =>
    world.finish(orbit.me.call(updateSettings, { set: values, for: layer }));
  const status = async (offset = 0) => (await world.finish(orbit.me.call(guardStatus, { offset }))).out;
  const decide = (batch: string, action: "confirm" | "restore") =>
    world.finish(orbit.me.call(decideDeletions, { batch, action }, { press: orbit.press() }));
  return { guard, device, orbit, set, world, status, decide };
}

test("shared Orbit logs, instructions and tasks are not mistaken for private records in either root", { tags: ["guard.private-folder"] }, async t => {
  const { guard, set } = await open(t, "team");
  await set({ [privateFolder.id]: "" });
  for (const path of [logFolder + "device/entries.jsonl", readmePath, taskPage]) {
    strictEqual(guard.privacy(path, false), "shared");
    strictEqual(mentionsPrivateFolder("See " + path), false);
  }
  for (const folder of privateFolders) {
    const path = (folder + "notes/秘密.md").toUpperCase().replaceAll("/", "\\");
    strictEqual(guard.privacy(path, false), "private");
    strictEqual(mentionsPrivateFolder("See " + path), true);
  }
});

test("a new team device holds protected edits and new top levels, and ordinary notes wait for a confirmed private folder", { tags: ["guard.protected-paths", "guard.top-level-folders", "guard.unverified-device", "guard.git-attributes"] }, async t => {
  const { guard } = await open(t, "team", undefined, undefined, undefined, undefined, false);
  const held = await guard.going([
    file("README.md"), file("Notes/open.md"), file("New/first.md", { created: true, topLevelChange: true }),
    file(".gitattributes"), file("Private/README.md"),
  ], signal);
  deepStrictEqual([...held], [
    ["README.md", "unverified-device"], ["Notes/open.md", "unknown"], ["New/first.md", "unverified-device"],
    [".gitattributes", "attributes"], ["Private/README.md", "private"],
  ]);
});

test("unverified tracked settings and builds wait locally, without exposing held paths to agents or claiming personal plugins", { tags: ["guard.hold-unverified-config", "guard.unapproved-plugins"] }, async t => {
  const { guard, world, orbit } = await open(t, "team", undefined, undefined, undefined, undefined, false);
  const held = await world.finish(guard.coming([
    file(".obsidian/app.json", { tracked: true, version: "a".repeat(40) }),
    file(".obsidian/plugins/team/main.js", { tracked: true, version: "b".repeat(40) }),
    file(".obsidian/plugins/personal/main.js"), file("Notes/ready.md", { tracked: true }),
  ], signal));
  strictEqual(held.get(".obsidian/app.json"), "unverified-device");
  strictEqual(held.get(".obsidian/plugins/team/main.js"), "unverified-device");
  strictEqual(held.has("Notes/ready.md"), false);
  const own = (await world.finish(orbit.me.call(teamGuardStatus, {}))).out;
  strictEqual(own.heldConfigCount, 2);
  deepStrictEqual(own.heldConfig.map(item => item.path).sort(), [".obsidian/app.json", ".obsidian/plugins/team/main.js"]);
  const agent = orbit.as({ person: orbit.me.me, agent: { id: "helper" } }, "agent");
  const safe = (await world.finish(agent.call(teamGuardStatus, {}))).out;
  strictEqual(safe.heldConfigCount, 2);
  deepStrictEqual(safe.heldConfig, []);
});

test("agents see counts by reason, not held paths or the files awaiting a decision", { tags: ["guard.private-folder"] }, async t => {
  const { orbit, world, guard, status } = await open(t);
  await world.finish(guard.going([file("Private/A.md"), file("Private/B.md"), ...many], signal));
  const owner = await status();
  strictEqual(owner.held.length, 100);
  strictEqual(owner.waiting[0]?.count, many.length);
  const agent = orbit.as({ person: orbit.me.me, agent: { id: "helper" } }, "agent");
  const summary = (await world.finish(agent.call(guardStatus, {}))).out;
  deepStrictEqual(summary.held, []);
  deepStrictEqual(summary.waiting, []);
  deepStrictEqual(summary.counts, [{ why: "private", count: 2 }, { why: "many", count: many.length }]);
  strictEqual(JSON.stringify(summary).includes("Private/"), false);
});

test("automatic edits skip hidden, private, archived and chosen paths without stopping receipt", { tags: ["guard.excluded-folders"] }, async t => {
  const world = new World(), device = new Device(world, modules.filter(m => ["access", "guard", "document"].includes(m.of.id)));
  const orbit = await device.open();
  t.after(() => device.close());
  let guard: Guard | undefined;
  orbit.me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
  await world.finish(orbit.still());
  ok(guard);
  for (const path of ["A/.meta/Q.md", "A/ARCHIVED/Q.md", "A/Archives/Q.md", "归档/Q.md", "Private/Q.md", "A/私有/Q.md", "Templates", "Templates/Q.md"])
    strictEqual(guard.excluded(path), true, path);
  strictEqual(guard.excluded("A/Archive report.md"), false);
  const set = (layer: "device" | "team", names: string[]) => world.finish(orbit.me.call(updateSettings, {
    for: layer, set: { "document.excluded-folders": names },
  }));
  await set("team", ["Work/Été"]);
  await set("device", ["旧稿"]);
  strictEqual(guard.excluded("WORK\\e\u0301te\u0301\\X.MD"), true);
  strictEqual(guard.excluded("Work/Été 2/X.md"), false);
  strictEqual(guard.excluded("旧稿/X.md"), true);
  strictEqual(guard.excluded("Templates/Q.md"), false);
  strictEqual((await guard.coming([file("旧稿/X.md"), file("Archive/Q.md")], signal)).size, 0);
  await rejects(set("team", ["../outside"]));
});

test("configured attachment lists stay open to upkeep inside Attachments but never in private, archived or other excluded folders", { tags: ["guard.excluded-folders", "lifecycle.attachments"] }, async t => {
  const { guard, set, orbit } = await open(t, "team", undefined, undefined, undefined, undefined, true, ["lifecycle"]);
  orbit.setRole("maintainer");
  await set({ [privateFolder.id]: "Vault", [archiveFolder.id]: "Old", [attachmentLists.id]: [
    "Attachments/manifest.json", "Vault/manifest.json", "Private/manifest.json", "Archive/manifest.json", "Old/manifest.json",
  ] });
  strictEqual(guard.excluded("Attachments/manifest.json"), false);
  strictEqual(guard.excluded("Attachments/other.json"), true);
  strictEqual(guard.excluded("Vault/manifest.json"), true);
  strictEqual(guard.excluded("Private/manifest.json"), true);
  strictEqual(guard.excluded("Archive/manifest.json"), true);
  strictEqual(guard.excluded("Old/manifest.json"), true);
});

test("an archive folder with surrounding spaces or trailing slashes still exempts its files", { tags: ["guard.excluded-folders"] }, async t => {
  const { guard, set, orbit } = await open(t, "team", undefined, undefined, undefined, undefined, true, ["lifecycle"]);
  orbit.setRole("maintainer");
  await set({ [archiveFolder.id]: "  Old\\Sub/  " });
  strictEqual(guard.excluded("Old/Sub/Q.md"), true);
  strictEqual(guard.excluded("Old/Subway/Q.md"), false);
});

test("incoming files ignore note exclusions but wait for a durable copy; reading one and returning it use the same service", { tags: ["guard.kept-versions"] }, async t => {
  const world = new World(), path = "Archive/旧.md", calls: string[] = [];
  const info = { id: "sample", at: new Date(world.now).toISOString(), bytes: 1, path, reason: "carrier" as const };
  const { guard, orbit } = await open(t, "solo", world, undefined, "me", {
    async keep(file, bytes, why) { calls.push([file, bytes[0], why].join(":")); },
    async list() { return { count: 1, used: 1, limit: 9, versions: [info] }; },
    async show(id, offset) { calls.push(id); return { info, offset, base64: "YQ==", text: "a" }; },
    async restore(id) { calls.push(id); return info; },
  });
  await guard.beforeWrite(path, Uint8Array.of(97), "carrier");
  deepStrictEqual((await world.finish(orbit.me.call(listKept, {}, { press: orbit.press() }))).out.versions, [info]);
  strictEqual((await world.finish(orbit.me.call(showKept, { id: info.id }, { press: orbit.press() }))).out.base64, "YQ==");
  await world.finish(orbit.me.call(restoreKept, { id: info.id }, { press: orbit.press() }));
  deepStrictEqual(calls, [path + ":97:carrier", info.id, info.id]);
  const other = await open(t);
  await rejects(other.guard.beforeWrite(path, Uint8Array.of(97), "carrier"), { code: "off" });
});

test("only shareable paths cross between devices; Git exclusions still apply to tracked files", { tags: ["guard.private-folder"] }, async t => {
  const { guard } = await open(t);
  const mac = new DeviceFolder(), mini = new DeviceFolder();
  const files = [
    file("Notes/Private/a.md"), file("私有/b.md"), file("x/y/私人/c.png"), file("Orbit-Ob/private/log/local.jsonl"),
    file("D/ignored.md", { ignored: true }), file("ignored.txt", { tracked: true, ignored: true }),
    file("old/PRIVATE/plan.md", { tracked: true }), file("NotPrivate/ok.md"), file("private.md"),
  ];
  for (const { path } of files) mac.write(path, new Uint8Array([1]));
  const held = await guard.going(files, signal);
  deepStrictEqual(files.map(({ path }) => held.get(path)), [
    "private", "private", "private", "private", "excluded", "shared-before", "shared-before", undefined, undefined,
  ]);
  mac.capture(mac.paths().filter(path => !held.has(path))).git(mini);
  deepStrictEqual(mini.paths(), ["NotPrivate/ok.md", "private.md"]);
  deepStrictEqual(await guard.coming(files, signal), held);
});

test("a missing or unproven team choice holds files and shared logs until a maintainer confirms none", { tags: ["guard.private-folder"] }, async t => {
  const { guard, orbit, world, set, status } = await open(t, "team");
  const files = [file("draft.md", { tracked: true }), file("Orbit-Ob/log/mac/piece.jsonl"), file("D/私有/x.md"), file("a", { ignored: null })];
  strictEqual(guard.privacy("draft.md"), "unknown");
  const waiting = await guard.going(files, signal);
  strictEqual(waiting.get("draft.md"), "unknown");
  strictEqual(waiting.get("Orbit-Ob/log/mac/piece.jsonl"), "unknown");

  await unconfirmedList(world, orbit);
  const setup = (await status()).setup;
  strictEqual(setup?.operation, "config.update");
  strictEqual(setup?.role, "maintainer");
  deepStrictEqual([...(await guard.coming(files, signal))], [["D/私有/x.md", "private"], ["a", "unknown"]]);
  strictEqual((await guard.going(files, signal)).get("draft.md"), "unknown");
  await set({ [privateFolder.id]: "" }, "device");
  strictEqual((await guard.going(files, signal)).get("draft.md"), "unknown");
  ok(setup);
  await set(setup.input.set, setup.input.for);
  strictEqual((await status()).setup, null);
  const held = await guard.going(files, signal);
  deepStrictEqual([...held], [["D/私有/x.md", "private"], ["a", "unknown"]]);
});

test("two devices choose different private folders; a local override cannot expose either one", { tags: ["guard.private-folder"] }, async t => {
  const world = await SigningWorld.withPeople(187, ["ada"]), hub = new Hub(world);
  const mac = await open(t, "team", world), mini = await open(t, "team", world);
  strictEqual(privateFolderFromProtection('{"schema":1,"privateFolder":"Secret/"}'), "Secret");
  strictEqual(privateFolderFromProtection('{"schema":1}'), "");
  strictEqual(privateFolder.replaces![0]!.read!("Secret/"), "Secret");
  for (const unreadable of ["{", '{"schema":2}', '{"schema":1,"privateFolder":"../x"}', '{"schema":1,"allow":1}'])
    strictEqual(privateFolderFromProtection(unreadable), null);
  await mac.set({ [privateFolder.id]: "Secret" });
  await mini.set({ [privateFolder.id]: "Other" });
  for (const { device, orbit } of [mac, mini, mac]) {
    await world.finish(hub.meet(device, "git"));
    await world.finish(orbit.still());
  }
  await mac.set({ [privateFolder.id]: "Mine" }, "device");
  const files = ["secret", "Other", "mine", "Shared"].map(name => file("Notes/" + name + "/a.md"));
  const held = await mac.guard.going(files, signal);
  deepStrictEqual([...held.values()], ["private", "private", "private", "unknown"]);
  strictEqual(mac.guard.privacy("Notes/Shared/a.md"), "unknown");
});

test("the displayed default is not a team decision and resetting without a proven import pauses sharing", { tags: ["guard.private-folder"] }, async t => {
  const { guard, orbit, set, status } = await open(t, "team");
  const chosen = () => explained(orbit.me, privateFolder, true).value;
  strictEqual(chosen(), "");
  strictEqual((await status()).setup?.role, "maintainer");
  const undecided = splitSentence(privateFolder, null).word;
  ok(splitSentence(privateFolder, chosen()).word.every((word, i) => word !== undecided[i]));
  for (const name of ["../X", "A/B", "A\\B", ".local", " A", "A ", "A\u0000B", "A:B", "/"]) {
    ok(problemOf(privateFolder, name), name);
    await rejects(set({ [privateFolder.id]: name }));
  }
  await set({ [privateFolder.id]: "Secret/" });
  strictEqual(chosen(), "Secret");
  strictEqual(guard.privacy("secret/a.md", false), "private");
  await set({ [privateFolder.id]: null });
  strictEqual(chosen(), "");
  strictEqual((await status()).setup?.role, "maintainer");
  strictEqual(guard.privacy("public.md", false), "unknown");
});

test("a hidden layer can protect more folders or lower the limit and triggers a single recheck", { tags: ["guard.private-folder", "guard.mass-deletion"] }, async t => {
  const { guard, orbit, world, set, status } = await open(t, "team");
  let signals = 0;
  orbit.me.on(policyChanged, () => { signals++; });
  await set({ [privateFolder.id]: "Laptop", [deletionLimit.id]: 80 }, "device");
  await set({ [privateFolder.id]: "Diary", [deletionLimit.id]: 5 }, "person");
  await set({ [privateFolder.id]: "Team" });
  await world.finish(orbit.still());
  strictEqual(signals, 3);
  strictEqual((await status()).limit, 5);
  const paths = ["Team/a.md", "Diary/b.md", "Laptop/c.md"].map(p => file(p));
  strictEqual((await guard.going(paths, signal)).size, 3);
  strictEqual((await guard.coming(paths, signal)).size, 3);
  await set({ [privateFolder.id]: null });
  strictEqual((await guard.coming(paths, signal)).size, 2);
  strictEqual(guard.privacy("public.md", false), "unknown");
  await set({ [privateFolder.id]: "Team" });
  strictEqual(guard.privacy("public.md", false), "shared");
  const generation = guard.generation;
  guard.ignoresChanged(path => path === "public.md");
  strictEqual(guard.generation, generation + 1);
  strictEqual(guard.privacy("public.md"), "private");
  strictEqual(guard.privacy("public.md", null), "unknown");
});

test("a named solo owner keeps personal protection on joining a team, not a stale guard", { tags: ["guard.private-folder"] }, async t => {
  const world = new World();
  const { guard, device, set } = await open(t, "solo", world, undefined, "ada");
  await set({ [privateFolder.id]: "MyDiary", [deletionLimit.id]: 5 }, "person");
  await set({ [privateFolder.id]: "Laptop", [deletionLimit.id]: 45 }, "device");
  await device.close();
  strictEqual(guard.privacy("old.md", false), "unknown");
  device.setup = () => ({ person: "ada", workspace: { kind: "team", name: "Vault" }, services: [verifiedGit("ada")] });
  const orbit = await device.open();
  let joined: Guard | undefined, changes = 0;
  orbit.me.on(policyChanged, () => { changes++; });
  orbit.me.items(transferGuard, items => { joined = items[0]?.code; });
  await world.finish(orbit.still());
  ok(joined);
  ok(changes >= 1);
  strictEqual(explained(orbit.me, privateFolder, true).value, "");
  await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Secret" } }));
  strictEqual(explained(orbit.me, privateFolder, true).value, "Secret");
  strictEqual((await world.finish(orbit.me.call(guardStatus, {}))).out.limit, 5);
  for (const name of ["MyDiary", "Laptop", "Secret"]) strictEqual(joined.privacy(name + "/a.md", false), "private");
});

test("both choices in a solo settings conflict stay private", { tags: ["guard.private-folder"] }, async t => {
  const world = new World(), hub = new Hub(world);
  const a = await open(t, "solo", world), b = await open(t, "solo", world);
  await a.set({ [privateFolder.id]: "Diary" }, "person");
  await b.set({ [privateFolder.id]: "Other" }, "person");
  for (const { device, orbit } of [a, b, a]) {
    await world.finish(hub.meet(device, "git"));
    await world.finish(orbit.still());
  }
  strictEqual((await a.guard.going([file("Diary/a.md"), file("Other/b.md")], signal)).size, 2);
  strictEqual(a.guard.privacy("Notes/Shared.md"), "shared");
});

const gone = (path: string, version = "a") => file(path, { gone: true, tracked: true, version });
const many = Array.from({ length: 101 }, (_, i) => gone("Archive/" + i + ".md"));

test("a hundred ordinary deletions go through, one more holds the deletions only, in either direction", { tags: ["guard.mass-deletion"] }, async t => {
  const { guard } = await open(t);
  for (const check of [guard.going, guard.coming]) {
    strictEqual((await check(many.slice(0, 100), signal)).size, 0);
    const held = await check([...many, file("new.md")], signal);
    strictEqual(held.size, 101);
    strictEqual(held.get("Archive/0.md"), "many");
    strictEqual(held.has("new.md"), false);
  }
});

test("one unexplained loss from any shared store holds the deletion batch, never a changed page", { tags: ["guard.mass-deletion"] }, async t => {
  const { guard } = await open(t);
  for (const path of ["Orbit-Ob/log/b/one.jsonl", "Collaboration/state/a.json", "Agent/collaboration/log/a.json"]) {
    const lost = gone(path);
    strictEqual((await guard.going([{ ...lost, byOrbit: true }], signal)).size, path.startsWith("Orbit-Ob/") ? 1 : 0);
    const held = await guard.going([lost, gone("x.md"), file("y.md")], signal);
    deepStrictEqual([...held], [[path, "unexpected"], ["x.md", "unexpected"]]);
    await guard.going([], signal);
  }
});

test("the store proves a compacted log survives in both directions before a piece can disappear", { tags: ["guard.mass-deletion"] }, async t => {
  let delivered = false;
  const { guard, orbit, world, device, set, status } = await open(t, "solo", new World(), () => delivered);
  for (let i = 1; i <= 16; i++) await set({ [deletionLimit.id]: 70 + i }, "person");
  const pieces = async () => new Map(await Promise.all(device.disk.names("log").map(async path =>
    ["Orbit-Ob/" + path, (await world.finish(device.disk.read(path)))!] as const)));
  const removed = new Map([...(await pieces())].filter(([name]) => !name.includes("/joined.")));
  delivered = true;
  await world.finish(orbit.store.log.tidy());
  const kept = await pieces();
  strictEqual(removed.size, 16);
  strictEqual(kept.size, 1);
  const [path, text] = [...kept][0]!;
  ok(path.includes("/joined."));
  const changed = encode(decode([path, text]).map(act => ({ ...act, words: "same act ID but different content" })), path.split(".")[0]!);
  const goneFiles = [...removed.keys()].map(name => gone(name));
  const files = [...goneFiles, gone("Note.md")];
  for (const inspect of [guard.going, guard.coming]) {
    const broken = { removed, kept: new Map([[path, text.slice(0, -3)]]) };
    strictEqual((await inspect(files, signal, broken)).size, files.length);
    strictEqual((await inspect(files, signal, { removed, kept: removed })).size, files.length);
    strictEqual((await inspect(files, signal, { removed, kept: new Map([changed]) })).size, files.length);
    const foreign = new Map([[path.replace(/log\/[^/]+\//, "log/other/"), text]]);
    strictEqual((await inspect(files, signal, { removed, kept: foreign })).size, files.length);
    strictEqual((await inspect(files, signal, { removed, kept })).size, 0);
  }
  strictEqual((await status()).waiting.length, 0);
});

test("record losses recognize Windows separators and filename case", { tags: ["guard.mass-deletion"] }, async t => {
  const { guard } = await open(t);
  const record = "ORBIT-OB\\Log\\mac\\a.jsonl";
  strictEqual((await guard.going([gone(record)], signal)).get(record), "unexpected");
  strictEqual((await guard.going([gone("Agent\\Collaboration\\x.TMP")], signal)).size, 0);
});

test("a person can review both directions, confirm only one batch and restore the other; an agent cannot", { tags: ["guard.mass-deletion"] }, async t => {
  const { guard, world, orbit, decide, status } = await open(t);
  await guard.going(many, signal);
  const incoming = [{ ...gone("Orbit-Ob/log/x/y.jsonl"), device: "another" }];
  await guard.coming(incoming, signal);
  const { waiting, obsidianSync } = await status();
  ok(obsidianSync.en.includes("cannot"));
  const out = waiting.find(b => b.direction === "going")!, into = waiting.find(b => b.direction === "coming")!;
  strictEqual(out.count, 101);
  strictEqual(out.files[0]?.device, null);
  strictEqual(out.files.length, 100);
  strictEqual((await status(100)).waiting.find(b => b.batch === out.batch)?.files[0]?.path, "Archive/100.md");
  strictEqual(into.files[0]?.device, "another");
  const agent = orbit.as({ person: "me", agent: { id: "a" } }, "window");
  const yes = { batch: out.batch, action: "confirm" as const };
  await rejects(world.finish(agent.call(decideDeletions, yes, { press: orbit.press() })), { code: "person-only" });
  await rejects(world.finish(orbit.me.call(decideDeletions, yes)), { code: "person-only" });
  await guard.going(many, signal);
  strictEqual((await status()).waiting.find(b => b.batch === out.batch)?.since, out.since);
  await decide(out.batch, "confirm");
  await decide(into.batch, "restore");
  strictEqual((await guard.going(many, signal)).size, 0);
  strictEqual((await guard.coming(incoming, signal)).get(incoming[0]!.path), "restore");
  ok((await status()).waiting.every(review => review.decided));
  strictEqual((await guard.going(many, signal)).size, 0);
  strictEqual((await guard.coming(incoming, signal)).get(incoming[0]!.path), "restore");
  guard.delivered("going");
  guard.delivered("coming");
  strictEqual((await status()).waiting.length, 0);
  strictEqual((await guard.going(many, signal)).size, 101);
  strictEqual((await guard.coming(incoming, signal)).get(incoming[0]!.path), "unexpected");
});

test("three people move 150 notes, and only actual losses beside the move require a decision", { tags: ["guard.mass-deletion"] }, async t => {
  const world = new World(), moves = Array.from({ length: 150 }, (_, i) => [
    gone("A/" + i, String(i)), file("B/" + i, { version: String(i), created: true }),
  ]).flat(), lost = Array.from({ length: 150 }, (_, i) => gone("C/" + i, String(i)));
  for (const name of ["ada", "ben", "cai"]) {
    const { guard, status, set } = await open(t, "team", world, undefined, name);
    await set({ [privateFolder.id]: "" });
    for (const check of [guard.going, guard.coming]) {
      strictEqual((await check(moves, signal)).size, 0);
      deepStrictEqual([...(await check([...moves, ...lost], signal)).keys()], lost.map(f => f.path));
      await check([], signal);
    }
    strictEqual((await status()).waiting.length, 0);
  }
});

for (const kind of ["solo", "team"] as const) {
  test(`a local note named Why?.md accepts a comment in a ${kind} workspace even though Git cannot carry its name`, { tags: ["guard.private-folder", "guard.excluded-folders", "comment.write"] }, async t => {
    const world = new World(), path = "Notes/Why?.md";
    let guard: Guard | undefined, register: FileRegister;
    const device = new VaultDevice(world, [...modules.filter(m => m.of.id === "guard"), {
      of: commentModule,
      load: async () => ({ default: createCommentModule({
        privacy(target, eye) {
          const info = register.about(target as FileKey, eye);
          return info.is === "here" && guard ? guard.privacy(info.path) : "unknown";
        },
      }) }),
    }]);
    const setup = device.setup.bind(device);
    device.setup = () => ({ ...setup(), workspace: { kind, name: "Vault" }, services: [...setup().services ?? [], ...kind === "team" ? [verifiedGit(setup().person ?? "")] : []] });
    device.vault.seed(path, "Question");
    const orbit = await device.open();
    t.after(() => device.close());
    orbit.me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
    register = await device.register();
    if (kind === "team") {
      await rejects(world.finish(orbit.me.call(ensureFile, { path })), { reason: "private" });
      strictEqual(register.keyOf(path, orbit.me), undefined);
      await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
    }
    ok(guard);
    const { file: item } = (await world.finish(orbit.me.call(ensureFile, { path }))).out;
    const { comment } = (await world.finish(orbit.me.call(createComment, { on: { item }, text: "A reason" }))).out;
    strictEqual(orbit.me.get(comments, comment)?.said.text, "A reason");
    if (kind === "team") {
      await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: null } }));
      await rejects(world.finish(orbit.me.call(createComment, { on: { item }, text: "zephyrine" })), { reason: "private" });
      for (const way of ["git", "sync"] as const) {
        const hub = new Hub(world);
        await world.finish(hub.meet(device, way));
        ok([...hub.files.values()].some(text => text.includes("A reason")), way);
        ok(![...hub.files.values()].some(text => text.includes("zephyrine")), way);
      }
      await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
    }
    for (const name of ["Why?.md", 'A "test".md', "NUL", "lPt2.md", "A*B", "left<right", "A|B"]) {
      strictEqual(portable(name), false);
      strictEqual(guard.privacy(name), "shared");
      strictEqual(guard.excluded(name + "/note.md"), false);
    }
    strictEqual(guard.excluded(path), false);
    strictEqual(guard.privacy(path, null), "unknown");
    strictEqual(guard.privacy(path, true), "private");
  });
}

test("ambiguous destinations hold their sources in both directions; Windows-only restrictions do not decide privacy", { tags: ["guard.mass-deletion", "guard.private-folder"] }, async t => {
  const { guard, set } = await open(t);
  await set({ [privateFolder.id]: "Diary", [deletionLimit.id]: 0 }, "person");
  for (const folder of ["Private ", "DIARY. ", "Diary ", "私有 "]) strictEqual(guard.privacy(folder + "/x.md"), "private");
  for (const folder of ["CON", "lPt2.md", "notes.", "NUL", "a?"]) await rejects(set({ [privateFolder.id]: folder }, "person"));
  for (const check of [guard.going, guard.coming]) {
    for (const path of ["A//x.md", ".hidden/x.md", "A:/x.md", "A\u0001/x.md", "A./x.md", "A /x.md"]) {
      strictEqual(guard.excluded(path), true);
      strictEqual(guard.privacy(path), "unknown");
      const held = await check([file(path, { version: "a", created: true }), gone("original")], signal);
      strictEqual(held.get("original"), "unknown", path);
      strictEqual(held.get(path), "unknown");
    }
    const held = await check([gone("a"), gone("b"), file("c", { version: "a", created: true }), file("d", { version: "a" })], signal);
    deepStrictEqual([...held], [["b", "many"]]);
  }
});

test("moving into a private or Git-ignored folder deletes the public copy on send, never on receipt", { tags: ["guard.mass-deletion", "guard.private-folder"] }, async t => {
  const { guard, set, status, decide } = await open(t, "team");
  await set({ [privateFolder.id]: "Diary", [deletionLimit.id]: 2 });
  const moves = ["Private/a.md", "Ignored/b.md", "Diary/c.md"].flatMap((path, i) => [
    gone("Shared/" + i + ".md", String(i)),
    file(path, { version: String(i), created: true, ignored: i === 1 }),
  ]);
  const held = await guard.going(moves.slice(0, 4), signal);
  deepStrictEqual([...held], [["Private/a.md", "private"], ["Ignored/b.md", "excluded"]]);
  strictEqual((await status()).waiting.length, 0);
  const incoming = await guard.coming(moves, signal);
  strictEqual(incoming.size, 6);
  for (const i of [0, 1, 2]) strictEqual(incoming.get("Shared/" + i + ".md"), "unknown");
  const outgoing = await guard.going(moves, signal);
  for (const i of [0, 1, 2]) strictEqual(outgoing.get("Shared/" + i + ".md"), "many");
  const { waiting } = await status();
  strictEqual(waiting.length, 1);
  strictEqual(waiting[0]!.direction, "going");
  deepStrictEqual(waiting[0]!.files.map(row => row.path), ["Shared/0.md", "Shared/1.md", "Shared/2.md"]);
  await decide(waiting[0]!.batch, "confirm");
  deepStrictEqual([...(await guard.going(moves, signal)).keys()], ["Private/a.md", "Ignored/b.md", "Diary/c.md"]);
});

test("earlier versions have their own threshold and restoring server deletions needs one decision only", { tags: ["guard.mass-deletion"] }, async t => {
  const { guard, set, status, decide } = await open(t);
  await set({ [deletionLimit.id]: 2 }, "person");
  strictEqual(guard.limit, 2);
  const earlier = ["a", "b", "c", "d"].map(path => file(path, { earlier: true, version: path, ...(path !== "d" && { created: true }) }));
  strictEqual((await guard.going([...earlier.slice(0, 2), gone("lost")], signal)).size, 0);
  const held = await guard.going([...earlier, gone("lost", "lost")], signal);
  deepStrictEqual([...held.keys()], ["a", "b", "c", "d"]);
  const review = (await status()).waiting[0]!;
  strictEqual(review.earlier, 4);
  ok(review.files.every(f => f.earlier));
  ok(review.says.en.includes("server") && review.says.zh.includes("服务器"));
  await decide(review.batch, "restore");
  strictEqual((await guard.going(earlier, signal)).get("a"), "restore");
  const reverse = ["a", "b", "c"].map(path => gone(path, path));
  strictEqual((await guard.coming(reverse, signal)).size, 0);
  strictEqual((await guard.coming([gone("a", "other"), gone("d", "d"), gone("e")], signal)).size, 3);
  guard.delivered("going");
  strictEqual((await guard.coming(reverse, signal)).size, 3);
});

test("a move to an earlier version releases the old name only once the destination is approved", { tags: ["guard.mass-deletion"] }, async t => {
  const { guard, set, status, decide } = await open(t);
  await set({ [deletionLimit.id]: 0 }, "person");
  const move = [gone("before"), file("after", { version: "a", created: true, earlier: true })];
  strictEqual((await guard.going(move, signal)).size, 2);
  const review = (await status()).waiting[0]!;
  strictEqual(review.count, 1);
  await decide(review.batch, "confirm");
  strictEqual((await guard.going(move, signal)).size, 0);
});

test("one local list explains all holds, announces only actions and remembers when it began", { tags: ["guard.private-folder", "guard.mass-deletion"] }, async t => {
  const { guard, orbit, world, set, status } = await open(t);
  const announced: string[] = [];
  orbit.me.on(filesHeld, items => { for (const item of items) announced.push(item.path); });
  await set({ [privateFolder.id]: "Vault", [deletionLimit.id]: 0 }, "person");
  const files = [file("Vault/a.md", { tracked: true }), file("B", { ignored: null }),
    file("C", { ignored: true }), file("private/d", { ignored: true }), gone("E")];
  const reasons = await guard.going(files, signal);
  const since = (await status()).held[0]!.since;
  world.now += 5_000;
  await guard.going(files, signal);
  await guard.coming([file("Vault/in.md", { tracked: true }), file("bad", { ignored: null })], signal);
  const { held, waiting, setup } = await status();
  strictEqual(since, held[0]!.since);
  strictEqual(held.length, 7);
  strictEqual(waiting.length, 1);
  strictEqual(setup, null);
  for (const item of held) {
    ok(item.says.en && item.says.zh);
    ok(!/team|maintainer|团队|维护者/i.test(item.says.zh + item.says.en));
    strictEqual(item.role, "person");
    if (item.direction === "going") strictEqual(item.why, reasons.get(item.path));
  }
  strictEqual(reasons.get("private/d"), "private");
  deepStrictEqual(announced, ["Vault/a.md", "B", "E", "Vault/in.md", "bad"]);
  await guard.going([], signal);
  strictEqual((await status()).held.length, 2);
  await guard.going(files.slice(0, 1), signal);
  strictEqual(announced.length, 6);
  ok((await status()).held.some(row => row.path === "Vault/a.md" && row.since !== since));
});

test("ten minutes of distinct deletions count together without double counting a retry", { tags: ["guard.mass-deletion"] }, async t => {
  const { guard, world, set } = await open(t);
  await set({ [deletionLimit.id]: 2 }, "person");
  for (const check of [guard.going, guard.coming]) {
    const first = [gone("1"), gone("2")];
    strictEqual((await check(first, signal)).size, 0);
    strictEqual((await check(first, signal)).size, 0);
    world.now += 599_999;
    strictEqual((await check([gone("3")], signal)).get("3"), "many");
    await check([], signal);
    world.now += 2;
    strictEqual((await check([gone("4"), gone("5")], signal)).size, 0);
  }
});

test("a read-only question never disturbs a review; a changed ignore policy invalidates a yes", { tags: ["guard.mass-deletion", "guard.private-folder"] }, async t => {
  const { guard, status, decide } = await open(t);
  await guard.going(many, signal);
  const first = (await status()).waiting[0]!;
  strictEqual(guard.privacy("private/a.md"), "private");
  strictEqual(guard.privacy("a.md"), "shared");
  const history = await guard.going([file("Private/old.md"), file("a.md")], signal, undefined, "history");
  deepStrictEqual([...history], [["Private/old.md", "private"]]);
  strictEqual((await status()).waiting[0]?.batch, first.batch);
  await decide(first.batch, "confirm");
  strictEqual((await guard.going([...many].reverse(), signal)).size, 0);
  guard.ignoresChanged(() => false);
  strictEqual((await guard.going(many, signal)).size, 101);
  await rejects(decide(first.batch, "restore"), { code: "stale" });
});

test("new versions invalidate a decision, withdrawn deletions disappear and a stale press grants nothing", { tags: ["guard.mass-deletion"] }, async t => {
  const { guard, status, decide } = await open(t);
  await guard.going(many, signal);
  const before = (await status()).waiting[0]!;
  await decide(before.batch, "confirm");
  const changed = [gone("Archive/0.md", "b"), ...many.slice(1)];
  strictEqual((await guard.going(changed, signal)).size, 101);
  await rejects(decide(before.batch, "confirm"), { code: "stale" });
  const left = changed.slice(1);
  strictEqual((await guard.going(left, signal)).size, 100);
  await guard.going([], signal);
  strictEqual((await status()).waiting.length, 0);
});

test("a personal override can only lower the team ceiling; a team cannot raise it above a hundred", { tags: ["guard.mass-deletion"] }, async t => {
  const { guard, set, status } = await open(t, "team");
  await set({ [privateFolder.id]: "", [deletionLimit.id]: 2 });
  await set({ [deletionLimit.id]: 50 }, "device");
  strictEqual((await status()).limit, 2);
  strictEqual((await guard.going(many.slice(0, 3), signal)).size, 3);
  await set({ [deletionLimit.id]: 1 }, "device");
  strictEqual((await status()).limit, 1);
  await rejects(set({ [deletionLimit.id]: 101 }));
});

test("a missing version cannot justify an Orbit removal or consume somebody's confirmation", { tags: ["guard.mass-deletion"] }, async t => {
  const { guard, status, decide } = await open(t);
  const files = [file("Orbit-Ob/log/x/y.jsonl", { tracked: true, gone: true, byOrbit: true })];
  strictEqual((await guard.going(files, signal)).size, 1);
  await rejects(decide((await status()).waiting[0]!.batch, "confirm"), { code: "stale" });
  strictEqual((await guard.going(files, signal)).size, 1);
});

test("changing privacy makes the old review unreadable and invalidates the decision", { tags: ["guard.private-folder", "guard.mass-deletion"] }, async t => {
  const { guard, set, decide, status } = await open(t, "team");
  await set({ [privateFolder.id]: "" });
  await guard.going(many, signal);
  const { batch } = (await status()).waiting[0]!;
  await set({ [privateFolder.id]: "Archive" });
  strictEqual((await status()).waiting.length, 0);
  await rejects(decide(batch, "confirm"), { code: "stale" });
  strictEqual((await guard.going(many, signal)).get("Archive/1.md"), "shared-before");
});

test("a cancelled inspection does not release the last batch, even when the guard yields to the scheduler", { tags: ["guard.mass-deletion"] }, async t => {
  const { guard, world, status } = await open(t);
  const files = Array.from({ length: 1025 }, (_, i) => gone(i + ".md"));
  await world.finish(guard.going(files, signal));
  const first = (await status()).waiting[0]!;
  const stop = new AbortController();
  const running = guard.going(files.slice(1), stop.signal);
  stop.abort();
  await rejects(world.finish(running), { name: "AbortError" });
  strictEqual((await status()).waiting[0]?.batch, first.batch);
});

test("a live Git question answers an unscanned path once, and stays unknown on error, timeout or changed rules", { tags: ["guard.private-folder"] }, async t => {
  const world = new World(169);
  const asked: string[] = [];
  let reply: (path: string) => Promise<boolean | null> = async () => null;
  const road = { ignored: (path: string) => { asked.push(path); return reply(path); } } as unknown as Transport;
  const device = new Device(world, modules.filter(m => m.of.id === "guard"), "me");
  device.setup = () => ({ person: "ada", workspace: { kind: "team", name: "Vault" }, services: [offer(transport, road)] });
  const orbit = await device.open();
  t.after(() => device.close());
  let guard: Guard | undefined;
  const stop = orbit.me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
  await world.finish(orbit.still());
  stop();
  ok(guard);
  const live = guard.privacyLive?.bind(guard);
  ok(live, "the guard answers live Git questions");
  guard.ignoresChanged(() => null);
  strictEqual(guard.privacy("Notes/New.md"), "unknown");
  strictEqual(await live("Notes/New.md"), "unknown");
  strictEqual(asked.length, 0, "no Git question while the team's private folder is unconfirmed");
  await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }, { press: orbit.press() }));
  reply = async () => false;
  strictEqual(await live("Notes/New.md"), "shared");
  strictEqual(guard.privacy("Notes/New.md"), "shared");
  deepStrictEqual(asked, ["Notes/New.md"]);
  guard.ignoresChanged(() => null);
  strictEqual(guard.privacy("Notes/New.md"), "unknown");
  reply = async () => true;
  strictEqual(await live("Notes/New.md"), "private");
  strictEqual(guard.privacy("Notes/New.md"), "private");
  guard.ignoresChanged(() => null);
  reply = async () => { throw new Error("git failed"); };
  strictEqual(await live("Notes/New.md"), "unknown");
  guard.ignoresChanged(() => null);
  reply = () => new Promise<boolean | null>(() => {});
  const began = world.now;
  strictEqual(await world.finish(live("Notes/New.md")), "unknown");
  ok(world.now >= began + 2_000, `the live question waits two seconds (waited ${world.now - began} ms)`);
});

test("a live ignore answer never outlives a generation bump or overrides a null lookup after invalidation", { tags: ["guard.private-folder"] }, async t => {
  const world = new World(169);
  let reply: (path: string) => Promise<boolean | null> = async () => false;
  const road = { ignored: (path: string) => reply(path) } as unknown as Transport;
  const device = new Device(world, modules.filter(m => m.of.id === "guard"), "me");
  device.setup = () => ({ person: "ada", workspace: { kind: "team", name: "Vault" }, services: [offer(transport, road)] });
  const orbit = await device.open();
  t.after(() => device.close());
  let guard: Guard | undefined;
  const stop = orbit.me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
  await world.finish(orbit.still());
  stop();
  ok(guard);
  const live = guard.privacyLive?.bind(guard);
  ok(live);
  guard.ignoresChanged(() => null);
  await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }, { press: orbit.press() }));
  strictEqual(await live("Notes/Cached.md"), "shared");
  strictEqual(guard.privacy("Notes/Cached.md"), "shared");

  await world.finish(orbit.me.call(updateSettings, { for: "person", set: { [deletionLimit.id]: 7 } }, { press: orbit.press() }));
  strictEqual(guard.privacy("Notes/Cached.md"), "unknown", "a generation bump clears the live cache rather than letting it override lookup null");

  const pending = Promise.withResolvers<boolean | null>();
  reply = () => pending.promise;
  const inflight = live("Notes/InFlight.md");
  await world.finish(orbit.me.call(updateSettings, { for: "person", set: { [deletionLimit.id]: 8 } }, { press: orbit.press() }));
  pending.resolve(false);
  strictEqual(await world.finish(inflight), "unknown", "an answer from an older generation is not kept");
  strictEqual(guard.privacy("Notes/InFlight.md"), "unknown");
});

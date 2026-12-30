import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { accessModule } from "../../../../src/contracts/access.ts";
import {
  conflictAuthority, conflictCollections, conflictNotes, conflictReceipts, conflicts, keepConflictReceipt, listConflicts, oldConflictWriter,
  readConflict, recordConflict, resolveFileConflict, type ConflictFiles, type ConflictIssue, type ConflictKey, type ConflictLedger,
} from "../../../../src/contracts/conflict.ts";
import { type ManagedNotes } from "../../../../src/contracts/docmodel.ts";
import { guardModule, keptVersions } from "../../../../src/contracts/guard.ts";
import { contract, implement, offer, Refusal, type Module, type Of } from "../../../../src/kernel/index.ts";
import { choices } from "../../../../src/modules/sync/conflict/choice.ts";
import { conflictRule, receiptKey, records } from "../../../../src/modules/sync/conflict/records.ts";
import { FileText } from "../../../../src/shared/markdown/text.ts";
import { sha256 } from "../../../../src/kernel/index.ts";
import { World } from "../../../kit/world/world.ts";
import { VaultDevice } from "../../document/harness.ts";

const path = "Plan.md", initial = "Earlier\r\nStart\r\nTue\r\nEnd\r\n", result = initial.replace("Tue", "Wed");
const by = { person: "ada", device: null, at: null };
const side = (words: string) => ({ words, by, copy: null, sum: sha256(words) });
const issue: ConflictIssue = {
  file: null, kind: "text", base: "Mon\r\n", first: side("Tue\r\n"), second: side("Wed\r\n"),
  anchor: { reason: "changed", quote: "Tue\r\n", prefix: "Start\r\n", suffix: "End", line: 2, from: 16, to: 21 },
};
const spec = contract({
  id: "sync", name: { en: "Sync", zh: "同步" }, needs: [accessModule, guardModule], collections: conflictCollections,
  gives: [conflictAuthority, conflictNotes], operations: {
    readConflict, resolveFileConflict, listConflicts, recordConflict, keepConflictReceipt,
    importTeamConflicts: oldConflictWriter.team, importSoloConflicts: oldConflictWriter.solo,
  },
});
const access = contract({ id: "rights", name: { en: "Rights", zh: "权限" }, guards: true });
const failed = () => { throw new Refusal("busy", "Not available"); };
const encode = (s: string) => new TextEncoder().encode(s);
const decode = (b: Uint8Array) => new TextDecoder().decode(b);
type Input = Of<typeof resolveFileConflict.input>;

async function setup(t: TestContext, options: { draft?: boolean; issue?: ConflictIssue; path?: string; body?: string } = {}) {
  const target = options.path ?? path, world = new World();
  const digests = t.mock.method(crypto.subtle, "digest");
  async function wait<T>(work: PromiseLike<T>) {
    let ended = false;
    work.then(() => { ended = true; }, () => { ended = true; });
    for (let i = 0; !ended && i < 1_000; i++) {
      await world.run(world.now + 5);
      const calls = digests.mock.calls;
      if (calls.length) {
        digests.mock.resetCalls();
        await Promise.allSettled(calls.map(call => call.result));
      }
    }
    assert.ok(ended, "the simulated device finished the request");
    return work;
  }
  const conflict: ConflictKey = options.draft ? "local-conflict:01234567-89ab-4def-8123-456789abcdef" : "conflict:meeting";
  let ledger!: ConflictLedger;
  const logs: string[] = [], guarded: string[] = [];
  const fault = { at: "", denied: false };
  const hit = (name: string) => {
    logs.push(name);
    if (fault.at === name) {
      fault.at = "";
      failed();
    }
  };
  const drafts = options.draft ? [JSON.stringify({
    schema: 1, id: conflict.split(":")[1], path, kind: "text", base: issue.base, ours: issue.first.words,
    theirs: issue.second.words, ...issue.anchor,
  })] : [];
  const inspect: ConflictFiles["inspect"] = async name => {
    const text = device.vault.textOf(name);
    return text === undefined ? { by, bytes: null, sum: null } : { by, bytes: encode(text), sum: sha256(text) };
  };
  const files: ConflictFiles = {
    inspect, connect: failed, preserve: failed, local: async () => drafts,
    async dismissLocal(id) { assert.equal(id, conflict.split(":")[1]); drafts.length = 0; },
    async replace(name, seen, next, actor, signal, review) {
      hit("replace");
      review?.check();
      if ((await inspect(name, actor, signal)).sum !== seen.sum) return false;
      if (next === null) device.vault.removeSilent(name);
      else device.vault.seed(name, decode(next));
      return true;
    },
  };
  const notes: ManagedNotes = {
    read: failed, create: failed,
    async write({ file, undo, make }, work) {
      assert.equal(undo, "own step");
      assert.equal(work.operation.id, resolveFileConflict.id);
      hit("turn");
      if (fault.at === "late") device.vault.seed(file, initial + "typed");
      if (fault.at === "revoked") fault.denied = true;
      if (fault.at === "broken" || fault.at === "managed") throw new Refusal(fault.at, fault.at);
      const raw = new FileText(device.vault.textOf(file)!);
      const changes = make({ text: raw.text, headings: [], version: "seen", path: file });
      hit("write");
      device.vault.seed(file, raw.with(changes));
      hit("wrote");
      return { path: file, back: [], version: "written", saved: true, already: false };
    },
  };
  const modules: Module[] = [
    { of: accessModule, load: () => import("../../../../src/modules/access/index.ts") },
    { of: guardModule, load: () => import("../../../../src/modules/guard/index.ts") },
    { of: access, load: async () => ({ default: implement(access, () => ({ guard: {
      sees: () => true, may: ({ operation }) => fault.denied && operation === resolveFileConflict
        ? { yes: false, code: "denied", says: { en: "Denied", zh: "无权修改" } } : { yes: true },
    } })) }) },
    { of: spec, load: async () => ({ default: implement(spec, context => {
      const part = records(context, files);
      ledger = part.ledger;
      const review = choices(context, {
        ...ledger,
        async keep(id, receipt, caller) {
          const stage = receipt.stage === "prepared" && receipt.guarded ? "guarded" : receipt.stage;
          hit("before-" + stage);
          await ledger.keep(id, receipt, caller);
          hit(stage);
        },
        async save(update, caller) {
          hit("before-decision");
          await ledger.save(update, caller);
          hit("decided");
        },
      }, files);
      review.gives["sync.conflict-notes"](notes);
      return { operations: { ...part.operations, ...review.operations }, gives: { ...review.gives, "sync.conflicts": conflictRule } };
    }) }) },
  ];
  const device = new VaultDevice(world, modules);
  const original = device.setup.bind(device);
  device.setup = () => {
    const base = original();
    return { ...base, services: [...base.services ?? [], offer(keptVersions, {
      list: failed, restore: failed, show: failed,
      async keep(file, previous, why) {
        assert.equal(why, "merge");
        assert.equal(file, target);
        hit("backup");
        guarded.push(decode(previous));
      },
    })] };
  };
  device.vault.seed(target, options.body ?? initial);
  const start = async () => {
    const orbit = await device.open();
    await wait(orbit.part("sync").start());
    await wait(orbit.still());
  };
  await start();
  t.after(() => device.close());
  if (conflict.startsWith("conflict:")) await wait(ledger.save({ conflict: "conflict:meeting", path: target, issue: options.issue ?? issue }, device.orbit.me));
  const read = async () => (await wait(device.orbit.me.call(readConflict, { conflict }))).out;
  const take = async (take: Input["take"] = "second"): Promise<Input> => {
    const { review, allowed } = await read();
    assert.ok(review && allowed.includes(take));
    return { conflict, review, take };
  };
  const resolve = async (input: Input, key = "picked", dry = false) =>
    (await wait(device.orbit.me.call(resolveFileConflict, input, { key, dry }))).out;
  const receipt = () => device.orbit.me.get(conflictReceipts, receiptKey(conflict));
  const decision = () => device.orbit.me.get(conflicts, "conflict:meeting")?.choice ?? undefined;
  return { read, take, resolve, receipt, decision, device, logs, guarded, fault, drafts, wait,
    body: () => device.vault.textOf(target), restart: async () => { await device.close(); await start(); } };
}

test("dry run does nothing; a no-op still records the selected passage, not the surrounding file", { tags: ["sync.conflict-safe-choice"] }, async t => {
  const s = await setup(t), input = await s.take("first");
  await s.resolve(input, "preview", true);
  assert.equal(s.receipt(), undefined);
  assert.deepEqual(s.logs, []);
  assert.equal((await s.resolve(input)).changed, false);
  assert.deepEqual(s.decision(), { take: "first", selected: sha256("Tue\n") });
  assert.equal(s.guarded.length, 0);
  assert.equal(s.body(), initial);
});

for (const cut of ["before-prepared", "prepared", "backup", "guarded", "turn", "write", "wrote", "before-saved", "saved", "before-decision", "decided"]) {
  test("reopening after " + cut + " retries only the missing steps", { tags: ["sync.conflict-safe-choice"] }, async t => {
    const s = await setup(t), input = await s.take();
    s.fault.at = cut;
    await assert.rejects(s.resolve(input));
    if (cut !== "decided") assert.equal(s.decision(), undefined);
    await s.restart();
    assert.equal((await s.resolve(input)).state, "chosen");
    assert.equal(s.body(), result);
    assert.equal(s.guarded.length, 1);
    assert.equal(s.guarded[0], initial);
    assert.equal(s.logs.filter(x => x === "wrote").length, 1);
    assert.deepEqual(s.decision(), { take: "second", selected: sha256("Wed\n") });
  });
}

test("edits before review survive, edits after review require an explicit current choice with their own digest", { tags: ["sync.conflict-safe-choice"] }, async t => {
  const s = await setup(t), input = await s.take();
  const next = initial.replace("Tue", "Thu");
  s.device.vault.seed(path, next);
  await assert.rejects(s.resolve(input), { code: "stale" });
  assert.deepEqual((await s.read()).allowed, ["current"]);
  assert.equal((await s.resolve(await s.take("current"), "keep")).changed, false);
  assert.deepEqual(s.decision(), { take: "current", selected: sha256(next) });
  assert.equal(s.body(), next);
});

for (const late of ["late", "revoked", "managed"]) {
  test("a live turn that became " + late + " cannot write via a fallback or close the question", { tags: ["sync.conflict-safe-choice"] }, async t => {
    const s = await setup(t), input = await s.take();
    s.fault.at = late;
    await assert.rejects(s.resolve(input));
    assert.equal(s.decision(), undefined);
    assert.ok(!s.logs.includes("replace") && !s.logs.includes("write"));
    assert.equal(s.body(), late === "late" ? initial + "typed" : initial);
  });
}

test("a changed file after an interrupted write must not be overwritten or silently confirmed", { tags: ["sync.conflict-safe-choice"] }, async t => {
  const s = await setup(t), input = await s.take();
  s.fault.at = "wrote";
  await assert.rejects(s.resolve(input));
  s.device.vault.seed(path, result + "Typed");
  await s.restart();
  await assert.rejects(s.resolve(input), { code: "stale" });
  assert.equal(s.body(), result + "Typed");
  assert.equal(s.decision(), undefined);
  await s.resolve(await s.take("current"), "fresh");
  assert.equal(s.decision()?.selected, sha256(result + "Typed"));
});

test("an unclosed fence uses the compare-and-save Pages path with one preceding backup", { tags: ["sync.conflict-safe-choice"] }, async t => {
  const s = await setup(t, { body: "~~~\r\n" + initial });
  s.fault.at = "broken";
  await s.resolve(await s.take());
  assert.equal(s.guarded.length, 1);
  assert.ok(s.logs.includes("replace"));
  assert.equal(s.body(), "~~~\r\n" + result);
});

test("the exact actor, permissions and copy bytes are part of the comparison", { tags: ["sync.conflict-safe-choice"] }, async t => {
  const copy = "Other.png";
  const s = await setup(t, { path: "Photo.png", body: "light", issue: { ...issue, kind: "binary", anchor: null,
    first: side("light"), second: { ...side("dark"), copy: { path: copy, sum: sha256("dark") } } } });
  s.device.vault.seed(copy, "dark");
  const input = await s.take();
  await assert.rejects(s.wait(s.device.orbit.as({ person: "bob" }, "window").call(resolveFileConflict, input)));
  s.fault.denied = true;
  assert.equal((await s.read()).allowed.length, 0);
  await assert.rejects(s.resolve(input), { code: "denied" });
  s.fault.denied = false;
  s.device.vault.seed(copy, "changed");
  await assert.rejects(s.resolve(input), { code: "stale" });
  assert.equal((await s.read()).allowed.length, 0);
  assert.equal(s.body(), "light");
  assert.equal(s.device.vault.textOf(copy), "changed");
  assert.equal(s.decision(), undefined);
  assert.equal(s.logs.length, 0);
});

test("a private Pages conflict is closed only here and never promoted to shared evidence", { tags: ["sync.conflict-safe-choice"] }, async t => {
  const s = await setup(t, { draft: true });
  await s.resolve(await s.take());
  assert.equal(s.body(), result);
  assert.equal(s.receipt()?.stage, "saved");
  assert.equal(s.decision(), undefined);
  assert.equal(s.drafts.length, 0);
  assert.ok(!s.device.disk.names("log/").some(name => s.device.disk.peek(name)?.includes("local-conflict:")));
});

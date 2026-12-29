import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { applyDecision, archiveDecision, conclude, correctWording, decisions, deleteDecision, getDecision, objectToDecision, oldDecisionWriter, propose, reopenDecision, reword, startVote, updateDecision, vote, withdraw, wordingOf, type DecisionKey } from "../../../../src/contracts/decision.ts";
import { privateFolder } from "../../../../src/contracts/guard.ts";
import { surroundings } from "../../../../src/contracts/services.ts";
import { transport, type CarrierState, type Transport } from "../../../../src/contracts/sync.ts";
import { listRemarks, oldVersion, start, updateRemark } from "../../../../src/contracts/transfer.ts";
import { files, offer, updateSettings, type FileInfo, type Files, type Setup } from "../../../../src/kernel/index.ts";
import { modules } from "../../../../src/modules/index.ts";
import { hostDevice } from "../../../../src/platform/host/form.ts";
import { ActiveWorld, Device } from "../../../kit/world/world.ts";
import { readExpected, readStore } from "./source.ts";

const baselineId = "90000000-0000-4000-8000-000000000001";
const orphanId = "90000000-0000-4000-8000-000000000002";
const unresolvedId = "90000000-0000-4000-8000-000000000003";
const baselineKey: DecisionKey = `decision:${baselineId}`;
const orphanKey: DecisionKey = `decision:${orphanId}`;
const unresolvedKey: DecisionKey = `decision:${unresolvedId}`;

const referenceClock = "2026-09-15T12:00:00.000Z";
const referenceNow = Date.parse(referenceClock);

const settledState: CarrierState = {
  phase: "settled",
  waiting: 0,
  since: referenceClock,
  says: null,
  cause: null,
};

class SettledTransport implements Transport {
  state: CarrierState = settledState;
  watch() { return () => {}; }
  held() { return new Map(); }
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
  readonly texts: Map<string, string>;
  constructor(texts: Map<string, string>) { this.texts = texts; }
  *all(): Iterable<FileInfo> {
    for (const [path, text] of this.texts) yield { path, bytes: Buffer.byteLength(text), changed: 1, folder: false };
  }
  get(path: string) {
    const text = this.texts.get(path);
    return text === undefined ? undefined : { path, bytes: Buffer.byteLength(text), changed: 1, folder: false };
  }
  async read(path: string) { return this.texts.get(path)!; }
  async bytes(path: string) { return new TextEncoder().encode(this.texts.get(path)); }
  async write(path: string, seen: string | null, text: string) {
    if (seen === null && this.texts.has(path)) return false;
    this.texts.set(path, text);
    return true;
  }
  async move() { return false; }
  async trash() {}
}

function storeTexts(name: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [path, bytes] of readStore(name).files) out.set(path, bytes.toString("utf8"));
  return out;
}

async function openFixtureDevice(t: TestContext, initialFiles: Map<string, string>) {
  const world = new ActiveWorld(127);
  world.now = referenceNow;
  const vault = new MemoryVault(initialFiles);
  const device = new Device(world, modules, "gh-linwei", { privacy: { git: async () => "excluded" } });
  device.setup = (): Setup => ({
    person: "gh-linwei",
    language: () => "en",
    workspace: { kind: "team", name: "PackDecisionVault" },
    environment: { device: "computer", role: "maintainer" },
    services: [
      offer(files, { for: () => vault }),
      offer(surroundings, { ...hostDevice({ isPhone: false }), app: "1.16", language: "en", dark: false, fontSize: 16, timeZone: "UTC", reducedMotion: false, online: true, carrier: "git" }),
      offer(transport, new SettledTransport()),
      offer(oldVersion, {
        async records() {
          return {
            store: "team" as const,
            host: {
              paths: () => initialFiles.keys(),
              roster: [
                { login: "linwei", label: "林微" },
                { login: "mayabrooks", label: "Maya Brooks" },
                { login: "chenmo", label: "陈默" },
              ],
              read: async path => initialFiles.get(path),
            },
          };
        },
        read: async path => initialFiles.get(path) ?? null,
        devices: async () => [],
      }),
    ],
  });
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.still());
  await world.finish(orbit.part("sync").start());
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.part("document").start());
  await world.finish(orbit.part("decision").start());
  await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
  await world.finish(orbit.me.call(updateSettings, { set: { [privateFolder.id]: "Private" }, for: "team" }));
  await world.finish(orbit.still());
  world.now = referenceNow;

  const runTransfer = () => world.finish(orbit.me.call(start, {}, { press: orbit.press() }));
  const get = (key: DecisionKey) => world.finish(orbit.me.call(getDecision, { decision: key })).then(r => r.out);
  const cast = (key: DecisionKey, option: string) => {
    const row = orbit.me.get(decisions, key)!;
    return world.finish(orbit.me.call(vote, { decision: key, wording: wordingOf(row), options: [option] }, { press: orbit.press(), expect: row.$.revision }));
  };
  const missingPackRecords = async () => {
    const all = (await world.finish(orbit.me.call(listRemarks, {}))).out.remarks;
    return [...new Set(all.filter(r => r.is === "missing-pack" && r.kind === "decision").map(r => r.record))].sort();
  };
  const settleMissingPacks = async () => {
    const all = (await world.finish(orbit.me.call(listRemarks, {}))).out.remarks;
    for (const row of all) {
      if (row.is === "missing-pack") await world.finish(orbit.me.call(updateRemark, { remark: row.remark }));
    }
  };
  return { world, orbit, files: initialFiles, runTransfer, get, cast, missingPackRecords, settleMissingPacks };
}

test("core-127: live decisions across Stage 1 (pre-index), fresh Stage 2a (index without pack body), and Stage 2b (pack body arrives)", { tags: ["transfer.import-records", "decision.record"] }, async t => {
  const expectedStage1 = readExpected("accident-pack-deletions-first") as { referenceClock?: string };
  assert.equal(expectedStage1.referenceClock, referenceClock);

  const stage1Files = storeTexts("accident-pack-deletions-first");
  const stage2Files = storeTexts("accident-pack-deletions-first-stage2");
  const indexPath = [...stage2Files.keys()].find(path => path.endsWith(".index.json"))!;
  const bodyPath = indexPath.replace(/\.index\.json$/, ".json");
  assert.ok(stage2Files.has(indexPath) && stage2Files.has(bodyPath));

  const dev = await openFixtureDevice(t, new Map(stage1Files));
  await dev.runTransfer();

  const baseline = await dev.get(baselineKey);
  assert.equal(baseline.state, "open");
  assert.equal(baseline.outcome, null);
  assert.equal(baseline.poll?.canVote, true);
  await dev.cast(baselineKey, "keep");
  const baselineAfterVote = await dev.get(baselineKey);
  assert.equal(baselineAfterVote.poll?.ballots.some(b => b.voter === "gh-linwei" && b.options[0] === "keep"), true);

  assert.equal(dev.orbit.me.get(decisions, orphanKey), undefined);
  await assert.rejects(dev.get(orphanKey), { code: "missing" });
  assert.deepEqual(await dev.missingPackRecords(), [orphanId, unresolvedId]);

  const unresolvedStage1 = await dev.get(unresolvedKey);
  assert.equal(unresolvedStage1.state, "incomplete");
  assert.equal(unresolvedStage1.outcome, null);
  assert.equal(unresolvedStage1.poll?.canVote, false);
  assert.equal(unresolvedStage1.step, null);
  await assert.rejects(dev.cast(unresolvedKey, "y"), { code: "not-voting" });
  await assert.rejects(
    dev.world.finish(dev.orbit.me.call(conclude, { decision: unresolvedKey, wording: unresolvedStage1.wording, review: unresolvedStage1.revision, outcome: ["y"], reason: "guess" }, { press: dev.orbit.press(), expect: unresolvedStage1.revision })),
    { code: "not-voting" },
  );

  const stage2aFreshFiles = new Map(stage1Files);
  stage2aFreshFiles.set(indexPath, stage2Files.get(indexPath)!);
  const fresh2a = await openFixtureDevice(t, stage2aFreshFiles);
  await fresh2a.runTransfer();
  assert.equal(fresh2a.orbit.me.get(decisions, orphanKey), undefined);
  assert.equal(fresh2a.orbit.me.get(decisions, unresolvedKey), undefined);
  assert.deepEqual(await fresh2a.missingPackRecords(), [orphanId, unresolvedId]);
  await assert.rejects(fresh2a.get(unresolvedKey), { code: "missing" });
  const fresh2aBaseline = await fresh2a.get(baselineKey);
  await assert.rejects(
    fresh2a.world.finish(fresh2a.orbit.me.call(vote, { decision: unresolvedKey, wording: "x", options: ["y"] }, { press: fresh2a.orbit.press(), expect: fresh2aBaseline.revision })),
    { code: "missing" },
  );
  await assert.rejects(
    fresh2a.world.finish(fresh2a.orbit.me.call(reopenDecision, { decision: unresolvedKey, closes: "2026-09-30T12:00:00.000Z" }, { press: fresh2a.orbit.press() })),
    { code: "missing" },
  );

  dev.files.set(indexPath, stage2Files.get(indexPath)!);
  await dev.runTransfer();
  assert.deepEqual(await dev.missingPackRecords(), [orphanId, unresolvedId]);
  await dev.settleMissingPacks();
  const unresolvedStage2a = await dev.get(unresolvedKey);
  assert.equal(unresolvedStage2a.state, "incomplete");
  await assert.rejects(
    dev.world.finish(dev.orbit.me.call(reopenDecision, { decision: unresolvedKey, closes: "2026-09-30T12:00:00.000Z" }, { press: dev.orbit.press() })),
    { code: "not-voting" },
  );

  dev.files.set(bodyPath, stage2Files.get(bodyPath)!);
  await dev.runTransfer();
  assert.deepEqual(await dev.missingPackRecords(), []);
  const orphanFinal = await dev.get(orphanKey);
  const unresolvedFinal = await dev.get(unresolvedKey);
  assert.equal(orphanFinal.state, "decided");
  assert.deepEqual(orphanFinal.outcome?.options, ["a"]);
  assert.equal(dev.orbit.me.get(decisions, orphanKey)?.missingPack, null);
  assert.deepEqual(dev.orbit.me.get(decisions, orphanKey)?.$.open, []);
  await assert.rejects(dev.cast(orphanKey, "b"), { code: "not-voting" });
  assert.equal(unresolvedFinal.state, "decided");
  assert.deepEqual(unresolvedFinal.outcome?.options, ["x"]);
  assert.equal(dev.orbit.me.get(decisions, unresolvedKey)?.missingPack, null);
  assert.deepEqual(dev.orbit.me.get(decisions, unresolvedKey)?.$.open, []);
  await assert.rejects(dev.cast(unresolvedKey, "y"), { code: "not-voting" });

  await fresh2a.settleMissingPacks();
  fresh2a.files.set(bodyPath, stage2Files.get(bodyPath)!);
  await fresh2a.runTransfer();
  assert.deepEqual(await fresh2a.missingPackRecords(), []);
  const freshOrphan = await fresh2a.get(orphanKey);
  const freshUnresolved = await fresh2a.get(unresolvedKey);
  assert.equal(freshOrphan.state, "decided");
  assert.deepEqual(freshOrphan.outcome?.options, ["a"]);
  await assert.rejects(fresh2a.cast(orphanKey, "b"), { code: "not-voting" });
  assert.equal(freshUnresolved.state, "decided");
  assert.deepEqual(freshUnresolved.outcome?.options, ["x"]);
  await assert.rejects(fresh2a.cast(unresolvedKey, "y"), { code: "not-voting" });

  const stage2bClean = await openFixtureDevice(t, new Map(stage2Files));
  await stage2bClean.runTransfer();
  assert.deepEqual(await stage2bClean.missingPackRecords(), []);
  assert.deepEqual((await stage2bClean.get(orphanKey)).outcome?.options, ["a"]);
  assert.deepEqual((await stage2bClean.get(unresolvedKey)).outcome?.options, ["x"]);
});

test("core-127: Stage 1 (pre-index) refuses reopen, conclude, vote, and every mutation on unresolved decision before pack arrives", { tags: ["transfer.import-records", "decision.record"] }, async t => {
  const stage1Files = storeTexts("accident-pack-deletions-first");
  const stage2Files = storeTexts("accident-pack-deletions-first-stage2");
  const indexPath = [...stage2Files.keys()].find(path => path.endsWith(".index.json"))!;
  const bodyPath = indexPath.replace(/\.index\.json$/, ".json");
  const dev = await openFixtureDevice(t, new Map(stage1Files));
  await dev.runTransfer();
  const shown = await dev.get(unresolvedKey);
  assert.equal(shown.state, "incomplete");
  const press = () => ({ press: dev.orbit.press(), expect: shown.revision });
  await assert.rejects(dev.world.finish(dev.orbit.me.call(reopenDecision, { decision: unresolvedKey, closes: "2026-09-30T12:00:00.000Z" }, press())), { code: "not-voting" });
  await assert.rejects(dev.world.finish(dev.orbit.me.call(conclude, { decision: unresolvedKey, wording: shown.wording, review: shown.revision, outcome: ["y"], reason: "guess" }, press())), { code: "not-voting" });
  await assert.rejects(dev.cast(unresolvedKey, "y"), { code: "not-voting" });
  await assert.rejects(dev.world.finish(dev.orbit.me.call(withdraw, { decision: unresolvedKey, wording: shown.wording }, press())), { code: "not-voting" });
  await assert.rejects(dev.world.finish(dev.orbit.me.call(startVote, { decision: unresolvedKey }, press())), { code: "not-voting" });
  await assert.rejects(dev.world.finish(dev.orbit.me.call(correctWording, { decision: unresolvedKey, wording: shown.wording, question: "Edited" }, press())), { code: "not-voting" });
  await assert.rejects(dev.world.finish(dev.orbit.me.call(reword, { decision: unresolvedKey, wording: shown.wording, question: "New", closes: "2026-09-30T12:00:00.000Z" }, press())), { code: "not-voting" });
  await assert.rejects(dev.world.finish(dev.orbit.me.call(updateDecision, { decision: unresolvedKey, set: { background: "Edited" } }, press())), { code: "not-voting" });
  await assert.rejects(dev.world.finish(dev.orbit.me.call(propose, { decision: unresolvedKey, wording: shown.wording, review: shown.revision, outcome: ["y"], reason: "draft" }, press())), { code: "not-voting" });
  await assert.rejects(dev.world.finish(dev.orbit.me.call(applyDecision, { decision: unresolvedKey, review: shown.revision, create: ["Follow up"] }, press())), { code: "not-voting" });
  await assert.rejects(dev.world.finish(dev.orbit.me.call(objectToDecision, { decision: unresolvedKey, wording: shown.wording, review: shown.revision, words: "objection" }, press())), { code: "not-voting" });
  await assert.rejects(dev.world.finish(dev.orbit.me.call(archiveDecision, { decisions: [unresolvedKey] }, press())), { code: "not-voting" });
  await assert.rejects(dev.world.finish(dev.orbit.me.call(deleteDecision, { decisions: [unresolvedKey] }, press())), { code: "not-voting" });

  dev.files.set(indexPath, stage2Files.get(indexPath)!);
  dev.files.set(bodyPath, stage2Files.get(bodyPath)!);
  await dev.runTransfer();
  const finalRow = await dev.get(unresolvedKey);
  assert.equal(finalRow.state, "decided");
  assert.deepEqual(finalRow.outcome?.options, ["x"]);
  assert.equal(dev.orbit.me.get(decisions, unresolvedKey)?.missingPack, null);
  assert.deepEqual(dev.orbit.me.get(decisions, unresolvedKey)?.$.open, []);
});

test("core-127: Stage 2a (.index.json arrived after Stage 1 import) locks an already-imported early-closed decision with legacy ballots and restores cleanly at Stage 2b", { tags: ["transfer.import-records", "decision.record"] }, async t => {
  const stage1Files = storeTexts("accident-pack-deletions-first");
  const earlyFiles = new Map<string, string>();
  for (const [path, text] of stage1Files) {
    if (path.includes("/events/2026-08/")) continue;
    earlyFiles.set(path, text);
  }
  const ballotPath = [...earlyFiles.keys()].find(path => path.includes("/events/2026-09/0000038f-0000-4000-8000-000000000002.json"))!;
  const openPath = [...earlyFiles.keys()].find(path => path.includes("/events/2026-09/0000038f-0000-4000-8000-000000000001.json"))!;
  const openEvent = JSON.parse(earlyFiles.get(openPath)!);
  const ballotEvent = JSON.parse(earlyFiles.get(ballotPath)!);
  const closeEvent = {
    schema: 1, id: "0000038f-0000-4000-8000-000000000099", entity: "decision", entityId: baselineId,
    actor: "linwei", at: "2026-09-05T10:00:00.000Z", parents: [openEvent.id],
    patch: { status: "closed", outcome: "change" },
  };
  const packBase = "Collaboration/log/packs/events/0000038f-0000-4000-8000-000000000098";
  const packIndex = JSON.stringify({
    schema: 1, id: "0000038f-0000-4000-8000-000000000098", actor: "linwei", at: "2026-09-12T09:00:00.000Z",
    topics: [{ kind: "decision", id: baselineId, last: closeEvent.at, records: [["decision", baselineId]], status: "closed" }],
    count: 3, bytes: 1500,
  });
  const packBody = JSON.stringify({
    schema: 1, id: "0000038f-0000-4000-8000-000000000098", actor: "linwei", at: "2026-09-12T09:00:00.000Z",
    topics: [{ kind: "decision", id: baselineId, last: closeEvent.at, records: [["decision", baselineId]], status: "closed" }],
    events: [openEvent, ballotEvent, closeEvent],
  });

  const dev = await openFixtureDevice(t, earlyFiles);
  await dev.runTransfer();
  const stage1Baseline = await dev.get(baselineKey);
  assert.equal(stage1Baseline.state, "open");
  assert.equal(stage1Baseline.poll?.canVote, true);
  assert.equal(stage1Baseline.poll?.ballots.length, 1);

  dev.files.delete(ballotPath);
  dev.files.set(packBase + ".index.json", packIndex);
  await dev.runTransfer();
  assert.deepEqual(await dev.missingPackRecords(), [baselineId]);
  const stage2aBaseline = await dev.get(baselineKey);
  assert.equal(stage2aBaseline.state, "incomplete");
  assert.equal(stage2aBaseline.poll?.canVote, false);
  assert.equal(dev.orbit.me.get(decisions, baselineKey)?.missingPack, true);
  assert.equal(Object.keys(dev.orbit.me.get(decisions, baselineKey)?.ballots ?? {}).length, 1);
  await assert.rejects(dev.cast(baselineKey, "keep"), { code: "not-voting" });
  await assert.rejects(
    dev.world.finish(dev.orbit.me.call(reopenDecision, { decision: baselineKey, closes: "2026-09-30T12:00:00.000Z" }, { press: dev.orbit.press() })),
    { code: "not-voting" },
  );
  await assert.rejects(
    dev.world.finish(dev.orbit.me.call(conclude, { decision: baselineKey, wording: stage2aBaseline.wording, review: stage2aBaseline.revision, outcome: ["keep"], reason: "guess" }, { press: dev.orbit.press(), expect: stage2aBaseline.revision })),
    { code: "not-voting" },
  );

  await dev.settleMissingPacks();
  dev.files.set(packBase + ".json", packBody);
  await dev.runTransfer();
  assert.deepEqual(await dev.missingPackRecords(), []);
  const stage2bBaseline = await dev.get(baselineKey);
  assert.equal(stage2bBaseline.state, "decided");
  assert.deepEqual(stage2bBaseline.outcome?.options, ["change"]);
  assert.equal(dev.orbit.me.get(decisions, baselineKey)?.missingPack, null);
  assert.deepEqual(dev.orbit.me.get(decisions, baselineKey)?.$.open, []);
  await assert.rejects(dev.cast(baselineKey, "keep"), { code: "not-voting" });
});

test("core-127: intact past-deadline open decision without missing packs stays unanswered and allows owner reopen or conclude", { tags: ["transfer.import-records", "decision.record"] }, async t => {
  const stage1Files = storeTexts("accident-pack-deletions-first");
  const intactFiles = new Map<string, string>();
  for (const [path, text] of stage1Files) {
    if (path.includes("0000038f-0000-4000-8000-000000000005.json")) continue;
    intactFiles.set(path, text);
  }
  const dev = await openFixtureDevice(t, intactFiles);
  await dev.runTransfer();
  assert.deepEqual(await dev.missingPackRecords(), []);
  const shown = await dev.get(unresolvedKey);
  assert.equal(shown.state, "unanswered");
  assert.equal(dev.orbit.me.get(decisions, unresolvedKey)?.missingPack, null);
  await dev.world.finish(dev.orbit.me.call(reopenDecision, { decision: unresolvedKey, closes: "2026-09-30T12:00:00.000Z" }, { press: dev.orbit.press() }));
  assert.equal((await dev.get(unresolvedKey)).state, "open");
});

const baselineEvent = (n: string, at: string, parents: string[], patch: object) => JSON.stringify({
  schema: 1, id: `0000038f-0000-4000-8000-0000000000${n}`, entity: "decision", entityId: baselineId, actor: "linwei", at,
  parents: parents.map(p => `0000038f-0000-4000-8000-0000000000${p}`), patch,
}, null, 2);
const eventPath = (n: string) => `Collaboration/log/events/2026-09/0000038f-0000-4000-8000-0000000000${n}.json`;

test("core-127: a held open decision whose full history stays open (extension after ballot and out-of-order voters) clears missingPack on Stage 2b", { tags: ["transfer.import-records", "decision.record"] }, async t => {
  const files = new Map<string, string>();
  for (const [path, text] of storeTexts("accident-pack-deletions-first")) if (!path.includes("/events/2026-08/")) files.set(path, text);
  files.set(eventPath("10"), baselineEvent("10", "2026-09-04T09:00:00.000Z", ["01"], { closesAt: "2026-10-05T12:00:00.000Z" }));
  files.set(eventPath("13"), JSON.stringify({
    schema: 1, id: "0000038f-0000-4000-8000-000000000013", entity: "ballot", entityId: `${baselineId}--chenmo`,
    actor: "chenmo", at: "2026-09-05T09:00:00.000Z", parents: [],
    patch: { owner: "chenmo", decisionId: baselineId, choices: ["keep"], otherText: "", withdrawn: false },
  }, null, 2));
  const dev = await openFixtureDevice(t, files);
  await dev.runTransfer();
  assert.equal((await dev.get(baselineKey)).state, "open");
  assert.equal(dev.orbit.me.get(decisions, baselineKey)?.closes, "2026-10-05T12:00:00.000Z");

  dev.files.set(eventPath("12"), baselineEvent("12", "2026-09-06T09:00:00.000Z", ["11"], { closesAt: "2026-10-09T12:00:00.000Z" }));
  await dev.runTransfer();
  assert.equal((await dev.get(baselineKey)).state, "incomplete");
  assert.equal(dev.orbit.me.get(decisions, baselineKey)?.missingPack, true);
  await assert.rejects(dev.cast(baselineKey, "keep"), { code: "not-voting" });

  dev.files.set(eventPath("11"), baselineEvent("11", "2026-09-05T10:00:00.000Z", ["10"], { rationale: "Arrived late" }));
  await dev.runTransfer();
  const after = await dev.get(baselineKey);
  const row = dev.orbit.me.get(decisions, baselineKey)!;
  assert.equal(after.state, "open");
  assert.equal(row.missingPack, null);
  assert.equal(row.closes, "2026-10-09T12:00:00.000Z");
  assert.deepEqual(row.$.open, []);
  await dev.cast(baselineKey, "change");
  assert.equal((await dev.get(baselineKey)).poll?.ballots.some(b => b.voter === "gh-linwei" && b.options[0] === "change"), true);
});

test("core-127: a local edit made before Stage 2a hold survives Stage 2b closure with zero clashes", { tags: ["transfer.import-records", "decision.record"] }, async t => {
  const earlyFiles = new Map<string, string>();
  for (const [path, text] of storeTexts("accident-pack-deletions-first")) if (!path.includes("/events/2026-08/")) earlyFiles.set(path, text);
  const ballotPath = [...earlyFiles.keys()].find(path => path.includes("/events/2026-09/0000038f-0000-4000-8000-000000000002.json"))!;
  const openPath = [...earlyFiles.keys()].find(path => path.includes("/events/2026-09/0000038f-0000-4000-8000-000000000001.json"))!;
  const openEvent = JSON.parse(earlyFiles.get(openPath)!);
  const ballotEvent = JSON.parse(earlyFiles.get(ballotPath)!);
  const closeEvent = {
    schema: 1, id: "0000038f-0000-4000-8000-000000000099", entity: "decision", entityId: baselineId,
    actor: "linwei", at: "2026-09-05T10:00:00.000Z", parents: [openEvent.id], patch: { status: "closed", outcome: "change" },
  };
  const packBase = "Collaboration/log/packs/events/0000038f-0000-4000-8000-000000000098";
  const head = {
    schema: 1, id: "0000038f-0000-4000-8000-000000000098", actor: "linwei", at: "2026-09-12T09:00:00.000Z",
    topics: [{ kind: "decision", id: baselineId, last: closeEvent.at, records: [["decision", baselineId]], status: "closed" }],
  };
  const dev = await openFixtureDevice(t, earlyFiles);
  await dev.runTransfer();
  const before = dev.orbit.me.get(decisions, baselineKey)!;
  await dev.world.finish(dev.orbit.me.call(updateDecision, {
    decision: baselineKey, set: { background: "Mine" }, closes: "2026-10-02T12:00:00.000Z",
  }, { press: dev.orbit.press(), expect: before.$.revision }));
  dev.files.delete(ballotPath);
  dev.files.set(packBase + ".index.json", JSON.stringify({ ...head, count: 3, bytes: 1500 }));
  await dev.runTransfer();
  assert.equal(dev.orbit.me.get(decisions, baselineKey)?.missingPack, true);
  await dev.settleMissingPacks();
  dev.files.set(packBase + ".json", JSON.stringify({ ...head, events: [openEvent, ballotEvent, closeEvent] }));
  await dev.runTransfer();
  const row = dev.orbit.me.get(decisions, baselineKey)!;
  assert.equal(row.missingPack, null);
  assert.equal(row.closes, "2026-10-02T12:00:00.000Z");
  assert.deepEqual(row.outcome?.options, ["change"]);
  assert.deepEqual(row.$.open, []);
});

test("core-127: unrelated comment orphan or indexed non-matching pack does not freeze intact past-deadline decision while unindexed failed pack still holds it", { tags: ["transfer.import-records", "decision.record"] }, async t => {
  const stage1Files = storeTexts("accident-pack-deletions-first");
  const scopedFiles = new Map<string, string>();
  for (const [path, text] of stage1Files) {
    if (path.includes("0000038f-0000-4000-8000-000000000005.json")) continue;
    scopedFiles.set(path, text);
  }
  scopedFiles.set("Collaboration/log/events/2026-09/0000038f-0000-4000-8000-000000000050.json", JSON.stringify({
    schema: 1, id: "0000038f-0000-4000-8000-000000000050", entity: "comment", entityId: "91000000-0000-4000-8000-000000000099",
    actor: "linwei", at: "2026-09-04T09:00:00.000Z", parents: ["0000038f-0000-4000-8000-000000000049"],
    patch: { text: "orphan comment reply" },
  }));
  scopedFiles.set("Collaboration/log/packs/events/0000038f-0000-4000-8000-000000000051.index.json", JSON.stringify({
    schema: 1, id: "0000038f-0000-4000-8000-000000000051", actor: "linwei", at: "2026-09-12T09:00:00.000Z",
    topics: [{ kind: "thread", id: "91000000-0000-4000-8000-000000000099", last: "2026-09-04T09:00:00.000Z", records: [] }],
    count: 1, bytes: 400,
  }));
  const dev = await openFixtureDevice(t, scopedFiles);
  await dev.runTransfer();
  assert.equal((await dev.get(unresolvedKey)).state, "unanswered");
  assert.equal(dev.orbit.me.get(decisions, unresolvedKey)?.missingPack, null);

  const unindexedFiles = new Map<string, string>();
  for (const [path, text] of stage1Files) {
    if (path.includes("0000038f-0000-4000-8000-000000000005.json")) continue;
    unindexedFiles.set(path, text);
  }
  unindexedFiles.set("Collaboration/log/packs/events/0000038f-0000-4000-8000-000000000052.json", '{"schema":1,"events":[');
  const unindexed = await openFixtureDevice(t, unindexedFiles);
  await unindexed.runTransfer();
  assert.equal((await unindexed.get(unresolvedKey)).state, "incomplete");
  assert.equal(unindexed.orbit.me.get(decisions, unresolvedKey)?.missingPack, true);
});

test("core-127: an explicit hold with private:true never overwrites a decision, and an unchanged Stage 2b pack still clears missingPack", { tags: ["transfer.import-records", "decision.record"] }, async t => {
  const files = new Map<string, string>();
  for (const [path, text] of storeTexts("accident-pack-deletions-first")) if (!path.includes("/events/2026-08/")) files.set(path, text);
  const ballotPath = [...files.keys()].find(path => path.includes("/events/2026-09/0000038f-0000-4000-8000-000000000002.json"))!;
  const openPath = [...files.keys()].find(path => path.includes("/events/2026-09/0000038f-0000-4000-8000-000000000001.json"))!;
  const openEvent = JSON.parse(files.get(openPath)!);
  const ballotEvent = JSON.parse(files.get(ballotPath)!);
  const dev = await openFixtureDevice(t, files);
  await dev.runTransfer();
  const initialQuestion = dev.orbit.me.get(decisions, baselineKey)!.question;

  const ignored = await dev.world.finish(dev.orbit.me.call(oldDecisionWriter.team, {
    key: baselineKey, private: true, hold: true,
    record: { from: "team:decision", place: "Private/hold.json", values: { question: "", several: false, own: false, majority: false, archived: false, background: "", reason: "", priority: "none", missingPack: true } },
  }, { press: dev.orbit.press() }));
  assert.equal(ignored.out, "nothing-new");
  assert.equal(dev.orbit.me.get(decisions, baselineKey)?.question, initialQuestion);
  assert.equal(dev.orbit.me.get(decisions, baselineKey)?.missingPack, null);

  const packBase = "Collaboration/log/packs/events/0000038f-0000-4000-8000-000000000097";
  const head = {
    schema: 1, id: "0000038f-0000-4000-8000-000000000097", actor: "linwei", at: "2026-09-12T09:00:00.000Z",
    topics: [{ kind: "decision", id: baselineId, last: ballotEvent.at, records: [["decision", baselineId]], status: "open" }],
  };
  dev.files.delete(ballotPath);
  dev.files.set(packBase + ".index.json", JSON.stringify({ ...head, count: 2, bytes: 1100 }));
  await dev.runTransfer();
  assert.equal(dev.orbit.me.get(decisions, baselineKey)?.missingPack, true);

  await dev.settleMissingPacks();
  dev.files.set(packBase + ".json", JSON.stringify({ ...head, events: [openEvent, ballotEvent] }));
  await dev.runTransfer();
  const released = await dev.get(baselineKey);
  assert.equal(released.state, "open");
  assert.equal(dev.orbit.me.get(decisions, baselineKey)?.missingPack, null);
  assert.deepEqual(dev.orbit.me.get(decisions, baselineKey)?.$.open, []);
});

test("core-127: clock-behind child event after Stage 2a hold (no ballots and with ballot) still clears missingPack on Stage 2b", { tags: ["transfer.import-records", "decision.record"] }, async t => {
  const files = new Map<string, string>();
  for (const [path, text] of storeTexts("accident-pack-deletions-first")) {
    if (!path.includes("0000038f-0000-4000-8000-000000000005.json")) files.set(path, text);
  }
  const unresolvedEvent = (n: string, at: string, parents: string[], patch: object) => JSON.stringify({
    schema: 1, id: `0000038f-0000-4000-8000-0000000000${n}`, entity: "decision", entityId: unresolvedId, actor: "linwei", at,
    parents: parents.map(p => `0000038f-0000-4000-8000-0000000000${p}`), patch,
  }, null, 2);
  files.set(eventPath("10"), unresolvedEvent("10", "2026-09-10T09:00:00.000Z", ["06"], { closesAt: "2026-09-14T12:00:00.000Z" }));
  const dev = await openFixtureDevice(t, files);
  await dev.runTransfer();
  assert.equal((await dev.get(unresolvedKey)).state, "open");
  assert.equal(dev.orbit.me.get(decisions, unresolvedKey)?.missingPack, null);

  files.set(eventPath("12"), unresolvedEvent("12", "2026-09-05T09:00:00.000Z", ["11"], { closesAt: "2026-09-25T12:00:00.000Z", rationale: "late child" }));
  await dev.runTransfer();
  assert.equal((await dev.get(unresolvedKey)).state, "incomplete");
  assert.equal(dev.orbit.me.get(decisions, unresolvedKey)?.missingPack, true);
  await assert.rejects(dev.cast(unresolvedKey, "x"), { code: "not-voting" });

  files.set(eventPath("11"), unresolvedEvent("11", "2026-09-03T09:00:00.000Z", ["10"], { rationale: "clock behind" }));
  await dev.runTransfer();
  const released = await dev.get(unresolvedKey);
  const row = dev.orbit.me.get(decisions, unresolvedKey)!;
  assert.equal(released.state, "open");
  assert.equal(row.missingPack, null);
  assert.equal(row.closes, "2026-09-25T12:00:00.000Z");
  assert.deepEqual(row.$.open, []);
  await dev.cast(unresolvedKey, "x");
  assert.equal((await dev.get(unresolvedKey)).poll?.ballots.some(b => b.voter === "gh-linwei" && b.options[0] === "x"), true);

  const ballotFiles = new Map<string, string>();
  for (const [path, text] of storeTexts("accident-pack-deletions-first")) if (!path.includes("/events/2026-08/")) ballotFiles.set(path, text);
  const ballotPath = [...ballotFiles.keys()].find(path => path.includes("/events/2026-09/0000038f-0000-4000-8000-000000000002.json"))!;
  const origBallot = JSON.parse(ballotFiles.get(ballotPath)!);
  ballotFiles.set(ballotPath, JSON.stringify({ ...origBallot, at: "2026-09-10T09:00:00.000Z" }, null, 2));
  const dev2 = await openFixtureDevice(t, ballotFiles);
  await dev2.runTransfer();
  assert.equal((await dev2.get(baselineKey)).state, "open");

  ballotFiles.set(eventPath("22"), baselineEvent("22", "2026-09-05T09:00:00.000Z", ["21"], { closesAt: "2026-10-12T12:00:00.000Z" }));
  await dev2.runTransfer();
  assert.equal((await dev2.get(baselineKey)).state, "incomplete");
  assert.equal(dev2.orbit.me.get(decisions, baselineKey)?.missingPack, true);

  ballotFiles.set(eventPath("21"), baselineEvent("21", "2026-09-03T09:00:00.000Z", ["01"], { rationale: "clock behind parent" }));
  ballotFiles.set(eventPath("23"), JSON.stringify({
    schema: 1, id: "0000038f-0000-4000-8000-000000000023", entity: "ballot", entityId: `${baselineId}--mayabrooks`,
    actor: "mayabrooks", at: "2026-09-04T09:00:00.000Z", parents: [origBallot.id],
    patch: { owner: "mayabrooks", decisionId: baselineId, choices: ["change"], otherText: "", withdrawn: false },
  }, null, 2));
  await dev2.runTransfer();
  const after2 = await dev2.get(baselineKey);
  const row2 = dev2.orbit.me.get(decisions, baselineKey)!;
  assert.equal(after2.state, "open");
  assert.equal(row2.missingPack, null);
  assert.equal(row2.closes, "2026-10-12T12:00:00.000Z");
  assert.deepEqual(row2.ballots["gh-mayabrooks"]?.at(-1)?.options, ["change"]);
  assert.deepEqual(row2.$.open, []);
});

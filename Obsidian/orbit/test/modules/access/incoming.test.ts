import assert from "node:assert/strict";
import { test } from "node:test";
import { enforceRules, places, pushAttestations } from "../../../src/contracts/access.ts";
import type { Moving } from "../../../src/contracts/guard.ts";
import { settings, sha256, type Act, type Context, type Seal } from "../../../src/kernel/index.ts";
import { createIncomingInspector, replayCommitLogs, verifyEd25519Seal, type ReplayEnv } from "../../../src/modules/access/incoming.ts";
import type { Places } from "../../../src/modules/access/places.ts";

const utf8 = new TextEncoder();
const toBase64Url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

interface KeyedDevice {
  readonly device: string;
  readonly writer: string;
  readonly key: string;
  readonly privateKey: CryptoKey;
}

async function makeDevice(device: string, writer: string): Promise<KeyedDevice> {
  const pair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const rawPub = await crypto.subtle.exportKey("raw", pair.publicKey);
  return { device, writer, key: toBase64Url(rawPub), privateKey: pair.privateKey };
}

async function makeSealedFile(
  dev: KeyedDevice,
  acts: readonly Act[],
  options: { readonly unsigned?: boolean; readonly badSig?: boolean } = {},
): Promise<readonly [string, string]> {
  const group = acts.map(act => JSON.stringify(act)).join("\n") + "\n";
  const groupSum = (await sha256(group)).slice(0, 20);
  let seal: Seal;
  if (options.unsigned) {
    seal = { seal: "", of: acts.length, sum: groupSum };
  } else {
    const rawSig = await crypto.subtle.sign("Ed25519", dev.privateKey, utf8.encode("orbit/log/1\n" + group));
    const sig = options.badSig ? "A".repeat(86) : toBase64Url(rawSig);
    seal = { seal: dev.key, of: acts.length, sum: groupSum, sig };
  }
  const text = group + JSON.stringify(seal) + "\n";
  const fileSum = (await sha256(text)).slice(0, 20);
  return [`log/${dev.device}/${dev.writer}-1-${acts.length}.${fileSum}.jsonl`, text] as const;
}

function makeAct(
  dev: KeyedDevice,
  seq: number,
  person: string,
  op: string,
  changes: Act["do"],
  extra: Partial<Act> = {},
): Act {
  return {
    v: 1,
    act: `${dev.writer}.${seq}`,
    n: seq,
    at: "2026-01-01T00:00:00.000Z",
    by: { person },
    device: dev.device,
    via: "window",
    op,
    do: changes,
    ...extra,
  };
}

function makeEnv(vouched: ReadonlyMap<string, { readonly device: string; readonly person: string }>, maintainers: ReadonlySet<string>): ReplayEnv {
  return {
    vouches(key, device, person) {
      const entry = vouched.get(key);
      return !!entry && entry.device === device && entry.person === person;
    },
    maintained(stamp) {
      return !!stamp.by && !stamp.by.agent && maintainers.has(stamp.by.person);
    },
    maintainers: () => [...maintainers],
    nameOf: person => ({ zh: person, en: person }),
    who: id => id,
  };
}

test("forged unsigned or badly sealed log acts cannot disable enforceRules or unlock a folder", {
  tags: ["access.enforce"],
}, async () => {
  const alice = await makeDevice("dev-alice", "alicewriter0001");
  const env = makeEnv(new Map([[alice.key, { device: alice.device, person: "alice" }]]), new Set(["alice"]));

  const a1 = makeAct(alice, 1, "alice", "settings.update", [{
    in: settings.id,
    id: "access",
    made: true,
    seen: [],
    set: { ["values/" + enforceRules.id]: true },
  }]);
  const a2 = makeAct(alice, 2, "alice", "access.protect", [{
    in: places.id,
    id: "place:locked",
    made: true,
    seen: [],
    set: { path: "Locked", locked: true, duty: "", owners: ["alice"], edits: "owners" },
  }], { after: a1.act });

  const forgedOff = makeAct(alice, 3, "alice", "settings.update", [{
    in: settings.id,
    id: "access",
    seen: [a1.act],
    set: { ["values/" + enforceRules.id]: false },
  }], { after: a2.act });
  const forgedUnlock = makeAct(alice, 4, "alice", "access.protect", [{
    in: places.id,
    id: "place:locked",
    seen: [a2.act],
    set: { locked: false },
  }], { after: forgedOff.act });

  const [goodName, goodText] = await makeSealedFile(alice, [a1, a2]);
  const [unsignedName, unsignedText] = await makeSealedFile(alice, [forgedOff], { unsigned: true });
  const [badSigName, badSigText] = await makeSealedFile(alice, [forgedUnlock], { badSig: true });

  assert.equal(await verifyEd25519Seal("tampered\n", { seal: alice.key, of: 1, sig: "A".repeat(86) }), false);

  const replayed = await replayCommitLogs(
    new Map([[goodName, goodText], [unsignedName, unsignedText], [badSigName, badSigText]]),
    env,
  );
  assert.equal(replayed.enforced, true);
  assert.equal(replayed.judge.may({ does: "edit", path: "Locked/Secret.md" }, { person: "bob", solo: false, maintains: false }).yes, false);
});

test("signed non-maintainer acts cannot disable enforceRules, unlock a folder, clear edits, or move a folder rule", {
  tags: ["access.enforce"],
}, async () => {
  const alice = await makeDevice("dev-alice", "alicewriter0002");
  const bob = await makeDevice("dev-bob", "bobwriter000002");
  const env = makeEnv(new Map([
    [alice.key, { device: alice.device, person: "alice" }],
    [bob.key, { device: bob.device, person: "bob" }],
  ]), new Set(["alice"]));

  const a1 = makeAct(alice, 1, "alice", "settings.update", [{
    in: settings.id,
    id: "access",
    made: true,
    seen: [],
    set: { ["values/" + enforceRules.id]: true },
  }]);
  const a2 = makeAct(alice, 2, "alice", "access.update", [{
    in: places.id,
    id: "place:finance",
    made: true,
    seen: [],
    set: { path: "Finance", locked: true, duty: "", "owners/alice": true, edits: "owners" },
  }], { after: a1.act });

  const b1 = makeAct(bob, 1, "bob", "settings.update", [{
    in: settings.id,
    id: "access",
    seen: [a1.act],
    set: { ["values/" + enforceRules.id]: false },
  }]);
  const b2 = makeAct(bob, 2, "bob", "access.protect", [{
    in: places.id,
    id: "place:finance",
    seen: [a2.act],
    set: { locked: false },
  }], { after: b1.act });
  const b3 = makeAct(bob, 3, "bob", "access.update", [{
    in: places.id,
    id: "place:finance",
    seen: [a2.act],
    set: { edits: null },
  }], { after: b2.act });
  const b4 = makeAct(bob, 4, "bob", "access.carry", [{
    in: places.id,
    id: "place:finance",
    seen: [a2.act],
    set: { path: "Elsewhere" },
  }], { after: b3.act });

  const [aliceName, aliceText] = await makeSealedFile(alice, [a1, a2]);
  const [bobName, bobText] = await makeSealedFile(bob, [b1, b2, b3, b4]);

  const replayed = await replayCommitLogs(new Map([[aliceName, aliceText], [bobName, bobText]]), env);
  assert.equal(replayed.enforced, true);
  assert.equal(replayed.judge.may({ does: "edit", path: "Finance/Budget.md" }, { person: "bob", solo: false, maintains: false }).yes, false);
});

test("push attestations fail when replayed onto a different base or blob OID, while verified sshAuthor works and backdated timestamps have no effect", {
  tags: ["access.enforce"],
}, async () => {
  const alice = await makeDevice("dev-alice", "alicewriter0003");
  const carol = await makeDevice("dev-carol", "carolwriter0003");
  const vouched = new Map([
    [alice.key, { device: alice.device, person: "alice" }],
    [carol.key, { device: carol.device, person: "carol" }],
  ]);

  const a1 = makeAct(alice, 1, "alice", "settings.update", [{
    in: settings.id,
    id: "access",
    made: true,
    seen: [],
    set: { ["values/" + enforceRules.id]: true },
  }]);
  const a2 = makeAct(alice, 2, "alice", "access.update", [{
    in: places.id,
    id: "place:finance",
    made: true,
    seen: [],
    set: { path: "Finance", locked: false, duty: "", "owners/alice": true, edits: "chosen", "editors/carol": true },
  }], { after: a1.act });
  const carolAttest = makeAct(carol, 1, "carol", "access.attest-push", [{
    in: pushAttestations.id,
    id: "attest:valid",
    made: true,
    seen: [],
    set: {
      base: "parent-commit-1",
      files: [{ path: "Finance/Budget.md", before: "blob-before", after: "blob-after" }],
    },
  }]);

  const [aliceName, aliceText] = await makeSealedFile(alice, [a1, a2]);
  const [carolName, carolText] = await makeSealedFile(carol, [carolAttest]);
  const logs = new Map([[aliceName, aliceText], [carolName, carolText]]);

  const fakeContext = {
    workspace: { kind: "team", name: "Team" },
    me: "alice",
    device: alice.device,
    role: () => "member",
    now: () => Date.parse("2026-06-01T00:00:00Z"),
    all: () => [],
    work: { breathe: async () => {}, run: async () => {} },
  } as unknown as Context;

  let isProven = true;
  const fakeHere = {
    enforced: () => true,
    isProven: () => isProven,
    maintains: (person: string) => person === "alice",
    maintained: (stamp: { by?: { person: string; agent?: unknown } }) => !!stamp.by && !stamp.by.agent && stamp.by.person === "alice",
    maintainersList: () => ["alice"],
    nameOf: (person: string) => ({ zh: person, en: person }),
    sets: () => ({ yes: false, code: "owner-only", ask: ["alice"], from: "Finance", says: { zh: "", en: "" } }),
    scope: () => "shared",
    identity: () => ({
      vouches(key: string, device: string, person: string) {
        const entry = vouched.get(key);
        return !!entry && entry.device === device && entry.person === person;
      },
      author: () => null,
    }),
  } as unknown as Places;

  const inspector = createIncomingInspector(fakeContext, fakeHere);
  const signal = new AbortController().signal;

  const makeMoving = (overrides: Partial<NonNullable<Moving["incoming"]>>): Moving => ({
    path: "Finance/Budget.md",
    gone: false,
    ignored: false,
    tracked: true,
    incoming: {
      commit: "commit-2",
      parent: "parent-commit-1",
      at: Date.parse("2000-01-01T00:00:00Z"),
      logTree: "tree-1",
      commitBefore: "blob-before",
      commitAfter: "blob-after",
      sshAuthor: null,
      readLogs: async () => ({ files: logs, isWhole: true }),
      ...overrides,
    },
  });

  isProven = false;
  assert.deepEqual(await inspector.receive([makeMoving({})], signal), { against: [], pending: ["Finance/Budget.md"], unread: [] });
  assert.equal(inspector.mayResume(), false);
  isProven = true;
  assert.deepEqual([inspector.mayResume(), inspector.mayResume()], [true, false]);

  assert.deepEqual(await inspector.receive([makeMoving({})], signal), { against: [], pending: [], unread: [] });

  const { against: wrongBase } = await inspector.receive([makeMoving({ parent: "different-parent" })], signal);
  assert.equal(wrongBase.length, 1);
  assert.equal(wrongBase[0]!.author, null);

  const { against: wrongBlob } = await inspector.receive([makeMoving({ commitAfter: "tampered-blob" })], signal);
  assert.equal(wrongBlob.length, 1);
  assert.equal(wrongBlob[0]!.author, null);

  const { against: sshAllowed } = await inspector.receive([makeMoving({ parent: "other-parent", sshAuthor: "carol" })], signal);
  assert.equal(sshAllowed.length, 0);

  const { against: sshDeniedBackdated } = await inspector.receive([makeMoving({
    parent: "other-parent",
    at: Date.parse("1999-01-01T00:00:00Z"),
    sshAuthor: "bob",
  })], signal);
  assert.equal(sshDeniedBackdated.length, 1);
  assert.equal(sshDeniedBackdated[0]!.author, "bob");

  const partial = { logTree: "tree-partial", readLogs: async () => ({ files: logs, isWhole: false }) };
  assert.deepEqual(await inspector.receive([makeMoving(partial)], signal), { against: [], pending: [], unread: ["Finance/Budget.md"] });
  const forbidden = await inspector.receive([makeMoving({ ...partial, commitAfter: "other-blob" })], signal);
  assert.deepEqual([forbidden.against.map(({ path }) => path), forbidden.unread], [["Finance/Budget.md"], []]);
  const source: Moving = { ...makeMoving({}), path: "Open/Draft.md", gone: true, incoming: null };
  const target: Moving = { ...makeMoving({}), path: "Open/Plan.md", created: true, from: source.path };
  assert.deepEqual((await inspector.receive([source, target], signal)).unread, [source.path, target.path]);
  assert.deepEqual((await inspector.receive([target], signal)).unread, []);
});

test("without proof whether a maintainer wrote it, a switch counts only where it turns the rules on", {
  tags: ["access.enforce"],
}, async () => {
  const alice = await makeDevice("dev-alice", "alicewriter0004");
  const vouched = new Map([[alice.key, { device: alice.device, person: "alice" }]]);
  const turn = (seq: number, on: boolean) => makeAct(alice, seq, "alice", "settings.update", [{
    in: settings.id, id: "access", ...(seq === 1 ? { made: true as const, seen: [] } : { seen: [alice.writer + ".1"] }), set: { ["values/" + enforceRules.id]: on },
  }], seq === 1 ? {} : { after: alice.writer + ".1" as Act["act"] });
  const onOnly = new Map([await makeSealedFile(alice, [turn(1, true)])]);
  const onThenOff = new Map([await makeSealedFile(alice, [turn(1, true), turn(2, false)])]);
  const enforced = async (maintained: boolean | null, logs: ReadonlyMap<string, string>) =>
    (await replayCommitLogs(logs, { ...makeEnv(vouched, new Set()), maintained: () => maintained })).enforced;
  assert.deepEqual(await Promise.all([true, null, false].map(maintained => enforced(maintained, onOnly))), [true, true, false]);
  assert.deepEqual(await Promise.all([true, null, false].map(maintained => enforced(maintained, onThenOff))), [false, true, false]);
});

test("without proof whether a maintainer wrote it, a rule of a place closes what it closes and opens nothing", {
  tags: ["access.enforce"],
}, async () => {
  const alice = await makeDevice("dev-alice", "alicewriter0005");
  const vouched = new Map([[alice.key, { device: alice.device, person: "alice" }]]);
  const first = makeAct(alice, 1, "alice", "access.update", [
    { in: settings.id, id: "access", made: true, seen: [], set: { ["values/" + enforceRules.id]: true } },
    { in: places.id, id: "place:locked", made: true, seen: [], set: { path: "Locked", locked: true, duty: "", edits: null } },
    { in: places.id, id: "place:finance", made: true, seen: [], set: { path: "Finance", locked: false, duty: "", edits: "owners", "owners/alice": true } },
    { in: places.id, id: "place:open", made: true, seen: [], set: { path: "Open", locked: false, duty: "", edits: null } },
  ]);
  const second = makeAct(alice, 2, "alice", "access.update", [
    { in: places.id, id: "place:locked", seen: [first.act], set: { locked: false } },
    { in: places.id, id: "place:open", seen: [first.act], set: { agents: "may", edits: "owners" } },
  ], { after: first.act });
  const logs = new Map([await makeSealedFile(alice, [first, second])]);
  const { judge } = await replayCommitLogs(logs, { ...makeEnv(vouched, new Set()), maintained: () => null });
  const may = (path: string) => judge.may({ does: "edit", path }, { person: "bob", solo: false, maintains: false }).yes;
  assert.deepEqual(["Locked/A.md", "Finance/A.md", "Open/A.md", "Other/A.md"].map(may), [false, false, false, true]);
});

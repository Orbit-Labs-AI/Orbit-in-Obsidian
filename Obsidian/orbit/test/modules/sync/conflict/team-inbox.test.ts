import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { protectPlace } from "../../../../src/contracts/access.ts";
import { conflictFiles, listConflicts, type ConflictFiles, type JoinConflicts } from "../../../../src/contracts/conflict.ts";
import { privateFolder } from "../../../../src/contracts/guard.ts";
import { listWaiting } from "../../../../src/contracts/inbox.ts";
import { files as vaultFiles, offer, Orbit, updateSettings, type FileInfo, type Files } from "../../../../src/kernel/index.ts";
import { modules } from "../../../../src/modules/index.ts";
import { openGit } from "../../../../src/platform/desktop/git/index.ts";
import { versions } from "../../../../src/platform/desktop/git-carrier/joins.ts";
import { Disk, hash, random, Time } from "../../../kernel/store/disk.ts";
import { shared } from "../../../platform/desktop/git-carrier/two.ts";

const encode = (s: string) => new TextEncoder().encode(s);

test("a team Git conflict detected by one colleague appears in the other author's Inbox", {
  tags: ["sync.conflict-todo", "sync.conflict-card"],
}, async (t: TestContext) => {
  const s = await shared(t, { "Note.md": "base\n" });
  const [aliceGit, bobGit] = await Promise.all([s.add("Alice"), s.add("Bob")]);
  await Promise.all([aliceGit.now(), bobGit.now()]);
  await aliceGit.write("Note.md", "alice line\n");
  await aliceGit.now();
  const baseBlob = await bobGit.git("rev-parse", "HEAD:Note.md");
  await bobGit.git("fetch", "origin", "main");
  const peerBlob = await bobGit.git("rev-parse", "FETCH_HEAD:Note.md");
  const repo = await openGit(bobGit.root, t.signal);
  t.after(() => repo.dispose());
  const div = await versions(repo, "Note.md", encode("bob line\n"), baseBlob, peerBlob, t.signal);
  assert.ok(div);

  const selected = modules.filter(({ of }) => ["document", "sync", "access", "guard", "docmodel", "inbox"].includes(of.id));
  const sharedDisk = new Disk();
  let bobJoin: JoinConflicts | undefined;
  const makeConflictFiles = (capture: boolean): ConflictFiles => ({
    connect(j) { if (capture) bobJoin = j; return () => {}; },
    async local() { return []; },
    async inspect() { return { bytes: null, sum: null, by: { person: null, device: null, at: null } }; },
    async preserve() { assert.fail("unexpected preserve"); },
    async replace() { return true; },
  });
  const noteText = "bob line\n";
  const noteInfo: FileInfo = { path: "Note.md", bytes: noteText.length, changed: 1, folder: false };
  const fakeFiles: Files = {
    all: () => [noteInfo],
    get: p => p === "Note.md" ? noteInfo : undefined,
    read: async p => { if (p !== "Note.md") throw new Error("ENOENT"); return noteText; },
    bytes: async p => { if (p !== "Note.md") throw new Error("ENOENT"); return encode(noteText); },
    write: async () => false,
    move: async () => false,
    trash: async () => {},
  };
  const openMember = async (person: string, seed: number, capture: boolean) => {
    const pick = random(seed);
    const orbit = await Orbit.open({
      disk: sharedDisk,
      local: new Disk(),
      clock: new Time(),
      privacy: { tell() {} },
      hash: async data => hash(data),
      random: length => Array.from({ length }, () => pick(36).toString(36)).join(""),
    }, selected, {
      person,
      workspace: { kind: "team", name: "Team" },
      environment: { device: "computer", role: "maintainer" },
      services: [
        offer(vaultFiles, { for: () => fakeFiles }),
        offer(conflictFiles, makeConflictFiles(capture)),
      ],
    });
    t.after(() => orbit.close());
    await orbit.caughtUp();
    await orbit.part("document").start();
    await orbit.part("sync").start();
    await orbit.part("inbox").start();
    return orbit;
  };
  const [bobOrbit, aliceOrbit] = await Promise.all([openMember("bob", 101, true), openMember("alice", 202, false)]);
  await bobOrbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } });
  await bobOrbit.store.log.settle();
  await aliceOrbit.store.look();
  assert.ok(bobJoin, "sync module must provide join callback to conflictFiles.connect");

  const landed = await bobJoin([div], t.signal);
  assert.ok(landed[0] && "records" in landed[0] && landed[0].records.length === 1);
  await bobOrbit.store.log.settle();
  await aliceOrbit.store.look();

  const aliceList = (await aliceOrbit.me.call(listConflicts, {})).out;
  assert.equal(aliceList.entries.length, 1);
  const aliceInbox = (await aliceOrbit.me.call(listWaiting, {})).out;
  assert.equal(aliceInbox.entries.length, 1, "Alice's Inbox must include the team Git conflict recorded by Bob");
  assert.equal(aliceInbox.entries[0]!.item, aliceList.entries[0]!.conflict);
  assert.equal((await bobOrbit.me.call(listWaiting, {})).out.entries.length, 1);
  await aliceOrbit.me.call(protectPlace, { path: "Note.md", locked: true }, { press: aliceOrbit.press() });
  assert.equal((await aliceOrbit.me.call(listWaiting, {})).out.entries.length, 0, "a locked note does not ask a non-editor to decide");
  assert.equal((await aliceOrbit.me.call(listConflicts, {})).out.entries.length, 1, "locking the note does not resolve its conflict");
});

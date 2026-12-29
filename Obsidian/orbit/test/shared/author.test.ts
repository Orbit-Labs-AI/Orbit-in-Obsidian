import assert from "node:assert/strict";
import { test } from "node:test";
import type { Byline } from "../../src/contracts/identity.ts";
import {
  authorLabel,
  authorOf,
  isOpaqueId,
  nameAuthor,
  sameAuthor,
  samePerson,
  writtenAt,
  type AuthorIdentity,
} from "../../src/shared/author.ts";

test("person, helper and recorded model travel together without repeating the owner or naming colleagues in solo", { tags: ["agent.notification-attribution", "agent.activity-credit"] }, () => {
  const owner = { me: "kai", nameOf: (id: string) => id === "lin" ? "Lin" : "Kai", workspace: "team" as const };
  assert.deepEqual(authorLabel(nameAuthor({ person: "lin" }, owner)), ["Lin", "Lin"]);
  const by = { person: "lin", agent: "alphaino", model: "sonnet" };
  const named = nameAuthor(by, owner);
  assert.deepEqual(authorLabel(named), ["Lin的 AlphainO · sonnet", "Lin’s AlphainO · sonnet"]);
  assert.deepEqual(authorLabel({ ...named, name: ["Lin 的助手", "Lin's helper"] }), ["Lin 的助手 · sonnet", "Lin's helper · sonnet"]);
  assert.deepEqual(authorLabel(nameAuthor({ ...by, person: "kai" }, { ...owner, workspace: "solo" })), ["AlphainO · sonnet", "AlphainO · sonnet"]);
});

const HEX_A = "007b8bd58364f8eb83035483f531845f";
const HEX_B = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
const ED25519_KEY = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijk012345";
const UUID = "550e8400-e29b-41d4-a716-446655440000";

const stubIdentity = (
  bylineImpl: AuthorIdentity["byline"],
  extras: Partial<Omit<AuthorIdentity, "byline">> = {},
): AuthorIdentity => ({
  byline: bylineImpl,
  ...extras,
});

const openByline = (overrides: Partial<Byline> = {}): Byline => ({
  you: false,
  name: "",
  person: null,
  agent: null,
  sure: "open",
  ...overrides,
});

test("authorOf returns the known author and never credits an importer in old or blank identities", () => {
  assert.deepEqual(authorOf({ by: { person: "gh-alice" }, device: "d1" }), { person: "gh-alice" });
  assert.deepEqual(authorOf({ by: { person: "gh-alice", agent: { id: "alphaino" } }, device: "d1" }), { person: "gh-alice", agent: { id: "alphaino" } });
  assert.equal(authorOf(null), null);
  assert.equal(authorOf(undefined), null);
  assert.equal(authorOf({ device: null, old: { from: "dev23", place: "t.md", broughtBy: { person: "gh-bob" } } }), null);
  assert.equal(authorOf({ by: { person: "   " }, device: "d1" }), null);
  assert.equal(authorOf({ by: { person: "gh-alice", agent: { id: "  " } }, device: "d1" }), null);
});

test("unknown authors never match any person or another unknown, and writtenAt preserves missing times as null", () => {
  const unknown = { device: null, old: { from: "dev23", place: "t.md", broughtBy: { person: "gh-bob" } } };
  assert.equal(samePerson(unknown, "gh-bob"), false);
  assert.equal(samePerson(unknown, ""), false);
  assert.equal(sameAuthor(unknown, { person: "gh-bob" }), false);
  assert.equal(samePerson({ by: { person: "gh-alice" } }, "gh-alice"), true);
  assert.equal(samePerson({ by: { person: "gh-alice" } }, "gh-bob"), false);
  assert.equal(sameAuthor({ by: { person: "gh-alice", agent: { id: "a1" } } }, { person: "gh-alice", agent: { id: "a1" } }), true);
  assert.equal(sameAuthor({ by: { person: "gh-alice", agent: { id: "a1" } } }, { person: "gh-alice", agent: { id: "a2" } }), false);
  assert.equal(writtenAt(unknown), null);
  assert.equal(writtenAt({ at: "2026-01-01T00:00:00Z" }), "2026-01-01T00:00:00Z");
});

test("isOpaqueId rejects empty, unknown, raw IDs, hex hashes, UUIDs, Ed25519 keys, and internal prefixes while allowing real names", () => {
  for (const bad of ["", "   ", "unknown", "UNKNOWN", HEX_A, HEX_B, UUID, ED25519_KEY, "unsigned:abc", "device:123", "person:123", "agent:xyz", "old:dev23:x", "task:abc", "file:def"]) {
    assert.equal(isOpaqueId(bad), true, bad);
  }
  assert.equal(isOpaqueId("ada", ["ada"]), true);
  assert.equal(isOpaqueId("Ada", ["ada"]), false);
  for (const good of ["Ada", "林", "iPad", "MacBook Pro", "AlphainO", "Me"]) {
    assert.equal(isOpaqueId(good), false, good);
  }
});

test("nameAuthor in solo mode names this device as Me, other devices with or without device name, and never leaks 32-char IDs", () => {
  const self = nameAuthor({ by: { person: HEX_A }, device: "dev-a" }, { me: HEX_A, workspace: "solo", device: "dev-a" });
  assert.deepEqual(self, { kind: "me", name: ["我", "Me"], you: true, otherDevice: false });

  const unsignedOther = nameAuthor(
    { by: { person: HEX_B }, device: "unsigned:dev-b" },
    {
      me: HEX_A,
      workspace: "solo",
      device: "unsigned:dev-a",
      identity: stubIdentity(() => openByline()),
    },
  );
  assert.deepEqual(unsignedOther, { kind: "me", name: ["我（另一台设备）", "Me, on another device"], you: false, otherDevice: true });

  const namedOther = nameAuthor(
    { by: { person: HEX_B }, device: ED25519_KEY },
    {
      me: HEX_A,
      workspace: "solo",
      device: "dev-a",
      identity: stubIdentity(() => openByline({ name: "iPad" })),
    },
  );
  assert.deepEqual(namedOther, { kind: "me", name: ["我（iPad）", "Me, on iPad"], you: false, otherDevice: true });

  const opaqueDeviceName = nameAuthor(
    { by: { person: HEX_B }, device: ED25519_KEY },
    {
      me: HEX_A,
      workspace: "solo",
      device: "dev-a",
      identity: stubIdentity(() => openByline({ name: ED25519_KEY })),
    },
  );
  assert.deepEqual(opaqueDeviceName, { kind: "me", name: ["我（另一台设备）", "Me, on another device"], you: false, otherDevice: true });

  const sameDeviceMismatch = nameAuthor(
    { by: { person: HEX_B }, device: "dev-a" },
    {
      me: HEX_A,
      workspace: "solo",
      device: "dev-a",
      identity: stubIdentity(() => openByline()),
    },
  );
  assert.deepEqual(sameDeviceMismatch, { kind: "person", name: ["作者未知", "Author unknown"], you: false, otherDevice: false });

  const missing = nameAuthor(null, { me: HEX_A, workspace: "solo" });
  assert.deepEqual(missing, { kind: "person", name: ["作者未知", "Author unknown"], you: false, otherDevice: false });
});

test("nameAuthor in team mode keeps unconfirmed writers as Somebody not known yet and reveals confirmed colleagues", () => {
  const unconfirmed = nameAuthor(
    { by: { person: HEX_B }, device: ED25519_KEY },
    {
      me: HEX_A,
      workspace: "team",
      device: "dev-a",
      identity: stubIdentity(() => openByline({ name: "iPad" })),
      nameOf: id => id,
    },
  );
  assert.deepEqual(unconfirmed, { kind: "person", name: ["尚未识别的人", "Somebody not known yet"], you: false, otherDevice: false });

  const confirmed = nameAuthor(
    { by: { person: HEX_B }, device: ED25519_KEY },
    {
      me: HEX_A,
      workspace: "team",
      device: "dev-a",
      identity: stubIdentity(() => ({ you: false, name: "Lin", person: HEX_B, agent: null, sure: "known" })),
    },
  );
  assert.deepEqual(confirmed, { kind: "person", name: ["Lin", "Lin"], you: false, otherDevice: false });

  const pairedSelf = nameAuthor(
    { person: HEX_B },
    {
      me: HEX_A,
      workspace: "team",
      device: "dev-a",
      identity: stubIdentity(() => openByline(), { mine: () => [HEX_A, HEX_B] }),
    },
  );
  assert.deepEqual(pairedSelf, { kind: "me", name: ["我", "Me"], you: true, otherDevice: false });

  const missing = nameAuthor(null, { me: HEX_A, workspace: "team" });
  assert.deepEqual(missing, { kind: "person", name: ["尚未识别的人", "Somebody not known yet"], you: false, otherDevice: false });
});

test("nameAuthor handles old Personal and Team records without leaking opaque IDs", () => {
  const personal = nameAuthor(
    { by: { person: "me" }, device: null, old: { from: "personal/0.0.12", place: "note.md" } },
    { me: HEX_A, workspace: "solo" },
  );
  assert.deepEqual(personal, { kind: "person", name: ["我", "Me"], you: false, otherDevice: false });
  const fromPersonal = { from: "personal/comments", place: "note.md" };
  const agent = nameAuthor({ by: { person: "me", agent: { id: "pi", model: "claude-opus" } }, device: null, old: fromPersonal }, { me: HEX_A, workspace: "solo" });
  assert.deepEqual(agent, { kind: "agent", name: ["pi", "pi"], model: "claude-opus", you: false, otherDevice: false });
  const inTeam = nameAuthor({ by: { person: "me" }, device: null, old: fromPersonal }, { me: HEX_A, workspace: "team" });
  assert.deepEqual(inTeam.name, ["早先的个人版", "Earlier Personal version"]);

  const oldTeamNamed = nameAuthor(
    { by: { person: "gh-alice" }, device: null, old: { from: "dev23", place: "note.md" } },
    { me: HEX_A, workspace: "team" },
  );
  assert.deepEqual(oldTeamNamed, { kind: "person", name: ["alice", "alice"], you: false, otherDevice: false });

  const oldTeamOpaque = nameAuthor(
    { by: { person: "old:" + HEX_B }, device: null, old: { from: "dev23", place: "note.md" } },
    { me: HEX_A, workspace: "team" },
  );
  assert.deepEqual(oldTeamOpaque, { kind: "person", name: ["尚未识别的人", "Somebody not known yet"], you: false, otherDevice: false });

  const claimedOld = nameAuthor(
    { by: { person: "gh-ada" }, device: null, old: { from: "dev23", place: "note.md" } },
    {
      me: HEX_A,
      workspace: "team",
      identity: stubIdentity(() => ({ you: true, name: "", person: HEX_A, agent: null, sure: "named" })),
    },
  );
  assert.deepEqual(claimedOld, { kind: "me", name: ["我", "Me"], you: true, otherDevice: false });
});

test("nameAuthor and authorLabel name agents safely, forbid raw IDs and 智能体, and attach behalf only for colleagues in teams", () => {
  const ownAlphaino = nameAuthor(
    { by: { person: HEX_A, agent: { id: "alphaino", model: "claude" } }, device: "dev-a" },
    { me: HEX_A, workspace: "team", device: "dev-a" },
  );
  assert.deepEqual(ownAlphaino, { kind: "agent", name: ["AlphainO", "AlphainO"], model: "claude", you: false, otherDevice: false });
  assert.deepEqual(authorLabel(ownAlphaino), ["AlphainO · claude", "AlphainO · claude"]);

  const localNamed = nameAuthor(
    { person: HEX_A, agent: "custom-01" },
    {
      me: HEX_A,
      workspace: "solo",
      identity: stubIdentity(
        () => ({ you: false, name: "", person: HEX_A, agent: { name: "", model: null, mine: true }, sure: "known" }),
        { localAgents: () => [{ id: "custom-01", name: "Scout", answers: true }] },
      ),
    },
  );
  assert.deepEqual(localNamed, { kind: "agent", name: ["Scout", "Scout"], you: false, otherDevice: false });

  const unknownAgentSolo = nameAuthor(
    { by: { person: HEX_B, agent: { id: "agent:" + HEX_B } }, device: "dev-b" },
    { me: HEX_A, workspace: "solo", device: "dev-a", identity: stubIdentity(() => openByline()) },
  );
  assert.deepEqual(unknownAgentSolo, { kind: "agent", name: ["Agent", "Agent"], you: false, otherDevice: true });
  assert.equal(unknownAgentSolo.behalf, undefined);

  const colleagueAgent = nameAuthor(
    { by: { person: HEX_B, agent: { id: "alphaino" } }, device: ED25519_KEY },
    {
      me: HEX_A,
      workspace: "team",
      device: "dev-a",
      identity: stubIdentity(() => ({
        you: false,
        name: "Lin",
        person: HEX_B,
        agent: { name: "AlphainO", model: null, mine: false },
        sure: "known",
      })),
    },
  );
  assert.deepEqual(colleagueAgent, {
    kind: "agent",
    name: ["AlphainO", "AlphainO"],
    behalf: ["Lin", "Lin"],
    you: false,
    otherDevice: false,
  });
  assert.deepEqual(authorLabel(colleagueAgent), ["Lin的 AlphainO", "Lin’s AlphainO"]);

  const unknownColleagueAgent = nameAuthor(
    { by: { person: HEX_B, agent: { id: HEX_A } }, device: ED25519_KEY },
    { me: HEX_A, workspace: "team", device: "dev-a", identity: stubIdentity(() => openByline()) },
  );
  assert.deepEqual(authorLabel(unknownColleagueAgent), ["尚未识别的人的 Agent", "Somebody not known yet’s Agent"]);

  const humanIdMatchesCalled = nameAuthor(
    { by: { person: "Alice", agent: { id: "alphaino" } }, device: ED25519_KEY },
    {
      me: "Bob",
      workspace: "team",
      device: "dev-a",
      identity: stubIdentity(() => ({
        you: false,
        name: "Alice",
        person: "Alice",
        agent: { name: "Alice’s helper", model: null, mine: false },
        sure: "known",
      })),
    },
  );
  assert.deepEqual(authorLabel(humanIdMatchesCalled), ["Alice’s helper", "Alice’s helper"]);
  for (const text of ["Alice's helper", "ALICE’S helper", "Alice的助手", "Alice 的 助手"]) {
    assert.deepEqual(authorLabel({ ...humanIdMatchesCalled, name: [text, text] }), [text, text]);
  }
  assert.deepEqual(authorLabel({ ...humanIdMatchesCalled, name: ["Alicea", "Alicea"] }), ["Alice的 Alicea", "Alice’s Alicea"]);

  const soloProgram = nameAuthor(
    { by: { person: HEX_A, agent: { id: "alphaino", program: "Claude Code", model: "Opus" } }, device: "dev-a" },
    { me: HEX_A, workspace: "solo", device: "dev-a" },
  );
  assert.deepEqual(soloProgram, { kind: "agent", name: ["AlphainO", "AlphainO"], program: "Claude Code", model: "Opus", you: false, otherDevice: false });

  const badProgram = nameAuthor(
    { person: HEX_A, agent: "alphaino", program: "bad@name", model: "ok\u0007bad" },
    { me: HEX_A, workspace: "solo", device: "dev-a" },
  );
  assert.deepEqual(badProgram, { kind: "agent", name: ["AlphainO", "AlphainO"], you: false, otherDevice: false });
});

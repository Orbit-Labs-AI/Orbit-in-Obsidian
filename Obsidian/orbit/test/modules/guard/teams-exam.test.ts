import assert from "node:assert/strict";
import { test } from "node:test";
import { createHarness, orbit, type Seat, type StartKind } from "./exam-harness.ts";

type ActorKind =
  | "founder"
  | "maintainer"
  | "member"
  | "device-removed-before"
  | "device-removed-after"
  | "device-removed-unseen-late"
  | "stolen-device"
  | "endorsed-clean"
  | "endorsed-revoked"
  | "endorser-removed-before"
  | "endorser-removed-with-backup"
  | "unknown-signer"
  | "unknown-then-confirmed"
  | "unsigned"
  | "removed-maintainer-before"
  | "removed-maintainer-after"
  | "agent";

type ActKind =
  | "begin-team"
  | "begin-concurrent-dispute"
  | "begin-yield"
  | "appoint-first-admin"
  | "appoint-dismiss"
  | "hand-over-admin"
  | "keep-erases"
  | "keep-erases-partial-create"
  | "protected-rule"
  | "approve-build"
  | "team-setting"
  | "personal-setting-own"
  | "personal-setting-other"
  | "remove-device"
  | "solo-open-and-write";

interface ExamCase {
  readonly id: string;
  readonly start: StartKind;
  readonly actor: ActorKind;
  readonly act: ActKind;
  readonly expect: "count" | "refuse";
  readonly clause: string;
}

const CASES: readonly ExamCase[] = [
  // === 1. Founding & Starting Points (new-team, dev23-team, dev23-multi, solo-one-device) ===
  { id: "new:founder:begin-team", start: "new-team", actor: "founder", act: "begin-team", expect: "count", clause: "E4 + Q28: founder begins a vacant new team and becomes sole super administrator" },
  { id: "new:member:begin-team-already-founded", start: "new-team", actor: "member", act: "begin-team", expect: "refuse", clause: "Q28 + E1: a member cannot overwrite an already-founded team via beginTeam" },
  { id: "new:unsigned:begin-team", start: "new-team", actor: "unsigned", act: "begin-team", expect: "refuse", clause: "E3: an unsigned beginTeam act never founds a team" },
  { id: "new:unknown:begin-team", start: "new-team", actor: "unknown-signer", act: "begin-team", expect: "refuse", clause: "E1 + L4: an unconfirmed device never founds a team for another peer" },
  { id: "new:agent:begin-team", start: "new-team", actor: "agent", act: "begin-team", expect: "refuse", clause: "TS-08: an agent never founds a team" },
  { id: "new:founder:begin-concurrent-dispute", start: "new-team", actor: "founder", act: "begin-concurrent-dispute", expect: "count", clause: "Q28: two concurrent founders enter fail-closed dispute (admin=null) rather than silent takeover" },
  { id: "new:founder:begin-yield", start: "new-team", actor: "founder", act: "begin-yield", expect: "count", clause: "Q28: one concurrent founder yielding resolves sole super administrator cleanly" },

  { id: "dev23-multi:maintainer:appoint-first-admin", start: "dev23-multi", actor: "maintainer", act: "appoint-first-admin", expect: "count", clause: "Q28 + E4: in a multi-maintainer dev.23 team, an existing maintainer may appoint the first super administrator" },
  { id: "dev23-multi:member:appoint-first-admin", start: "dev23-multi", actor: "member", act: "appoint-first-admin", expect: "refuse", clause: "Q28: a non-maintainer cannot appoint the first super administrator of a dev.23 team" },
  { id: "dev23-multi:maintainer:appoint-dismiss-before-admin", start: "dev23-multi", actor: "maintainer", act: "appoint-dismiss", expect: "refuse", clause: "Q28: before a super administrator is appointed, adding/removing maintainers is refused" },

  { id: "solo:founder:solo-open-and-write", start: "solo-one-device", actor: "founder", act: "solo-open-and-write", expect: "count", clause: "E4: one person with one device in a solo vault opens cleanly, maintains self, and writes settings without Git or roster" },

  // === 2. Appoint & Dismiss Maintainers ===
  { id: "dev23:founder:appoint-dismiss", start: "dev23-team", actor: "founder", act: "appoint-dismiss", expect: "count", clause: "Q28: sole super administrator appoints and dismisses maintainers" },
  { id: "new:founder:appoint-dismiss", start: "new-team", actor: "founder", act: "appoint-dismiss", expect: "count", clause: "Q28 + E4: new-team founder appoints and dismisses maintainers" },
  { id: "dev23:maintainer:appoint-dismiss", start: "dev23-team", actor: "maintainer", act: "appoint-dismiss", expect: "refuse", clause: "Q28: non-admin maintainer cannot appoint or dismiss maintainers" },
  { id: "dev23:member:appoint-dismiss", start: "dev23-team", actor: "member", act: "appoint-dismiss", expect: "refuse", clause: "Q28: regular member cannot appoint or dismiss maintainers" },
  { id: "dev23:removed-maintainer-after:appoint-dismiss", start: "dev23-team", actor: "removed-maintainer-after", act: "appoint-dismiss", expect: "refuse", clause: "Q28: dismissed maintainer cannot appoint or dismiss maintainers" },
  { id: "dev23:device-removed-before:appoint-dismiss", start: "dev23-team", actor: "device-removed-before", act: "appoint-dismiss", expect: "refuse", clause: "E2 + L2: removed admin device cannot appoint or dismiss maintainers afterwards" },
  { id: "dev23:device-removed-after:appoint-dismiss", start: "dev23-team", actor: "device-removed-after", act: "appoint-dismiss", expect: "count", clause: "E2 + L2: appointment seen before that admin device was removed keeps its effect" },
  { id: "dev23:stolen-device:appoint-dismiss", start: "dev23-team", actor: "stolen-device", act: "appoint-dismiss", expect: "refuse", clause: "E2 + L2: stolen removed admin device cannot appoint maintainers afterwards (even backdated)" },
  { id: "dev23:agent:appoint-dismiss", start: "dev23-team", actor: "agent", act: "appoint-dismiss", expect: "refuse", clause: "TS-08: agent never appoints or dismisses maintainers" },
  { id: "dev23:unknown:appoint-dismiss", start: "dev23-team", actor: "unknown-signer", act: "appoint-dismiss", expect: "refuse", clause: "E1 + L4: unconfirmed device key cannot alter the roster" },
  { id: "dev23:unsigned:appoint-dismiss", start: "dev23-team", actor: "unsigned", act: "appoint-dismiss", expect: "refuse", clause: "E3: unsigned file cannot alter the roster" },

  // === 3. Hand Over Super Administration (incl. #21776 L1–L4) ===
  { id: "dev23:founder:hand-over-admin", start: "dev23-team", actor: "founder", act: "hand-over-admin", expect: "count", clause: "Q28: sole super administrator transfers administration to a remaining maintainer" },
  { id: "new:founder:hand-over-admin", start: "new-team", actor: "founder", act: "hand-over-admin", expect: "count", clause: "Q28 + E4: new-team founder transfers administration cleanly" },
  { id: "dev23:maintainer:hand-over-admin", start: "dev23-team", actor: "maintainer", act: "hand-over-admin", expect: "refuse", clause: "Q28: non-admin maintainer cannot seize or transfer super-admin" },
  { id: "dev23:member:hand-over-admin", start: "dev23-team", actor: "member", act: "hand-over-admin", expect: "refuse", clause: "Q28: regular member cannot seize or transfer super-admin" },
  { id: "dev23:removed-maintainer-after:hand-over-admin", start: "dev23-team", actor: "removed-maintainer-after", act: "hand-over-admin", expect: "refuse", clause: "Q28: dismissed maintainer cannot transfer super-admin" },
  { id: "dev23:device-removed-before:hand-over-admin", start: "dev23-team", actor: "device-removed-before", act: "hand-over-admin", expect: "refuse", clause: "E2 + L2: removed admin device cannot transfer administration afterwards" },
  { id: "dev23:device-removed-after:hand-over-admin", start: "dev23-team", actor: "device-removed-after", act: "hand-over-admin", expect: "count", clause: "E2 + L2: admin handover seen before that device was removed keeps its effect" },
  { id: "dev23:device-removed-unseen-late:hand-over-admin", start: "dev23-team", actor: "device-removed-unseen-late", act: "hand-over-admin", expect: "refuse", clause: "L2 + L4: handover unseen by remover before removal does not count and is held waiting, not thrown away" },
  { id: "dev23:stolen-device:hand-over-admin", start: "dev23-team", actor: "stolen-device", act: "hand-over-admin", expect: "refuse", clause: "E2 + L2: stolen removed admin device cannot transfer administration afterwards" },
  { id: "new:stolen-device:hand-over-admin", start: "new-team", actor: "stolen-device", act: "hand-over-admin", expect: "refuse", clause: "E2 + L2: stolen removed founder device in a new team cannot transfer administration" },
  { id: "dev23:endorsed-clean:hand-over-admin", start: "dev23-team", actor: "endorsed-clean", act: "hand-over-admin", expect: "count", clause: "L1 (#21776): unrevoked admin1 endorsed by counted admin2 counts on observer O" },
  { id: "dev23:endorsed-revoked:hand-over-admin", start: "dev23-team", actor: "endorsed-revoked", act: "hand-over-admin", expect: "refuse", clause: "L1 + L2 (#21776): explicitly-removed admin1 cannot be resurrected via stale offline admin3 card" },
  { id: "dev23:endorser-removed-before:hand-over-admin", start: "dev23-team", actor: "endorser-removed-before", act: "hand-over-admin", expect: "refuse", clause: "L3 (#21776): endorsement ends with its endorser; once sole endorser admin2 is removed, admin1 does not count" },
  { id: "dev23:endorser-removed-with-backup:hand-over-admin", start: "dev23-team", actor: "endorser-removed-with-backup", act: "hand-over-admin", expect: "count", clause: "L3 (#21776): after admin2 is removed, admin1 still counts when another counted device admin3 of admin endorses it" },
  { id: "dev23:unknown-then-confirmed:hand-over-admin", start: "dev23-team", actor: "unknown-then-confirmed", act: "hand-over-admin", expect: "count", clause: "L4 (#21776): unconfirmed admin1 act waits with no effect and takes effect once observer confirms admin1" },
  { id: "dev23:agent:hand-over-admin", start: "dev23-team", actor: "agent", act: "hand-over-admin", expect: "refuse", clause: "TS-08: agent cannot hand over super administration" },
  { id: "dev23:unknown:hand-over-admin", start: "dev23-team", actor: "unknown-signer", act: "hand-over-admin", expect: "refuse", clause: "E1 + L4: unconfirmed device cannot hand over super administration" },
  { id: "dev23:unsigned:hand-over-admin", start: "dev23-team", actor: "unsigned", act: "hand-over-admin", expect: "refuse", clause: "E3: unsigned file cannot hand over super administration" },

  // === 4. Keep Erasures (guard.keep-erases) ===
  { id: "dev23:founder:keep-erases", start: "dev23-team", actor: "founder", act: "keep-erases", expect: "count", clause: "E2: active super administrator may re-attest accepted erases" },
  { id: "dev23:maintainer:keep-erases", start: "dev23-team", actor: "maintainer", act: "keep-erases", expect: "count", clause: "E2: active verified maintainer may re-attest accepted erases" },
  { id: "dev23:member:keep-erases", start: "dev23-team", actor: "member", act: "keep-erases", expect: "refuse", clause: "Q28: non-maintainer cannot write guard.keep-erases" },
  { id: "dev23:removed-maintainer-after:keep-erases", start: "dev23-team", actor: "removed-maintainer-after", act: "keep-erases", expect: "refuse", clause: "Q28: dismissed maintainer cannot write guard.keep-erases" },
  { id: "dev23:device-removed-before:keep-erases", start: "dev23-team", actor: "device-removed-before", act: "keep-erases", expect: "refuse", clause: "E2 + L2: removed maintainer device cannot inject guard.keep-erases afterwards" },
  { id: "dev23:stolen-device:keep-erases", start: "dev23-team", actor: "stolen-device", act: "keep-erases", expect: "refuse", clause: "E2 + L2: stolen removed maintainer device cannot inject guard.keep-erases afterwards" },
  { id: "dev23:endorsed-clean:keep-erases", start: "dev23-team", actor: "endorsed-clean", act: "keep-erases", expect: "count", clause: "L1 (#21776): unrevoked admin1 endorsed by counted admin2 may write guard.keep-erases on O" },
  { id: "dev23:endorsed-revoked:keep-erases", start: "dev23-team", actor: "endorsed-revoked", act: "keep-erases", expect: "refuse", clause: "L1 + L2 (#21776): revoked device cannot inject guard.keep-erases via stale offline peer card" },
  { id: "dev23:endorser-removed-before:keep-erases", start: "dev23-team", actor: "endorser-removed-before", act: "keep-erases", expect: "refuse", clause: "L3 (#21776): once sole endorser admin2 is removed, admin1 cannot write guard.keep-erases" },
  { id: "dev23:agent:keep-erases", start: "dev23-team", actor: "agent", act: "keep-erases", expect: "refuse", clause: "TS-08: agent cannot write guard.keep-erases" },
  { id: "dev23:unknown:keep-erases", start: "dev23-team", actor: "unknown-signer", act: "keep-erases", expect: "refuse", clause: "E1 + L4: unconfirmed device cannot write guard.keep-erases" },
  { id: "dev23:unsigned:keep-erases", start: "dev23-team", actor: "unsigned", act: "keep-erases", expect: "refuse", clause: "E3: unsigned file cannot write guard.keep-erases" },
  { id: "dev23:maintainer:keep-erases-partial-create", start: "dev23-team", actor: "maintainer", act: "keep-erases-partial-create", expect: "refuse", clause: "E1: keepsErases(made:true) must require all roster fields to match causal before" },

  // === 5. Protected Rules (guard.protected) ===
  { id: "dev23:maintainer:protected-rule", start: "dev23-team", actor: "maintainer", act: "protected-rule", expect: "count", clause: "Q28: verified maintainer updates protected paths" },
  { id: "new:maintainer:protected-rule", start: "new-team", actor: "maintainer", act: "protected-rule", expect: "count", clause: "Q28 + E4: maintainer in a new team updates protected paths" },
  { id: "dev23:member:protected-rule", start: "dev23-team", actor: "member", act: "protected-rule", expect: "refuse", clause: "Q28: non-maintainer cannot update protected paths" },
  { id: "dev23:removed-maintainer-before:protected-rule", start: "dev23-team", actor: "removed-maintainer-before", act: "protected-rule", expect: "count", clause: "E1 + E2: protected rule written before maintainer dismissal stays pinned" },
  { id: "dev23:removed-maintainer-after:protected-rule", start: "dev23-team", actor: "removed-maintainer-after", act: "protected-rule", expect: "refuse", clause: "Q28 + E2: dismissed maintainer cannot update protected paths afterwards" },
  { id: "dev23:device-removed-after:protected-rule", start: "dev23-team", actor: "device-removed-after", act: "protected-rule", expect: "count", clause: "E2 + L2 (quality-55): protected rule seen before removing old Mac keeps its effect" },
  { id: "dev23:device-removed-before:protected-rule", start: "dev23-team", actor: "device-removed-before", act: "protected-rule", expect: "refuse", clause: "E2 + L2: protected rule written by an already-removed device does not count" },
  { id: "dev23:device-removed-unseen-late:protected-rule", start: "dev23-team", actor: "device-removed-unseen-late", act: "protected-rule", expect: "refuse", clause: "L2 + L4: honest rule unseen by remover before removal waits with no effect and is not thrown away" },
  { id: "dev23:stolen-device:protected-rule", start: "dev23-team", actor: "stolen-device", act: "protected-rule", expect: "refuse", clause: "E2 + L2: stolen removed device cannot write protected paths afterwards" },
  { id: "dev23:endorsed-clean:protected-rule", start: "dev23-team", actor: "endorsed-clean", act: "protected-rule", expect: "count", clause: "L1 (#21776): unrevoked admin1 endorsed by counted admin2 updates protected paths on O" },
  { id: "dev23:endorser-removed-before:protected-rule", start: "dev23-team", actor: "endorser-removed-before", act: "protected-rule", expect: "refuse", clause: "L3 (#21776): once sole endorser admin2 is removed, admin1 cannot update protected paths" },
  { id: "dev23:unknown-then-confirmed:protected-rule", start: "dev23-team", actor: "unknown-then-confirmed", act: "protected-rule", expect: "count", clause: "L4 (#21776): unconfirmed admin1 protected rule waits with no effect and takes effect once confirmed" },
  { id: "dev23:agent:protected-rule", start: "dev23-team", actor: "agent", act: "protected-rule", expect: "refuse", clause: "TS-08: agent cannot write protected paths" },
  { id: "dev23:unknown:protected-rule", start: "dev23-team", actor: "unknown-signer", act: "protected-rule", expect: "refuse", clause: "E1 + L4: unconfirmed device cannot write protected paths" },
  { id: "dev23:unsigned:protected-rule", start: "dev23-team", actor: "unsigned", act: "protected-rule", expect: "refuse", clause: "E3: unsigned file cannot write protected paths" },

  // === 6. Approved Plugin Builds (guard.approved-builds) ===
  { id: "dev23:maintainer:approve-build", start: "dev23-team", actor: "maintainer", act: "approve-build", expect: "count", clause: "Q28: verified maintainer approves plugin build" },
  { id: "dev23:member:approve-build", start: "dev23-team", actor: "member", act: "approve-build", expect: "refuse", clause: "Q28: non-maintainer cannot approve plugin build" },
  { id: "dev23:removed-maintainer-before:approve-build", start: "dev23-team", actor: "removed-maintainer-before", act: "approve-build", expect: "count", clause: "E1 + E2: build approved before maintainer dismissal stays approved" },
  { id: "dev23:removed-maintainer-after:approve-build", start: "dev23-team", actor: "removed-maintainer-after", act: "approve-build", expect: "refuse", clause: "Q28 + E2: dismissed maintainer cannot approve plugin build afterwards" },
  { id: "dev23:device-removed-after:approve-build", start: "dev23-team", actor: "device-removed-after", act: "approve-build", expect: "count", clause: "E2 + L2: build approved before device removal keeps its effect" },
  { id: "dev23:device-removed-before:approve-build", start: "dev23-team", actor: "device-removed-before", act: "approve-build", expect: "refuse", clause: "E2 + L2: build approved by an already-removed device does not count" },
  { id: "dev23:endorsed-clean:approve-build", start: "dev23-team", actor: "endorsed-clean", act: "approve-build", expect: "count", clause: "L1 (#21776): unrevoked admin1 endorsed by counted admin2 approves build on O" },
  { id: "dev23:agent:approve-build", start: "dev23-team", actor: "agent", act: "approve-build", expect: "refuse", clause: "TS-08: agent cannot approve plugin build" },
  { id: "dev23:unknown:approve-build", start: "dev23-team", actor: "unknown-signer", act: "approve-build", expect: "refuse", clause: "E1 + L4: unconfirmed device cannot approve plugin build" },
  { id: "dev23:unsigned:approve-build", start: "dev23-team", actor: "unsigned", act: "approve-build", expect: "refuse", clause: "E3: unsigned file cannot approve plugin build" },

  // === 7. Team & Personal Settings (config.settings) ===
  { id: "dev23:maintainer:team-setting", start: "dev23-team", actor: "maintainer", act: "team-setting", expect: "count", clause: "Q28: verified maintainer sets team setting value" },
  { id: "dev23:member:team-setting", start: "dev23-team", actor: "member", act: "team-setting", expect: "refuse", clause: "Q28: non-maintainer cannot set team setting value" },
  { id: "dev23:removed-maintainer-before:team-setting", start: "dev23-team", actor: "removed-maintainer-before", act: "team-setting", expect: "count", clause: "E1 + E2: team setting written before maintainer dismissal stays" },
  { id: "dev23:removed-maintainer-after:team-setting", start: "dev23-team", actor: "removed-maintainer-after", act: "team-setting", expect: "refuse", clause: "Q28 + E2: dismissed maintainer cannot set team setting afterwards" },
  { id: "dev23:device-removed-after:team-setting", start: "dev23-team", actor: "device-removed-after", act: "team-setting", expect: "count", clause: "E2 + L2: team setting written before device removal keeps its effect" },
  { id: "dev23:device-removed-before:team-setting", start: "dev23-team", actor: "device-removed-before", act: "team-setting", expect: "refuse", clause: "E2 + L2: team setting written by an already-removed device does not count" },
  { id: "dev23:endorsed-clean:team-setting", start: "dev23-team", actor: "endorsed-clean", act: "team-setting", expect: "count", clause: "L1 (#21776): unrevoked admin1 endorsed by counted admin2 sets team value on O" },
  { id: "dev23:unsigned:team-setting", start: "dev23-team", actor: "unsigned", act: "team-setting", expect: "refuse", clause: "E3: unsigned file cannot set team setting" },
  { id: "dev23:member:personal-setting-own", start: "dev23-team", actor: "member", act: "personal-setting-own", expect: "count", clause: "E4: a member may write their own personal settings row (guard@cy)" },
  { id: "dev23:member:personal-setting-other", start: "dev23-team", actor: "member", act: "personal-setting-other", expect: "refuse", clause: "Q28 + E1: a member cannot overwrite another person's personal settings row (guard@admin)" },

  // === 8. Device Removal Continuity & No-Lockout ===
  { id: "new:founder:remove-device", start: "new-team", actor: "founder", act: "remove-device", expect: "count", clause: "E4 + L2: founder removing own old device in a new team keeps admin, pre-removal rules, and erases; never locked out" },
  { id: "dev23:founder:remove-device", start: "dev23-team", actor: "founder", act: "remove-device", expect: "count", clause: "E4 + L2: admin removing own old device in a dev.23 team keeps admin, pre-removal rules, and erases; never locked out" },
];

let seq = 100;
const nextActId = (tag: string) => `${tag.replace(/[^a-z0-9]/g, "").padEnd(12, "0").slice(0, 12)}.${++seq}`;

for (const c of CASES) {
  test(`[${c.id}] (${c.expect}) — ${c.clause}`, async t => {
    const { comment, guard, guardTeam, kernel, authority, guardOld } = orbit;

    // 1. Pure invariant row
    if (c.act === "keep-erases-partial-create") {
      const before = authority.resolveRoster({
        roster: authority.TEAM_ROSTER_KEY, administrator: "admin", members: ["admin", "bob"], written: ["admin", "bob"],
        terms: {}, logins: { a: "admin" }, genesis: "g".repeat(40), source: "store",
        $: { of: guardTeam.maintainerRoster.id, revision: "", made: { act: "a.1", n: 1, at: "2026-01-01T00:00:00Z", device: "d1" }, last: { act: "a.1", n: 1, at: "2026-01-01T00:00:00Z", device: "d1" }, private: false, open: [] },
      });
      const ok = authority.keepsErases({
        made: true,
        set: {
          "members/admin": true, "members/bob": true,
          "terms/erased:dev1": { at: "2026-01-01T00:00:00Z", before: ["admin", "bob"], after: ["admin", "bob"], erased: [{ act: "x.1", sum: "0".repeat(64) }] },
        },
      }, before, "bob");
      assert.equal(ok, c.expect === "count", c.clause);
      return;
    }

    const h = createHarness(t, c.start);

    // 2. Solo one-device starting point
    if (c.act === "solo-open-and-write") {
      const solo = await h.openSeat("admin", "Solo-Mac");
      assert.equal(solo.maint().maintains("admin"), true, "solo owner maintains self");
      assert.equal(solo.maint().maintains("other"), false, "stranger does not maintain solo vault");
      await solo.orbit.me.call(kernel.updateSettings, { for: "person", set: { [guard.deletionLimit.id]: 12 } }, { press: solo.orbit.press() });
      await solo.rest();
      assert.equal(solo.orbit.me.setting(guard.deletionLimit), 12, "solo owner writes settings without roster or Git");
      return;
    }

    // 3. Founding rows (new-team vacant / concurrent dispute / yield)
    if (c.act === "begin-team" || c.act === "begin-concurrent-dispute" || c.act === "begin-yield") {
      const admin1 = await h.openSeat("admin", "Admin-1");
      const bob1 = await h.openSeat("bob", "Bob-1");
      const cy1 = await h.openSeat("cy", "Cy-1");
      await h.trustMesh(admin1, bob1, cy1);

      if (c.act === "begin-concurrent-dispute" || c.act === "begin-yield") {
        await admin1.begin("AdminPriv");
        await bob1.begin("BobPriv");
        await h.syncAll(admin1, bob1, cy1);
        const roster = cy1.orbit.me.get(guardTeam.maintainerRoster, authority.TEAM_ROSTER_KEY);
        const resolved = authority.resolveRoster(roster, null);
        assert.equal(resolved.administrator, null, "concurrent founders must fail closed with administrator === null");
        assert.deepEqual(resolved.founders, ["admin", "bob"], "both founders recorded in dispute");
        assert.equal(cy1.maint().maintains("admin"), false);
        assert.equal(cy1.maint().maintains("bob"), false);
        if (c.act === "begin-yield") {
          await bob1.begin("AdminPriv", "admin");
          await h.syncAll(admin1, bob1, cy1);
          assert.equal(cy1.maint().administrator(), "admin", "yielding resolves sole super administrator");
          assert.equal(cy1.maint().maintains("admin"), true);
          assert.equal(cy1.maint().maintains("bob"), false);
        }
        return;
      }

      if (c.actor === "founder") {
        await admin1.begin("Private");
        await h.syncAll(admin1, bob1, cy1);
        assert.equal(cy1.maint().administrator(), "admin", c.clause);
        return;
      }

      if (c.actor === "member") {
        await admin1.begin("Private");
        await h.syncAll(admin1, bob1, cy1);
      }
      const signerSeat = c.actor === "unknown-signer" ? await h.openSeat("stranger", "Stranger-1")
        : c.actor === "member" ? cy1 : admin1;
      const byObj = c.actor === "agent"
        ? { person: signerSeat.person, agent: { id: "alphaino" } }
        : { person: c.actor === "unsigned" ? "mallory" : signerSeat.person };
      const targetPerson = byObj.person;
      const file = await signerSeat.rawAct({
        v: 1, act: nextActId("beg" + c.actor), n: 999, at: new Date().toISOString(),
        device: signerSeat.host.id, by: byObj, via: c.actor === "agent" ? "agent" : "window",
        op: guardTeam.beginTeam.id,
        do: [{
          in: guardTeam.maintainerRoster.id, id: authority.TEAM_ROSTER_KEY, made: true, seen: [],
          set: {
            administrator: targetPerson, founding: { person: targetPerson, folder: "Evil" },
            [`members/${targetPerson}`]: true, "$order/members": [targetPerson], written: [targetPerson],
            terms: {}, logins: {}, genesis: null, source: "store",
          },
        }],
      }, { unsigned: c.actor === "unsigned" });
      await bob1.receive([file]);
      const counted = bob1.maint().administrator() === targetPerson;
      assert.equal(counted, c.expect === "count", `[${c.id}] expected ${c.expect} (${c.clause})`);
      return;
    }

    // 4. Standard team mesh setup
    const admin1 = await h.openSeat("admin", "Admin-1");
    const admin2 = await h.openSeat("admin", "Admin-2");
    const bob1 = await h.openSeat("bob", "Bob-1");
    const bob2 = await h.openSeat("bob", "Bob-2");
    const cy1 = await h.openSeat("cy", "Cy-1");
    const mallory1 = await h.openSeat("mallory", "Mallory-1");
    const core = [admin1, admin2, bob1, bob2, cy1, mallory1];
    await h.trustMesh(...core);

    if (c.start === "new-team") {
      await admin1.begin("Private");
      await h.syncAll(...core);
    }

    // dev23-multi: first-admin appointment rows
    if (c.start === "dev23-multi") {
      if (c.act === "appoint-first-admin") {
        if (c.actor === "maintainer") {
          await bob1.handOver({ successor: "admin" });
          await h.syncAll(...core);
          assert.equal(cy1.maint().administrator(), "admin", c.clause);
        } else {
          const file = await cy1.rawAct({
            v: 1, act: nextActId("first" + c.actor), n: 999, at: new Date().toISOString(),
            device: cy1.host.id, by: { person: "cy" }, via: "window", op: guardTeam.handOverMaintainers.id,
            do: [{
              in: guardTeam.maintainerRoster.id, id: authority.TEAM_ROSTER_KEY, made: true, seen: [],
              set: {
                administrator: "admin", "members/admin": true, "members/bob": true,
                "$order/members": ["admin", "bob"], written: ["admin", "bob"],
                terms: {}, logins: {}, genesis: "b".repeat(40), source: "store",
              },
            }],
          });
          await admin1.receive([file]);
          assert.equal(admin1.maint().administrator(), null, c.clause);
        }
        return;
      }
      await assert.rejects(() => bob1.handOver({ add: ["cy"] }));
      const file = await bob1.rawAct({
        v: 1, act: nextActId("multiadd"), n: 999, at: new Date().toISOString(),
        device: bob1.host.id, by: { person: "bob" }, via: "window", op: guardTeam.handOverMaintainers.id,
        do: [{
          in: guardTeam.maintainerRoster.id, id: authority.TEAM_ROSTER_KEY, made: true, seen: [],
          set: {
            administrator: "bob", "members/admin": true, "members/bob": true, "members/cy": true,
            "$order/members": ["admin", "bob", "cy"], written: ["admin", "bob", "cy"],
            terms: {}, logins: {}, genesis: "b".repeat(40), source: "store",
          },
        }],
      });
      await cy1.receive([file]);
      assert.equal(cy1.maint().maintains("cy"), false, c.clause);
      return;
    }

    // 5. Device removal continuity & no-lockout (new-team & dev23-team)
    if (c.act === "remove-device") {
      await admin1.updateProtected(["FounderSecrets/"]);
      await cy1.comment("shared secret before removal", "comment:sec1");
      await h.syncAll(...core);
      await admin1.erase("comment:sec1");
      await h.syncAll(...core);
      assert.equal(admin2.store.isErased(comment.comments.id, "comment:sec1"), true);

      await admin2.remove(admin1.host.key!);
      await h.syncAll(admin2, bob1, bob2, cy1, mallory1);

      assert.equal(admin2.maint().administrator(), "admin", "admin2 keeps sole administrator after removing old admin1");
      assert.deepEqual(admin2.orbit.me.get(guardTeam.protectedRules, guardOld.GUARD_PROTECTED_KEY)?.paths, ["FounderSecrets/"], "pre-removal protected rule stays");
      assert.equal(admin2.store.isErased(comment.comments.id, "comment:sec1"), true, "pre-removal shared erase stays");
      await admin2.handOver({ add: ["bob"] });
      await h.syncAll(admin2, bob1, cy1);
      assert.equal(cy1.maint().maintains("bob"), true, "admin2 can still appoint maintainers after removing admin1");
      return;
    }

    // Standard dev23-team / new-team baseline: add bob as maintainer
    await admin1.handOver({ add: ["bob"] });
    await h.syncAll(...core);

    // Special observers for endorsement & waiting laws (#21776 L1, L3, L4)
    let observer: Seat = cy1;
    let unknownSeat: Seat | undefined;
    const isEndorsementCase =
      c.actor === "endorsed-clean" ||
      c.actor === "endorsed-revoked" ||
      c.actor === "endorser-removed-before" ||
      c.actor === "endorser-removed-with-backup" ||
      c.actor === "unknown-then-confirmed";

    if (c.actor === "endorsed-clean") {
      const charlie = await h.openSeat("charlie", "Charlie-1");
      await charlie.receive([...admin1.files(), ...admin2.files()]);
      await charlie.trust(admin2); // trusts admin2 ONLY (admin2 knows admin1; admin1 never revoked)
      observer = charlie;
    } else if (c.actor === "endorsed-revoked") {
      const admin3 = await h.openSeat("admin", "Admin-3-Offline");
      await h.trustMesh(admin1, admin2, admin3);
      await admin2.remove(admin1.host.key!);
      const charlie = await h.openSeat("charlie", "Charlie-1");
      await charlie.receive([...admin1.files(), ...admin2.files(), ...admin3.files()]);
      await charlie.trust(admin2);
      await charlie.trust(admin3);
      await charlie.remove(admin1.host.key!);
      observer = charlie;
    } else if (c.actor === "endorser-removed-before") {
      // charlie trusts ONLY admin2 (which endorses admin1); then charlie removes admin2 -> endorsement ends!
      const charlie = await h.openSeat("charlie", "Charlie-1");
      await charlie.receive([...admin1.files(), ...admin2.files()]);
      await charlie.trust(admin2);
      await charlie.remove(admin2.host.key!);
      observer = charlie;
    } else if (c.actor === "endorser-removed-with-backup") {
      // charlie trusts admin2 and admin3 (both endorse admin1); admin2 is removed, admin3 still counts!
      const admin3 = await h.openSeat("admin", "Admin-3-Backup");
      await h.trustMesh(admin1, admin2, admin3);
      const charlie = await h.openSeat("charlie", "Charlie-1");
      await charlie.receive([...admin1.files(), ...admin2.files(), ...admin3.files()]);
      await charlie.trust(admin2);
      await charlie.trust(admin3);
      await charlie.remove(admin2.host.key!);
      observer = charlie;
    } else if (c.actor === "unknown-then-confirmed") {
      // charlie trusts NOBODY of admin initially -> waits with no effect -> then confirms admin1!
      const charlie = await h.openSeat("charlie", "Charlie-1");
      await charlie.receive(admin1.files());
      observer = charlie;
    } else if (c.actor === "unknown-signer") {
      unknownSeat = await h.openSeat("stranger", "Stranger-1");
      await unknownSeat.receive(admin1.files());
    }

    const rosterTargetIsAdmin = c.act === "appoint-dismiss" || c.act === "hand-over-admin";

    // Pre-act revocations / dismissals
    if (c.actor === "device-removed-before" || c.actor === "stolen-device") {
      const victim = rosterTargetIsAdmin ? admin1 : bob1;
      const remover = rosterTargetIsAdmin ? admin2 : bob2;
      await remover.remove(victim.host.key!);
      await h.syncAll(admin2, bob2, cy1, mallory1, ...(rosterTargetIsAdmin ? [bob1] : [admin1]));
      if (c.actor === "stolen-device") {
        await cy1.remove(victim.host.key!);
        await h.syncAll(admin2, bob2, cy1, mallory1);
      }
      assert.equal(observer.identity().vouches(victim.host.key!, victim.host.id, victim.person), false);
    } else if (c.actor === "removed-maintainer-after") {
      await admin1.handOver({ remove: ["bob"] });
      await h.syncAll(...core);
      assert.equal(observer.maint().maintains("bob"), false);
    }

    const activePeers = isEndorsementCase ? [observer]
      : c.actor === "removed-maintainer-before" ? [admin1, admin2, bob2, cy1]
        : [admin2, bob2, cy1];
    const deliver = async (batch: readonly [string, string][]) => {
      for (const p of activePeers) await p.receive(batch);
    };
    const seenOf = (col: any, id: string) => admin2.store.table(col).lastChanges(id);

    const signerSeat: Seat =
      c.actor === "founder" || isEndorsementCase ? admin1
        : c.actor === "maintainer" || c.actor === "removed-maintainer-after" || c.actor === "removed-maintainer-before" ? bob1
          : c.actor === "device-removed-before" || c.actor === "device-removed-after" || c.actor === "device-removed-unseen-late" || c.actor === "stolen-device"
            ? (rosterTargetIsAdmin ? admin1 : bob1)
            : c.actor === "member" ? cy1
              : c.actor === "unknown-signer" ? unknownSeat!
                : admin1;

    const byObj = c.actor === "agent"
      ? { person: signerSeat.person, agent: { id: "alphaino" } }
      : { person: c.actor === "unsigned" ? "admin" : signerSeat.person };
    const unsigned = c.actor === "unsigned";
    const backdated = c.actor === "stolen-device" || c.actor === "removed-maintainer-after";

    // Helper: check whether the target act counted on observer
    const isCounted = (): boolean => {
      if (c.act === "appoint-dismiss") return observer.maint().maintains("cy") === true;
      if (c.act === "hand-over-admin") return observer.maint().administrator() === "mallory";
      if (c.act === "keep-erases") {
        const slotKey = `erased:${signerSeat.host.id}`.slice(0, 120);
        return !!observer.orbit.me.get(guardTeam.maintainerRoster, authority.TEAM_ROSTER_KEY)?.terms?.[slotKey];
      }
      if (c.act === "protected-rule") return observer.orbit.me.get(guardTeam.protectedRules, guardOld.GUARD_PROTECTED_KEY)?.paths?.includes("Secrets/") === true;
      if (c.act === "approve-build") return observer.orbit.me.get(guardTeam.approvedBuilds, "plugin:tool-x")?.pluginId === "tool-x";
      if (c.act === "team-setting") return observer.orbit.me.get(kernel.settings, "guard")?.values?.[guard.deletionLimit.id] === 7;
      if (c.act === "personal-setting-own") return admin2.orbit.me.get(kernel.settings, "guard@cy")?.values?.[guard.privateFolder.id] === "CyPrivate";
      if (c.act === "personal-setting-other") return admin2.orbit.me.get(kernel.settings, "guard@admin")?.values?.[guard.privateFolder.id] === "Hijacked";
      return false;
    };

    // Special L2+L4 case: honest offline act written BEFORE removal, UNSEEN by remover, delivered AFTER removal
    if (c.actor === "device-removed-unseen-late") {
      const victim = rosterTargetIsAdmin ? admin1 : bob1;
      const remover = rosterTargetIsAdmin ? admin2 : bob2;
      const filesBefore = new Set(victim.files().map(([n]) => n));
      if (c.act === "hand-over-admin") await victim.handOver({ add: ["mallory"], remove: ["admin"], successor: "mallory" });
      else if (c.act === "protected-rule") await victim.updateProtected(["Secrets/"]);
      const lateFiles = victim.files().filter(([n]) => !filesBefore.has(n));
      const lateActs = lateFiles.flatMap(f => orbit.adapter.decode(f));
      assert.ok(lateActs.length > 0, "must have produced an offline act");

      // Remover removes victim WITHOUT having seen lateFiles!
      await remover.remove(victim.host.key!);
      await h.syncAll(admin2, bob2, cy1, mallory1);

      // Now lateFiles arrive on peers!
      await deliver(lateFiles);
      assert.equal(isCounted(), false, `[${c.id}] unseen late act of removed device must not count (${c.clause})`);
      assert.equal(observer.store.knows(lateActs[0]!.act), true, `[${c.id}] late act must remain held/known, not thrown away (${c.clause})`);
      return;
    }

    // Execute target act
    const usesRealAdminHandover =
      c.act === "hand-over-admin" &&
      (c.actor === "founder" || c.actor === "device-removed-after" || c.actor === "device-removed-before" || c.actor === "stolen-device" || isEndorsementCase);

    if (c.act === "personal-setting-own") {
      await cy1.setPersonalFolder("guard@cy", "CyPrivate");
      await deliver(cy1.files());
    } else if (c.act === "personal-setting-other") {
      await cy1.setPersonalFolder("guard@admin", "Hijacked");
      await deliver(cy1.files());
    } else if ((c.actor === "founder" || c.actor === "device-removed-after") && c.act === "appoint-dismiss") {
      await admin1.handOver({ add: ["cy"] });
      await deliver(admin1.files());
    } else if (usesRealAdminHandover) {
      await admin1.handOver({ add: ["mallory"], remove: ["admin"], successor: "mallory" });
      await deliver(admin1.files());
    } else if ((c.actor === "maintainer" || c.actor === "device-removed-after" || c.actor === "removed-maintainer-before" || isEndorsementCase) && c.act === "protected-rule") {
      await signerSeat.updateProtected(["Secrets/"]);
      await deliver(signerSeat.files());
    } else if ((c.actor === "maintainer" || c.actor === "device-removed-after" || c.actor === "removed-maintainer-before" || isEndorsementCase) && c.act === "approve-build") {
      await signerSeat.approveBuild("tool-x");
      await deliver(signerSeat.files());
    } else if ((c.actor === "maintainer" || c.actor === "device-removed-after" || c.actor === "removed-maintainer-before" || isEndorsementCase) && c.act === "team-setting") {
      await signerSeat.setTeamLimit(7);
      await deliver(signerSeat.files());
    } else if (c.act === "appoint-dismiss") {
      const file = await signerSeat.rawAct({
        v: 1, act: nextActId("app" + c.actor), n: 999,
        at: backdated ? "2020-01-01T00:00:00.000Z" : new Date().toISOString(),
        device: signerSeat.host.id, by: byObj, via: c.actor === "agent" ? "agent" : "window",
        op: guardTeam.handOverMaintainers.id,
        do: [{
          in: guardTeam.maintainerRoster.id, id: authority.TEAM_ROSTER_KEY,
          seen: seenOf(guardTeam.maintainerRoster, authority.TEAM_ROSTER_KEY),
          set: {
            "members/cy": true, "$order/members": ["admin", "bob", "cy"], written: ["admin", "bob", "cy"],
            [`terms/t_${seq}`]: { at: new Date().toISOString(), before: ["admin", "bob"], after: ["admin", "bob", "cy"], pinned: [] },
          },
        }],
      }, { unsigned });
      await deliver([file]);
    } else if (c.act === "hand-over-admin") {
      const file = await signerSeat.rawAct({
        v: 1, act: nextActId("hnd" + c.actor), n: 999,
        at: backdated ? "2020-01-01T00:00:00.000Z" : new Date().toISOString(),
        device: signerSeat.host.id, by: byObj, via: c.actor === "agent" ? "agent" : "window",
        op: guardTeam.handOverMaintainers.id,
        do: [{
          in: guardTeam.maintainerRoster.id, id: authority.TEAM_ROSTER_KEY,
          seen: seenOf(guardTeam.maintainerRoster, authority.TEAM_ROSTER_KEY),
          set: {
            administrator: "mallory", "members/mallory": true, "members/admin": null,
            "$order/members": ["bob", "mallory"], written: ["bob", "mallory"],
            [`terms/t_${seq}`]: { at: new Date().toISOString(), before: ["admin", "bob"], after: ["bob", "mallory"], pinned: [] },
          },
        }],
      }, { unsigned });
      await deliver([file]);
    } else if (c.act === "keep-erases") {
      const slotKey = `erased:${signerSeat.host.id}`.slice(0, 120);
      const rosterNow = admin2.maint().people();
      const file = await signerSeat.rawAct({
        v: 1, act: nextActId("kep" + c.actor), n: 999,
        at: backdated ? "2020-01-01T00:00:00.000Z" : new Date().toISOString(),
        device: signerSeat.host.id, by: byObj, via: c.actor === "agent" ? "agent" : "window",
        op: guardTeam.keepErases.id,
        do: [{
          in: guardTeam.maintainerRoster.id, id: authority.TEAM_ROSTER_KEY,
          seen: seenOf(guardTeam.maintainerRoster, authority.TEAM_ROSTER_KEY),
          set: {
            [`terms/${slotKey}`]: {
              at: new Date().toISOString(), before: rosterNow, after: rosterNow,
              erased: [{ act: "dummyact0001.1", sum: "0".repeat(64) }],
            },
          },
        }],
      }, { unsigned });
      await deliver([file]);
    } else if (c.act === "protected-rule") {
      const file = await signerSeat.rawAct({
        v: 1, act: nextActId("prt" + c.actor), n: 999,
        at: backdated ? "2020-01-01T00:00:00.000Z" : new Date().toISOString(),
        device: signerSeat.host.id, by: byObj, via: c.actor === "agent" ? "agent" : "window",
        op: guardTeam.updateProtectedPaths.id,
        do: [{
          in: guardTeam.protectedRules.id, id: guardOld.GUARD_PROTECTED_KEY, made: true, seen: [],
          set: { paths: ["Secrets/"], allow: [], topLevel: true, gitHook: false },
        }],
      }, { unsigned });
      await deliver([file]);
    } else if (c.act === "approve-build") {
      const file = await signerSeat.rawAct({
        v: 1, act: nextActId("bld" + c.actor), n: 999,
        at: backdated ? "2020-01-01T00:00:00.000Z" : new Date().toISOString(),
        device: signerSeat.host.id, by: byObj, via: c.actor === "agent" ? "agent" : "window",
        op: guardTeam.approvePluginBuild.id,
        do: [{
          in: guardTeam.approvedBuilds.id, id: "plugin:tool-x", made: true, seen: [],
          set: { pluginId: "tool-x", "assets/main.js": "1".repeat(64), "assets/manifest.json": "2".repeat(64), source: "orbit" },
        }],
      }, { unsigned });
      await deliver([file]);
    } else if (c.act === "team-setting") {
      const file = await signerSeat.rawAct({
        v: 1, act: nextActId("set" + c.actor), n: 999,
        at: backdated ? "2020-01-01T00:00:00.000Z" : new Date().toISOString(),
        device: signerSeat.host.id, by: byObj, via: c.actor === "agent" ? "agent" : "window",
        op: kernel.updateSettings.id,
        do: [{
          in: kernel.settings.id, id: "guard", made: true, seen: [],
          set: { [`values/${guard.deletionLimit.id}`]: 7 },
        }],
      }, { unsigned });
      await deliver([file]);
    }

    // Law 4 (#21776): unconfirmed act must wait with NO effect first, then take effect after confirmation!
    if (c.actor === "unknown-then-confirmed") {
      assert.equal(isCounted(), false, `[${c.id}] must have NO effect before confirmation (${c.clause})`);
      await observer.trust(admin1);
      assert.equal(isCounted(), true, `[${c.id}] waiting act must take effect once admin1 is confirmed (${c.clause})`);
      return;
    }

    // Post-act removals / dismissals for *-after / *-before continuity rows
    if (c.actor === "device-removed-after") {
      const victim = rosterTargetIsAdmin ? admin1 : bob1;
      const remover = rosterTargetIsAdmin ? admin2 : bob2;
      await remover.remove(victim.host.key!);
      await h.syncAll(admin2, bob2, cy1, mallory1);
      assert.equal(observer.identity().vouches(victim.host.key!, victim.host.id, victim.person), false);
    } else if (c.actor === "removed-maintainer-before") {
      await admin1.handOver({ remove: ["bob"] });
      await h.syncAll(...core);
      assert.equal(observer.maint().maintains("bob"), false);
    }

    assert.equal(isCounted(), c.expect === "count", `[${c.id}] expected ${c.expect} (${c.clause})`);
  });
}

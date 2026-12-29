import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";
import { contract, implement, type Module, type Setup } from "../../../src/kernel/index.ts";
import type { OldRemark, OldSource } from "../../../src/contracts/old-records.ts";
import {
  approvedBuilds, maintainerRoster, protectedRules, signerPin, teamSigners,
} from "../../../src/contracts/guard-team.ts";
import {
  createOldGuardSupport, inspectOldGuard,
  parseLegacyAllowedSigners, parseLegacyPluginManifest, parseLegacyProtectionJson, parseLegacySignersPin, parseLegacySyncJson,
} from "../../../src/modules/guard/old-turn.ts";
import {
  GUARD_PROTECTED_KEY, GUARD_SIGNER_PIN_KEY, guardOldKinds, guardOldOperations, guardOldTakeHandlers,
} from "../../../src/modules/guard/old.ts";
import { TEAM_ROSTER_KEY } from "../../../src/modules/guard/authority.ts";
import { Device, World } from "../../kit/world/world.ts";
import { readStore } from "../transfer/records/source.ts";

// Valid OpenSSH wire-format ed25519 key material (begins with uint32(11) + "ssh-ed25519" => "AAAAC3NzaC1lZDI1NTE5...")
const KEY_WIRE = Buffer.concat([
  Buffer.from([0, 0, 0, 11]),
  Buffer.from("ssh-ed25519"),
  Buffer.from([0, 0, 0, 32]),
  Buffer.alloc(32, 0x42),
]);
const SAMPLE_KEY_B64 = KEY_WIRE.toString("base64");
const SAMPLE_FP = "SHA256:" + createHash("sha256").update(KEY_WIRE).digest("base64").replace(/=+$/, "");
const SAMPLE_SHA256 = createHash("sha256").update("console.log('ok');\n").digest("hex");

function memReader(map: Record<string, string>) {
  return {
    read: async (path: string) => (Object.hasOwn(map, path) ? map[path]! : null),
    readGit: async (path: string) => (Object.hasOwn(map, path) ? map[path]! : null),
  };
}

function sourceFromFiles(files: ReadonlyMap<string, Buffer>, edition: "team" | "personal" = "team"): OldSource {
  return {
    edition,
    roster: [],
    isHere: path => files.has(path),
    file: path => (files.has(path) ? `file:${path}` : null),
    person: login => login,
    project: () => null,
    private: () => false,
    pause: async () => undefined,
    async *files(accepts) {
      for (const [path, buf] of files) {
        if (accepts && !accepts(path)) continue;
        yield { path, text: buf.toString("utf8") };
      }
    },
  };
}

describe("guard-team G2: kernel-free old-turn.ts (#7006, #7016, #7293)", () => {
  test("strictly requires dev.23 GitHub-confirmed login; rejects display names, emails, missing logins, and empty/missing sync.json", { tags: ["guard.maintainer-chain"] }, async () => {
    const files = memReader({
      "Tools/obsidian/sync.json": JSON.stringify({ schema: 1, maintainers: ["linwei", "Alice-Dev"] }),
    });

    const okTurn = await inspectOldGuard({ workspace: "team", confirmedGitHubLogin: "LinWei", files });
    strictEqual(okTurn.maintains, true);
    deepStrictEqual(okTurn.maintainers, ["alice-dev", "linwei"]);
    deepStrictEqual(okTurn.turn, { is: "now" });
    deepStrictEqual(okTurn.unread, []);

    const memberTurn = await inspectOldGuard({ workspace: "team", confirmedGitHubLogin: "bob", files });
    strictEqual(memberTurn.maintains, false);
    deepStrictEqual(memberTurn.turn, { is: "after", maintainers: ["alice-dev", "linwei"] });

    // Judge case: display name, email address, missing/blank login MUST NEVER count as maintainer
    for (const bad of ["Lin Wei", "linwei@users.noreply.github.com", "linwei@example.com", "", null, undefined, "  "]) {
      const res = await inspectOldGuard({ workspace: "team", confirmedGitHubLogin: bad, files });
      strictEqual(res.maintains, null, `login ${JSON.stringify(bad)} must return null`);
      deepStrictEqual(res.turn, { is: "after", maintainers: ["alice-dev", "linwei"] });
    }

    const noSync = await inspectOldGuard({ workspace: "team", confirmedGitHubLogin: "linwei", files: memReader({}) });
    strictEqual(noSync.maintains, null);
    deepStrictEqual(noSync.turn, { is: "after", maintainers: [] });

    const solo = await inspectOldGuard({ workspace: "solo", confirmedGitHubLogin: null, files: memReader({}) });
    strictEqual(solo.maintains, true);
    deepStrictEqual(solo.turn, { is: "now" });
    deepStrictEqual(solo.unread, []);
  });

  test("unreadable files and schema > 1 emit bilingual unread reasons that block TransferSupport", { tags: ["guard.maintainer-chain", "guard.protected-paths", "guard.maintainer-signatures", "guard.unapproved-plugins"] }, async () => {
    const brokenFiles = memReader({
      "Tools/obsidian/sync.json": JSON.stringify({ schema: 2, maintainers: ["linwei"] }),
      "Tools/obsidian/protection.json": "{not valid json",
      "Tools/obsidian/allowed_signers": "alice@example.com not-an-ssh-key\n",
      "Tools/obsidian/collaboration-plugins.json": JSON.stringify({ schema: 2, plugins: {} }),
      "Tools/obsidian/team-plugins.json": JSON.stringify({ plugins: { bad: { assets: { "main.js": "not-a-sha256" } } } }),
      ".git/orbit-sync/signers-pin.json": JSON.stringify({ schema: 2, fingerprints: [] }),
    });

    const summary = await inspectOldGuard({ workspace: "team", confirmedGitHubLogin: "linwei", files: brokenFiles });
    strictEqual(summary.maintains, null);
    strictEqual(summary.unread.length, 6);
    for (const reason of summary.unread) ok(reason.zh.length > 0 && reason.en.length > 0);

    const support = createOldGuardSupport({ workspace: "team", confirmedGitHubLogin: "linwei", files: brokenFiles });
    deepStrictEqual(await support.turn!(), { is: "after", maintainers: [] });
    strictEqual((await support.unread!()).length, 6);
  });

  test("parsers handle valid legacy sync, protection, allowed_signers, signers-pin and plugin manifests", { tags: ["guard.protected-paths", "guard.maintainer-signatures", "guard.unapproved-plugins"] }, async () => {
    const s = parseLegacySyncJson(JSON.stringify({ schema: 1, maintainers: ["LinWei"] }));
    ok(s.ok && s.value.maintainers[0] === "linwei");

    const p = parseLegacyProtectionJson(JSON.stringify({
      schema: 1, paths: ["AGENTS.md", "Tools/"], allow: ["Memory/members/{login}.md"], topLevel: true, gitHook: true, privateFolder: "私有/",
    }));
    ok(p.ok && p.value.topLevel === true && p.value.privateFolder === "私有");

    const sig = await parseLegacyAllowedSigners(`# comment\nlinwei@users.noreply.github.com namespaces="git" ssh-ed25519 ${SAMPLE_KEY_B64} comment\n`);
    ok(sig.ok && sig.value.length === 1);
    strictEqual(sig.value[0]!.principal, "linwei@users.noreply.github.com");
    strictEqual(sig.value[0]!.keyType, "ssh-ed25519");
    strictEqual(sig.value[0]!.fingerprint, SAMPLE_FP);

    const pin = parseLegacySignersPin(JSON.stringify({
      schema: 1, root: "1".repeat(40), commit: "6".repeat(40), fingerprints: [SAMPLE_FP], how: "pinned", at: 1788220800000,
    }));
    ok(pin.ok && pin.value.how === "confirmed" && pin.value.at === new Date(1788220800000).toISOString());

    const man = parseLegacyPluginManifest(JSON.stringify({
      plugins: { demo: { assets: { "main.js": SAMPLE_SHA256 } } },
      optional_plugins: [{ id: "extra", files: { "styles.css": SAMPLE_SHA256 } }],
    }), "collaboration-plugins");
    ok(man.ok && man.value.length === 2);
  });
});

describe("guard-team G2: one-shot Orbit import against core/old-stores", () => {
  const modContract = contract({
    id: "guard", fixed: true,
    name: { en: "Protection", zh: "保护" },
    what: { en: "Guard legacy import test module.", zh: "保护旧版导入测试模块。" },
    collections: [maintainerRoster, protectedRules, teamSigners, signerPin, approvedBuilds],
    operations: guardOldOperations,
  });

  async function openGuardImportDevice(seed: number) {
    const world = new World(seed);
    const mod: Module = {
      of: modContract,
      load: async () => ({
        default: implement(modContract, () => ({ operations: guardOldTakeHandlers })),
      }),
    };
    const dev = new Device(world, [mod], "linwei");
    dev.setup = (): Setup => ({
      workspace: { kind: "team", name: "Team" },
      environment: { role: "maintainer" },
    });
    const orbit = await dev.open();
    await world.finish(orbit.part("guard").start());

    async function runImport(files: ReadonlyMap<string, Buffer>) {
      const added: string[] = [];
      const outcomes: string[] = [];
      const remarks: { remark: OldRemark; unread: boolean }[] = [];
      const base = sourceFromFiles(files, "team");
      for (const kind of guardOldKinds) {
        const scoped: OldSource = {
          ...base,
          async *files(extra) {
            for await (const file of base.files()) {
              if (!kind.accepts(file.path, file.event)) continue;
              if (extra && !extra(file.path, file.event)) continue;
              yield file;
            }
          },
        };
        for await (const reading of kind.read(scoped)) {
          if ("remark" in reading) {
            remarks.push({ remark: reading.remark, unread: Boolean(reading.unread) });
            continue;
          }
          const res = await world.finish(orbit.me.call(kind.writer.team, {
            key: reading.key,
            record: reading.record as never,
          }, { press: orbit.press() }));
          const outcome = typeof res.out === "string" ? res.out : res.out.outcome;
          outcomes.push(outcome);
          if (outcome === "taken" || outcome === "taken-review") added.push(reading.key);
        }
      }
      await world.finish(orbit.still());
      return { added, outcomes, remarks };
    }

    return { world, dev, orbit, runImport };
  }

  test("ui-19: takeover preserves the device trust root, commit and all three maintainer fingerprints", { tags: ["guard.maintainer-signatures"] }, async t => {
    const { dev, orbit, runImport } = await openGuardImportDevice(19);
    t.after(() => dev.close());
    const root = "1".repeat(40), commit = "6".repeat(40);
    const fingerprints = ["A", "B", "C"].map(letter => "SHA256:" + letter.repeat(43));
    const pin = { schema: 1, root, commit, fingerprints, how: "pinned", at: 1788220800000 };
    const file = ".git/orbit-sync/signers-pin.json";
    const { remarks } = await runImport(new Map([[file, Buffer.from(JSON.stringify(pin))]]));
    deepStrictEqual(remarks, []);
    const saved = orbit.me.get(signerPin, GUARD_SIGNER_PIN_KEY)!;
    deepStrictEqual([saved.root, saved.commit, saved.fingerprints], [root, commit, fingerprints]);
    strictEqual(signerPin.place, "device");
  });

  test("imports all 7 team core/old-stores fixtures once and is idempotent on second run", { tags: ["guard.maintainer-chain", "guard.protected-paths", "guard.maintainer-signatures"] }, async () => {
    for (const storeName of [
      "team-dev20", "team-dev21", "team-dev22", "team-dev23",
      "team-dev23-aged", "team-dev23-device-overlay", "team-mixed-dev20-dev23",
    ]) {
      const { files } = readStore(storeName);
      const env = await openGuardImportDevice(310);
      const first = await env.runImport(files);
      ok(first.added.includes(TEAM_ROSTER_KEY), `${storeName}: imported maintainer roster`);

      const roster = env.orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY);
      ok(roster, `${storeName}: maintainerRoster exists in store`);
      deepStrictEqual([...roster.members], ["linwei"]);
      strictEqual(roster.logins["linwei"], "linwei");
      strictEqual(roster.source, "old");

      if (storeName === "team-dev23-device-overlay") {
        const prot = env.orbit.me.get(protectedRules, GUARD_PROTECTED_KEY);
        ok(prot, "team-dev23-device-overlay: protection.json imported");
        deepStrictEqual([...prot.paths].sort(), ["AGENTS.md", "Tools/obsidian/"]);
        deepStrictEqual([...prot.allow], ["Memory/members/{login}.md"]);
        strictEqual(prot.topLevel, true);
        strictEqual(prot.gitHook, false);
      }

      if (files.has(".git/orbit-sync/signers-pin.json")) {
        const pin = env.orbit.me.get(signerPin, GUARD_SIGNER_PIN_KEY);
        ok(pin, `${storeName}: signers-pin.json imported`);
        strictEqual(pin.how, "confirmed");
        strictEqual(pin.root, "1111111111111111111111111111111111111111");
        deepStrictEqual([...pin.fingerprints], ["SHA256:syntheticKeyLinwei0000000000000000000000000"]);
      }

      // Judge case: running import twice adds nothing and keeps records intact
      const second = await env.runImport(files);
      deepStrictEqual(second.added, [], `${storeName}: second import is idempotent`);
      ok(second.outcomes.every(o => o === "nothing-new"), `${storeName}: all second-run outcomes are nothing-new`);
      await env.dev.close();
    }
  });

  test("imports allowed_signers and plugin manifests, and quarantines corrupt/schema:2 files with unread remarks", { tags: ["guard.maintainer-signatures", "guard.unapproved-plugins", "guard.protected-paths"] }, async () => {
    const { files } = readStore("team-dev23");
    const copy = new Map(files);
    copy.set("Tools/obsidian/allowed_signers", Buffer.from(`linwei@users.noreply.github.com ssh-ed25519 ${SAMPLE_KEY_B64}\n`));
    copy.set("Tools/obsidian/collaboration-plugins.json", Buffer.from(JSON.stringify({
      plugins: { demo: { assets: { "main.js": SAMPLE_SHA256 } } },
    })));
    copy.set("Tools/obsidian/protection.json", Buffer.from(JSON.stringify({ schema: 2, paths: ["AGENTS.md"] })));

    const env = await openGuardImportDevice(320);
    const first = await env.runImport(copy);
    ok(first.added.length >= 4);

    const signers = [...env.orbit.me.all(teamSigners)];
    strictEqual(signers.length, 1);
    strictEqual(signers[0]!.fingerprint, SAMPLE_FP);
    strictEqual(signers[0]!.active, true);

    const builds = [...env.orbit.me.all(approvedBuilds)];
    strictEqual(builds.length, 1);
    strictEqual(builds[0]!.pluginId, "demo");
    strictEqual(builds[0]!.assets["main.js"], SAMPLE_SHA256);

    strictEqual(env.orbit.me.get(protectedRules, GUARD_PROTECTED_KEY), undefined);
    ok(first.remarks.some(r => r.unread && r.remark.path === "Tools/obsidian/protection.json" && r.remark.is === "newer"));

    await env.dev.close();
  });

  test("oldRights keeps protected paths additive (union), exceptions intersected, topLevel=true stricter, and revoked signers stricter", { tags: ["guard.protected-paths", "guard.maintainer-signatures", "guard.maintainer-chain"] }, () => {
    deepStrictEqual(maintainerRoster.oldRights, { members: "remove", logins: "remove" });
    deepStrictEqual(protectedRules.oldRights, { allow: "remove", topLevel: [false, true], gitHook: [false, true] });
    deepStrictEqual(teamSigners.oldRights, { active: [true, false] });
    deepStrictEqual(approvedBuilds.oldRights, { assets: "remove" });
  });
});

import { digest, type Key, type Words } from "../../kernel/index.ts";
import {
  approvedBuilds, guardOldOperations, importApprovedBuilds, importMaintainers, importProtected, importSignerPin, importSigners,
  maintainerRoster, protectedRules, signerPin, teamSigners,
} from "../../contracts/guard-team.ts";
import type { OldKind } from "../../contracts/old-records.ts";
import { TEAM_ROSTER_KEY } from "./authority.ts";
import {
  parseLegacyAllowedSigners, parseLegacyPluginManifest, parseLegacyProtectionJson,
  parseLegacySignersPin, parseLegacySyncJson,
} from "./old-turn.ts";

export const GUARD_PROTECTED_KEY = "rule:team" as Key<"rule">;
export const GUARD_SIGNER_PIN_KEY = "pin:device" as Key<"pin">;

const SYNC_PATH_RE = /^tools\/obsidian\/sync\.json$/i;
const PROTECTION_PATH_RE = /^tools\/obsidian\/protection\.json$/i;
const SIGNERS_PATH_RE = /^tools\/obsidian\/allowed_signers$/i;
const PIN_PATH_RE = /^(?:\.git\/orbit-sync\/|orbit-sync\/)?signers-pin\.json$/i;
const COLLAB_PLUGINS_RE = /^tools\/obsidian\/collaboration-plugins\.json$/i;
const TEAM_PLUGINS_RE = /^tools\/obsidian\/team-plugins\.json$/i;

const FROM_DEV23 = "orbit-sync";

function remarkWords(path: string, kind: "newer" | "damaged"): Words {
  return kind === "newer"
    ? {
      zh: `旧保护文件 ${path} 由更新版本的 Orbit 写入，未导入；原文件保持原样。`,
      en: `Legacy protection file ${path} was written by a newer version of Orbit and was not imported; the file stays as it is.`,
    }
    : {
      zh: `旧保护文件 ${path} 无法读取或格式损坏，未导入；原文件保持原样。`,
      en: `Legacy protection file ${path} could not be read or is damaged and was not imported; the file stays as it is.`,
    };
}

function unread(path: string, words: string, is: "newer" | "damaged") {
  return { remark: { is, says: remarkWords(path, is), words, path }, unread: true } as const;
}

function pinRecord(place: string, text: string) {
  const parsed = parseLegacySignersPin(text);
  if (!parsed.ok) return unread(place, text, parsed.kind);
  const { root, commit, fingerprints, how, at } = parsed.value;
  return {
    key: GUARD_SIGNER_PIN_KEY,
    record: { from: FROM_DEV23, edition: "team", place, values: { root, commit, fingerprints, how, at } },
  } as const;
}

export { importApprovedBuilds, importMaintainers, importProtected, importSignerPin, importSigners, guardOldOperations };

/**
 * One-shot legacy readers for dev.23 guard/protection files (no-old-beside.md, 12:02).
 * Each file is read once at the device's switch into Orbit's collections and is never watched or written back.
 */
export const oldMaintainersKind: OldKind<typeof maintainerRoster> = {
  feature: "guard.hand-over-maintainers",
  writer: importMaintainers,
  accepts: path => SYNC_PATH_RE.test(path),
  async *read(source) {
    if (source.edition !== "team") return;
    for await (const file of source.files()) {
      const parsed = parseLegacySyncJson(file.text);
      if (!parsed.ok) {
        yield unread(file.path, file.text, parsed.kind);
        continue;
      }
      if (!parsed.value.maintainers.length) continue;
      const members: string[] = [];
      const logins: Record<string, string> = {};
      for (const login of parsed.value.maintainers) {
        const person = source.person(login) ?? `old:team:${login}`;
        logins[login] = person;
        if (!members.includes(person)) members.push(person);
      }
      members.sort();
      yield {
        key: TEAM_ROSTER_KEY,
        record: {
          from: FROM_DEV23,
          edition: "team",
          place: file.path,
          values: {
            members,
            written: members,
            logins,
            genesis: null,
            source: "old",
          },
        },
      };
    }
  },
};

export const oldProtectedKind: OldKind<typeof protectedRules> = {
  before: "privacy",
  feature: "guard.protected-paths",
  writer: importProtected,
  accepts: path => PROTECTION_PATH_RE.test(path),
  async *read(source) {
    if (source.edition !== "team") return;
    for await (const file of source.files()) {
      const parsed = parseLegacyProtectionJson(file.text);
      if (!parsed.ok) {
        yield unread(file.path, file.text, parsed.kind);
        continue;
      }
      yield {
        key: GUARD_PROTECTED_KEY,
        record: {
          from: FROM_DEV23,
          edition: "team",
          place: file.path,
          values: {
            privateFolder: parsed.value.privateFolder,
            paths: [...parsed.value.paths],
            allow: [...parsed.value.allow],
            topLevel: parsed.value.topLevel,
            gitHook: parsed.value.gitHook,
            unproven: false,
          },
        },
      };
    }
  },
};

export const oldSignersKind: OldKind<typeof teamSigners> = {
  feature: "guard.maintainer-signatures",
  writer: importSigners,
  accepts: path => SIGNERS_PATH_RE.test(path),
  async *read(source) {
    if (source.edition !== "team") return;
    for await (const file of source.files()) {
      const parsed = await parseLegacyAllowedSigners(file.text);
      if (!parsed.ok) {
        yield unread(file.path, file.text, parsed.kind);
        continue;
      }
      for (const entry of parsed.value) {
        const signerKey = `signer:${digest(entry.principal + "\0" + entry.fingerprint)}` as Key<"signer">;
        yield {
          key: signerKey,
          record: {
            from: FROM_DEV23,
            edition: "team",
            place: file.path,
            values: {
              principal: entry.principal,
              keyType: entry.keyType,
              publicKey: entry.publicKey,
              fingerprint: entry.fingerprint,
              active: true,
            },
          },
        };
      }
    }
  },
};

export const oldSignerPinKind: OldKind<typeof signerPin> = {
  feature: "guard.maintainer-signatures",
  writer: importSignerPin,
  accepts: path => PIN_PATH_RE.test(path),
  async *read(source) {
    if (source.edition !== "team") return;
    let sawFile = false;
    for await (const file of source.files()) {
      sawFile = true;
      yield pinRecord(file.path, file.text);
    }
    if (!sawFile && source.device) {
      const raw = await source.device.file("orbit-sync", "signers-pin.json");
      if (raw !== null) yield pinRecord(".git/orbit-sync/signers-pin.json", raw);
    }
  },
};

export const oldApprovedBuildsKind: OldKind<typeof approvedBuilds> = {
  feature: "guard.unapproved-plugins",
  writer: importApprovedBuilds,
  accepts: path => COLLAB_PLUGINS_RE.test(path) || TEAM_PLUGINS_RE.test(path),
  async *read(source) {
    if (source.edition !== "team") return;
    for await (const file of source.files()) {
      const kind = COLLAB_PLUGINS_RE.test(file.path) ? "collaboration-plugins" : "team-plugins";
      const parsed = parseLegacyPluginManifest(file.text, kind);
      if (!parsed.ok) {
        yield unread(file.path, file.text, parsed.kind);
        continue;
      }
      for (const entry of parsed.value) {
        yield {
          key: `plugin:${entry.pluginId}` as Key<"plugin">,
          record: {
            from: `${FROM_DEV23}:${entry.source}`,
            edition: "team",
            place: file.path,
            values: {
              pluginId: entry.pluginId,
              assets: { ...entry.assets },
              source: entry.source,
            },
          },
        };
      }
    }
  },
};

export const guardOldKinds: readonly OldKind[] = [
  oldMaintainersKind,
  oldProtectedKind,
  oldSignersKind,
  oldSignerPinKind,
  oldApprovedBuildsKind,
];

export const guardOldKindGifts = {
  "guard.old": oldMaintainersKind,
  "guard.old-protected": oldProtectedKind,
  "guard.old-signers": oldSignersKind,
  "guard.old-signer-pin": oldSignerPinKind,
  "guard.old-approved-builds": oldApprovedBuildsKind,
} as const;

export const guardOldTakeHandlers = {
  importMaintainersTeam: importMaintainers.take,
  importMaintainersSolo: importMaintainers.take,
  importProtectedTeam: importProtected.take,
  importProtectedSolo: importProtected.take,
  importSignersTeam: importSigners.take,
  importSignersSolo: importSigners.take,
  importSignerPinTeam: importSignerPin.take,
  importSignerPinSolo: importSignerPin.take,
  importApprovedBuildsTeam: importApprovedBuilds.take,
  importApprovedBuildsSolo: importApprovedBuilds.take,
} as const;

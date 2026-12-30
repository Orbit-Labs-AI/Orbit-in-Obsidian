import type { FormerDevice, KnownPerson, RenewWhy } from "../../contracts/identity.ts";
import { readReceipt } from "../../contracts/git-backup.ts";
import type { Keys } from "../../kernel/index.ts";
import type { Local } from "./local.ts";
import { changePerson, generateDevice, mergeFormer, randomHex, type DeviceRecord, type Roster } from "./people.ts";

const utf8 = new TextEncoder();
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
const base64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

export const random = randomHex;
export const hash = async (text: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(text))));

export async function person(local: Local, name: unknown, language: "en" | "zh") {
  const saved = (await local.read(["person"])).get("person");
  const id = typeof saved === "string" ? saved : random(32);
  if (saved === undefined) await local.write(new Map([["person", id]]));
  else if (id !== saved) throw new Error("Invalid local person");
  return { id, name: (typeof name === "string" && name.trim()) || (language === "zh" ? "我" : "Me") };
}

export type HostRenewal = "team" | "copied" | RenewWhy;

export interface ThisDevice {
  readonly id: string;
  readonly key: string | null;
  readonly previous?: string | undefined;
  readonly former?: readonly FormerDevice[] | undefined;
  readonly others?: readonly KnownPerson[] | undefined;
  sign(purpose: string, line: string): Promise<{ line: string; key: string; signature: string }>;
  renew(why: HostRenewal): Promise<void>;
}

export function backupProof(remote: () => string | null, device: ThisDevice) {
  const scope = async () => {
    const id = remote();
    return id ? hash("orbit/obsidian-sync-vault/1\n" + id) : null;
  };
  return {
    scope,
    async sign(line: string) {
      const receipt = readReceipt(line);
      if (!receipt) throw new Error("Invalid backup receipt");
      return device.key && receipt.vault === await scope() ? device.sign("git-backup", line) : null;
    },
  };
}

export function logKeys(device: ThisDevice, person?: string): Keys | undefined {
  const id = device.key, prefix = "orbit/log/1\n";
  if (!id || !person) return;
  const decode = (value: string) => Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), ch => ch.charCodeAt(0));
  const imported = new Map<string, Promise<CryptoKey>>();
  const keyFor = (seal: string): Promise<CryptoKey> => {
    let cached = imported.get(seal);
    if (!cached) {
      cached = crypto.subtle.importKey("raw", decode(seal), "Ed25519", false, ["verify"]).catch(error => {
        imported.delete(seal);
        throw error;
      });
      imported.set(seal, cached);
    }
    return cached;
  };
  const authentic = async (text: string, { seal, sig }: { seal: string; sig: string }) => {
    if (!text.startsWith(prefix) || !/^[\w-]{43}$/.test(seal) || !/^[\w-]{86}$/.test(sig)) return false;
    const key = await keyFor(seal);
    return crypto.subtle.verify("Ed25519", key, decode(sig), utf8.encode(text));
  };
  return {
    id, authentic,
    async sign(text) {
      if (!text.startsWith(prefix) || device.key !== id) throw new Error("Wrong log signing context");
      return (await device.sign("log", text.slice(prefix.length))).signature;
    },
    async check(text, { seal, sig }, act, vouches) {
      if (device.key !== id || !/^[\w-]{43}$/.test(seal) || !/^[\w-]{86}$/.test(sig)) return false;
      if (seal === id ? act.device !== device.id || act.by.person !== person : !vouches?.(seal, act.device, act.by.person)) return false;
      const key = await keyFor(seal);
      return crypto.subtle.verify("Ed25519", key, decode(sig), utf8.encode(text));
    },
  };
}

export interface DeviceArea {
  readonly root: Local;
  readonly others?: readonly KnownPerson[];
  readonly now?: () => number;
  readonly outgoingName?: () => string | undefined;
  readonly beforeChange?: (why: HostRenewal) => Promise<void>;
  readonly onRoster?: (roster: Roster) => void;
}

export function canResumeDevice(value: unknown, signed = false): boolean {
  const record = value as Partial<DeviceRecord> | undefined;
  if (!record?.id || record.retired) return false;
  const key = record.privateKey;
  if (record.key === null) return !signed;
  return !!record.key && key?.type === "private" && !key.extractable && key.algorithm?.name === "Ed25519" && key.usages?.includes("sign");
}

export function ephemeralDevice(): ThisDevice {
  const id = random(32);
  return {
    id,
    key: null,
    async sign() { throw new Error("This device cannot sign"); },
    async renew() { throw new Error("Choose who you are on this device first"); },
  };
}

const formerOf = (record: DeviceRecord | undefined, held: "copied" | "lost"): readonly FormerDevice[] | undefined =>
  record?.key ? mergeFormer(record.former, [{ id: record.id, key: record.key, held }]) : record?.former;

export async function device(local: Local, renewed?: (id: string, why: HostRenewal) => Promise<void>, area?: DeviceArea): Promise<ThisDevice> {
  async function createSamePerson(why?: "team" | "removed" | "copied", old?: DeviceRecord): Promise<DeviceRecord> {
    const previous = why === "removed" ? old?.key ?? undefined : undefined;
    const former = why === "copied" ? formerOf(old, "copied") : undefined;
    const identity = await generateDevice({ previous, former, allowUnsigned: !old?.key });
    await local.write(new Map([["device", identity]]));
    return identity;
  }

  async function createStandalonePerson(old?: DeviceRecord): Promise<DeviceRecord> {
    const next = random(32);
    const identity = await generateDevice({ allowUnsigned: !old?.key });
    await local.write(new Map<string, unknown>([["person", next], ["device", identity]]));
    return identity;
  }

  const stored = (await local.read(["device"])).get("device") as DeviceRecord | undefined;
  let current: DeviceRecord;
  if (!stored || !canResumeDevice(stored)) {
    const former = stored?.retired && stored.key ? [{ id: stored.id, key: stored.key }] : formerOf(stored, "lost");
    const fresh = await generateDevice({ former, allowUnsigned: !stored?.key });
    await local.write(new Map([["device", fresh]]));
    current = fresh;
  } else {
    current = stored;
  }

  let state: "ready" | "leaving" | "changing" | "blocked" = "ready";
  return {
    get id() { return current.id; },
    get key() { return current.key; },
    get previous() { return current.previous; },
    get former() { return current.former; },
    get others() { return area?.others; },
    async sign(purpose, line) {
      if (!purpose || /[\r\n]/.test(purpose)) throw new Error("Invalid signing purpose");
      const { key, privateKey } = current;
      const allowed = state === "ready" || (state === "leaving" && purpose === "log");
      if (!allowed || !key || !privateKey) throw new Error("This device cannot sign");
      const signature = await crypto.subtle.sign("Ed25519", privateKey, utf8.encode("orbit/" + purpose + "/1\n" + line));
      const stillAllowed = state === "ready" || (state === "leaving" && purpose === "log");
      if (!stillAllowed || current.key !== key) throw new Error("This device has changed");
      return { key, line, signature: base64(signature) };
    },
    async renew(why) {
      if (state === "leaving" || state === "changing") throw new Error("This device is already changing");
      state = "leaving";
      try {
        if (why !== "copied" && why !== "team") await area?.beforeChange?.(why);
        state = "changing";
        if (why === "person" || typeof why === "object") {
          if (area) {
            const target = why === "person" ? { kind: "new" as const } : { kind: "existing" as const, id: why.person };
            const changed = await changePerson(area.root, target, {
              now: area.now?.(),
              outgoingName: area.outgoingName?.(),
            });
            current = changed.device;
            area.onRoster?.(changed.roster);
          } else {
            if (typeof why === "object") throw new Error("This device has no person list");
            current = await createStandalonePerson(current);
          }
        } else {
          current = await createSamePerson(why, current);
        }
        await renewed?.(current.id, why);
        state = "ready";
      } catch (error) {
        state = "blocked";
        throw error;
      }
    },
  };
}

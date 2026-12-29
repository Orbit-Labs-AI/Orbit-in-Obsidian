import { receiptLine } from "../../contracts/git-backup.ts";
import { profilePrefix, type Keys } from "../../kernel/index.ts";
import type { Local } from "./local.ts";

const utf8 = new TextEncoder();
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
const base64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

export const random = (length: number) => hex(crypto.getRandomValues(new Uint8Array(Math.ceil(length / 2)))).slice(0, length);
export const hash = async (text: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(text))));

export async function person(local: Local, name: unknown, language: "en" | "zh") {
  const saved = (await local.read(["person"])).get("person");
  const id = typeof saved === "string" ? saved : random(32);
  if (saved === undefined) await local.write(new Map([["person", id]]));
  else if (id !== saved) throw new Error("Invalid local person");
  return { id, name: (typeof name === "string" && name.trim()) || (language === "zh" ? "我" : "Me") };
}

interface Identity {
  readonly id: string;
  readonly key: string | null;
  readonly privateKey?: CryptoKey;
  readonly previous?: string;
}

export interface ThisDevice {
  readonly id: string;
  readonly key: string | null;
  readonly previous?: string | undefined;
  sign(purpose: string, line: string): Promise<{ line: string; key: string; signature: string }>;
  renew(why: "team" | "removed" | "copied" | "person"): Promise<void>;
}

export function backupProof(remote: () => string | null, device: ThisDevice) {
  const scope = async () => {
    const id = remote();
    return id ? hash("orbit/obsidian-sync-vault/1\n" + id) : null;
  };
  return {
    scope,
    async sign(line: string) {
      const { vault, commit, at, partial } = receiptLine.check(JSON.parse(line), "receipt");
      if (line !== JSON.stringify({ vault, commit, at, partial }) || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) {
        throw new Error("Invalid backup receipt");
      }
      return device.key && vault === await scope() ? device.sign("git-backup", line) : null;
    },
  };
}

export function logKeys(device: ThisDevice, person?: string): Keys | undefined {
  const id = device.key, prefix = "orbit/log/1\n";
  if (!id || !person) return;
  const decode = (value: string) => Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), ch => ch.charCodeAt(0));
  return {
    id,
    async sign(text) {
      if (!text.startsWith(prefix) || device.key !== id) throw new Error("Wrong log signing context");
      return (await device.sign("log", text.slice(prefix.length))).signature;
    },
    async check(text, { seal, sig }, act) {
      if (seal !== id || device.key !== id || act.device !== device.id || act.by.person !== person || !/^[\w-]{86}$/.test(sig)) return false;
      const key = await crypto.subtle.importKey("raw", decode(id), "Ed25519", false, ["verify"]);
      return crypto.subtle.verify("Ed25519", key, decode(sig), utf8.encode(text));
    },
  };
}

type Renewal = Parameters<ThisDevice["renew"]>[0];

interface Area { readonly root: Local; readonly account: { readonly prefix: string } }

export async function device(local: Local, renewed?: (id: string, why: Renewal) => Promise<void>, area?: Area): Promise<ThisDevice> {
  async function create(why?: Renewal, old?: Identity): Promise<Identity> {
    const id = random(32), put = new Map<string, unknown>();
    const previous = why === "removed" ? old?.key : undefined;
    const next = why === "person" ? random(32) : undefined;
    if (next) put.set("person", next);
    async function keep(identity: Identity) {
      if (area && next) {
        put.set(area.account.prefix + "device", null);
        await area.root.write(put.set(profilePrefix(next) + "device", identity));
      } else await local.write(put.set("device", identity));
      return identity;
    }
    try {
      const pair = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
      const key = base64(await crypto.subtle.exportKey("raw", pair.publicKey));
      return await keep({ id, key, privateKey: pair.privateKey, ...(previous && { previous }) });
    } catch (error) {
      if (old?.key || !(error instanceof DOMException && ["NotSupportedError", "DataCloneError"].includes(error.name))) throw error;
      return keep({ id, key: null });
    }
  }

  let current = (await local.read(["device"])).get("device") as Identity | undefined ?? await create();
  let state: "ready" | "changing" | "blocked" = "ready";
  return {
    get id() { return current.id; },
    get key() { return current.key; },
    get previous() { return current.previous; },
    async sign(purpose, line) {
      if (!purpose || /[\r\n]/.test(purpose)) throw new Error("Invalid signing purpose");
      const { key, privateKey } = current;
      if (state !== "ready" || !key || !privateKey) throw new Error("This device cannot sign");
      const signature = await crypto.subtle.sign("Ed25519", privateKey, utf8.encode("orbit/" + purpose + "/1\n" + line));
      if (state !== "ready" || current.key !== key) throw new Error("This device has changed");
      return { key, line, signature: base64(signature) };
    },
    async renew(why) {
      if (state === "changing") throw new Error("This device is already changing");
      state = "changing";
      try {
        current = await create(why, current);
        await renewed?.(current.id, why);
        state = "ready";
      } catch (error) {
        state = "blocked";
        throw error;
      }
    },
  };
}

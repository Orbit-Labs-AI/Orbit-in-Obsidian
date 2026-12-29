import type { App } from "obsidian";
import { Refusal, type Provider } from "../../kernel/index.ts";
import type { BorrowedReport, SecretDeleteApi } from "../borrowed.ts";
import type { Secrets } from "../../contracts/services.ts";

const PREFIX = "v1:";
const utf8 = new TextEncoder();

export interface SecretBackend {
  getSecret(id: string): string | null;
  setSecret(id: string, secret: string): void;
}

function secretError(): Refusal {
  return new Refusal("failed", {
    en: "Could not access secure key storage.",
    zh: "无法访问安全密钥存储。",
  });
}

function validateName(name: string): string {
  if (typeof name !== "string" || !name.trim() || name.length > 128 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new Refusal("invalid", {
      en: "Invalid secret name.",
      zh: "无效的密钥名称。",
    });
  }
  return name;
}

export async function secretId(name: string): Promise<string> {
  validateName(name);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode("orbit/secret/1\n" + name)));
  const hex = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  return "orbit-" + hex.slice(0, 56);
}

export function createSecrets(backend: SecretBackend, deleter?: SecretDeleteApi): Secrets & Exclude<Provider<Secrets>, Secrets> {
  const located = async (name: string, life?: AbortSignal) => {
    const id = await secretId(name);
    if (life?.aborted) throw new Refusal("off", { en: "This part of Orbit is no longer running.", zh: "Orbit 的这一部分已停止运行。" });
    return id;
  };
  const bound = (life?: AbortSignal): Secrets => ({
    async get(name) {
      const id = await located(name, life);
      let raw: string | null;
      try {
        raw = backend.getSecret(id);
      } catch {
        throw secretError();
      }
      if (raw === null || raw === "") return undefined;
      return raw.startsWith(PREFIX) ? raw.slice(PREFIX.length) : raw;
    },
    async set(name, value) {
      const id = await located(name, life);
      try {
        if (value === null) {
          if (deleter) deleter.deleteSecret(id);
          else backend.setSecret(id, "");
          return;
        }
        backend.setSecret(id, PREFIX + value);
      } catch {
        throw secretError();
      }
    },
  });
  return { ...bound(), for: ({ signal }) => bound(signal) };
}

export function oldGitHubKey(backend: Pick<SecretBackend, "getSecret">) {
  return {
    async get(id: string) {
      if (!/^orbit-projects-github-[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(id)) throw new Refusal("invalid", "Invalid GitHub login.");
      try { return backend.getSecret(id) || null; }
      catch { throw secretError(); }
    },
  };
}

export function createObsidianSecrets(app: App, borrowed: BorrowedReport): { service: ReturnType<typeof createSecrets>; old: ReturnType<typeof oldGitHubKey> } | undefined {
  let storage: Partial<SecretBackend> | undefined;
  try {
    storage = app.secretStorage;
    if (typeof storage?.getSecret !== "function" || typeof storage.setSecret !== "function") return undefined;
  } catch {
    return undefined;
  }
  const service = createSecrets(
    {
      getSecret: id => storage.getSecret!(id),
      setSecret: (id, secret) => storage.setSecret!(id, secret),
    },
    {
      deleteSecret(id) {
        const removed = borrowed.read("secretStorageDelete", api => {
          api.deleteSecret(id);
          return true;
        });
        if (!removed) storage.setSecret!(id, "");
      },
    },
  );
  return { service, old: oldGitHubKey({ getSecret: id => storage.getSecret!(id) }) };
}

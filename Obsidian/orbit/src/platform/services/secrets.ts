import type { App } from "obsidian";
import { Refusal } from "../../kernel/index.ts";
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

export function createSecrets(backend: SecretBackend, deleter?: SecretDeleteApi): Secrets {
  return {
    async get(name) {
      const id = await secretId(name);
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
      const id = await secretId(name);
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
  };
}

export function createObsidianSecrets(app: App, borrowed: BorrowedReport): Secrets | undefined {
  let storage: Partial<SecretBackend> | undefined;
  try {
    storage = app.secretStorage;
    if (typeof storage?.getSecret !== "function" || typeof storage.setSecret !== "function") return undefined;
  } catch {
    return undefined;
  }
  return createSecrets(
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
}

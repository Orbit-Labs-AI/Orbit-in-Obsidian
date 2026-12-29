import { secrets } from "../../../contracts/services.ts";
import {
  accesses, createAccess, deleteAccess, limits, markAccess, viewAccess,
} from "../../../contracts/tool.ts";
import { digest, Refusal, type Context, type Eye, type Key, type Of, type Rec, type Tx } from "../../../kernel/index.ts";
import { buildProgramCommand } from "../view/programs.ts";

export type AccessRow = Rec<typeof accesses>;
export type AccessKey = Key<"access">;

const SECRET_PREFIX = "tool.access:";
const DEFAULT_PORT = 41_920;

function randomSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function secretProof(secret: string): string {
  return digest(`orbit-tool-access:${secret}`);
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export interface AccessHooks {
  getPort(): number | null;
  ensureOpen(): Promise<number | null>;
  onCreated(access: AccessKey): void;
  onDeleted(access: AccessKey): void;
}

export function createAccessOperations(context: Context, hooks: AccessHooks) {
  const marking = new Set<string>();
  const pendingSecrets = new Map<string, string>();
  const secretNameOf = (access: AccessKey) => `${SECRET_PREFIX}${context.device}:${access}`;

  return {
    isMarking: (access: string) => marking.has(access),
    async recordUse(access: AccessKey): Promise<void> {
      const row = context.own.get(accesses, access);
      if (!row) return;
      const now = context.now();
      if (row.used && now - Date.parse(row.used) < 3_600_000) return;
      if (marking.has(access)) return;
      marking.add(access);
      try {
        await context.own.call(markAccess, { access, at: new Date(now).toISOString() }, { expect: row.$.revision });
      } catch {
        return;
      } finally {
        marking.delete(access);
      }
    },
    operations: {
      createAccess: {
        async look(input: Of<typeof createAccess.input>, eye: Eye) {
          const all = [...eye.all(accesses)];
          if (all.length >= limits.accesses) throw new Refusal("too-many", createAccess.refuses["too-many"]);
          const agent = input.agent.trim();
          if (all.some(row => row.agent.toLowerCase() === agent.toLowerCase())) {
            throw new Refusal("taken", createAccess.refuses.taken);
          }
          const secret = randomSecret();
          const proof = secretProof(secret);
          const port = (await hooks.ensureOpen()) ?? hooks.getPort() ?? DEFAULT_PORT;
          const access = `access:${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}` as AccessKey;
          await context.use(secrets).set(secretNameOf(access), secret);
          pendingSecrets.set(access, secret);
          return { access, agent, name: input.name.trim(), proof, port };
        },
        do(tx: Tx, _input: Of<typeof createAccess.input>, prepared: { readonly access: AccessKey; readonly agent: string; readonly name: string; readonly proof: string; readonly port: number }) {
          const all = [...tx.all(accesses)];
          if (all.length >= limits.accesses) throw new Refusal("too-many", createAccess.refuses["too-many"]);
          if (all.some(row => row.agent.toLowerCase() === prepared.agent.toLowerCase())) {
            throw new Refusal("taken", createAccess.refuses.taken);
          }
          tx.create(accesses, {
            agent: prepared.agent,
            name: prepared.name,
            proof: prepared.proof,
            port: prepared.port,
          }, { key: prepared.access });
          tx.onSaved(() => {
            pendingSecrets.delete(prepared.access);
            hooks.onCreated(prepared.access);
          });
          return { access: prepared.access };
        },
      },
      viewAccess: async ({ access }: Of<typeof viewAccess.input>, eye: Eye) => {
        const row = eye.get(accesses, access);
        if (!row) throw new Refusal("missing", { zh: "找不到这个程序", en: "This program isn’t connected" });
        const secret = pendingSecrets.get(access) ?? await context.use(secrets).get(secretNameOf(access));
        if (!secret) throw new Refusal("missing", { zh: "找不到这个程序的密钥，请重新连接", en: "The key for this program is missing; reconnect it" });
        const port = hooks.getPort() ?? row.port;
        const url = `http://127.0.0.1:${port}/mcp`;
        const line = buildProgramCommand(row.agent, url, secret);
        return { url, secret, line };
      },
      deleteAccess: {
        async look({ access }: Of<typeof deleteAccess.input>, eye: Eye) {
          const row = eye.get(accesses, access);
          if (!row) throw new Refusal("missing", { zh: "找不到这个程序", en: "This program isn’t connected" });
          return { access };
        },
        do(tx: Tx, { access }: Of<typeof deleteAccess.input>) {
          tx.delete(accesses, access);
          tx.onSaved(() => {
            pendingSecrets.delete(access);
            void context.use(secrets).set(secretNameOf(access), null).catch(() => {});
            hooks.onDeleted(access);
          });
        },
      },
      markAccess: (tx: Tx, { access, at }: Of<typeof markAccess.input>) => {
        if (tx.by.agent || !marking.has(access)) throw new Refusal("not-allowed", markAccess.refuses["not-allowed"]);
        const row = tx.get(accesses, access);
        if (!row) return;
        tx.change(accesses, access, { used: at });
      },
    },
  };
}

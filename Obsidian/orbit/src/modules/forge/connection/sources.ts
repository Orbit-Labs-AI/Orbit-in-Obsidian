import { gitHubSignIn, type Processes } from "../../../contracts/services.ts";
import type { Context } from "../../../kernel/index.ts";
import { defaultBase, normalizeBase } from "./host.ts";

export type Tool = "gh" | "git";
export type Method = "token" | Tool;
export const validToken = (token: unknown): token is string => typeof token === "string" && /^[\x21-\x7e]{8,1024}$/.test(token);

export async function probe(service: Processes, work: Context["work"], source: Tool, login: string, signal: AbortSignal): Promise<string | undefined> {
  const deadline = new AbortController(), key = "github-source-" + crypto.randomUUID();
  work.after(3000, key, async () => { deadline.abort(); });
  try {
    const { code, out } = await work.run({ signal: AbortSignal.any([signal, deadline.signal]), lane: "now" }, caller => service.run(
      gitHubSignIn(source, login, service.windows), caller.signal));
    if (code || out.byteLength > 16_384) return;
    const output = new TextDecoder().decode(out);
    const token = (source === "gh" ? output : /^password=([^\r\n]+)$/m.exec(output)?.[1])?.trim();
    return validToken(token) ? token : undefined;
  } catch {
    signal.throwIfAborted();
    return undefined;
  } finally { work.forget(key); }
}

export function previous(value: string | null | undefined, base: string) {
  if (!value || value.length > 4096) return;
  let stored: unknown;
  try { stored = JSON.parse(value); } catch { return; }
  if (!stored || typeof stored !== "object" || !("token" in stored) || !validToken(stored.token)) return;
  if (!("base" in stored) || typeof stored.base !== "string" || normalizeBase(stored.base) !== base) return;
  return stored.token;
}

export function toolsFor(source: Method | "auto", base: string): Tool[] {
  return base !== defaultBase || source === "token" ? [] : source === "auto" ? ["gh", "git"] : [source];
}

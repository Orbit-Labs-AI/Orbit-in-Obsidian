import type { Processes } from "../../../contracts/services.ts";
import type { Context } from "../../../kernel/index.ts";
import { defaultBase, normalizeBase } from "./host.ts";

export type Tool = "gh" | "git";
export type Method = "token" | Tool;
export const validLogin = (login: string) => /^[a-z0-9][a-z0-9-]{0,38}$/i.test(login);
export const validToken = (token: unknown): token is string => typeof token === "string" && /^[\x21-\x7e]{8,1024}$/.test(token);
export async function probe(service: Processes, work: Context["work"], source: Tool, login: string, signal: AbortSignal, serial = 0): Promise<string | undefined> {
  const program = source + (service.windows ? ".exe" : ""), user = validLogin(login) ? login : "";
  const deadline = new AbortController(), key = "github-source-" + source + "-" + serial;
  work.after(3000, key, async () => { deadline.abort(); });
  try {
    const { code, out } = await work.run({ signal: AbortSignal.any([signal, deadline.signal]), lane: "now" }, caller => service.run(
      source === "gh" ? {
        program, args: ["auth", "token", "--hostname", "github.com", ...user ? ["--user", user] : []],
        env: { GH_PROMPT_DISABLED: "1", NO_COLOR: "1" },
      } : {
        program, args: ["credential", "fill"],
        env: { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "" },
        input: "protocol=https\nhost=github.com\n" + (user ? "username=" + user + "\n" : "") + "\n",
      }, caller.signal));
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

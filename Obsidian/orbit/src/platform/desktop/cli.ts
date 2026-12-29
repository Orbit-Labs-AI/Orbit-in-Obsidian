import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, relative } from "node:path";
import { promisify } from "node:util";
import { commandLine, type CommandQuery, type CommandReply } from "../../contracts/platform.ts";
import type { OutsideRequest } from "../../contracts/tool.ts";
import type { Clock } from "../../kernel/index.ts";
import { openStage, stage } from "./command-files.ts";

interface Host {
  readonly vault: string;
  readonly temp?: string;
  readonly clock: Pick<Clock, "now" | "wait">;
  readonly signal: AbortSignal;
  take(request: OutsideRequest, session: string, signal: AbortSignal): Promise<CommandReply>;
}

function query(params: Readonly<Record<string, string>>): CommandQuery | null {
  const keys = Object.keys(params);
  if (keys.length !== 1) return null;
  if (keys[0] === "request" && params.request) return { request: params.request };
  if (keys[0] === "became" && params.became) return { became: params.became };
  return null;
}

export async function handleCommand(params: Readonly<Record<string, string>>, host: Host): Promise<string> {
  const item = query(params), { clock, signal } = host;
  if (!item || signal.aborted || !isAbsolute(host.vault)) return commandLine.declined;
  const ticket = "became" in item ? item.became : item.request;
  let began = false;
  try {
    const vault = await realpath(host.vault);
    const files = await openStage(host.temp ?? tmpdir(), vault, ticket);
    const { deadline, request } = files.command;
    const expires = deadline + commandLine.lateMs;
    if (clock.now() >= expires || deadline > clock.now() + commandLine.waitMs) return commandLine.declined;
    if ("became" in item || !await files.claim()) return await files.reply() ? commandLine.ready : commandLine.pending;
    if (await realpath(host.vault) !== vault || signal.aborted || clock.now() >= deadline) return commandLine.declined;

    const finished = new AbortController(), timeout = new AbortController();
    const stopped = AbortSignal.any([signal, finished.signal]);
    const until = AbortSignal.any([signal, timeout.signal]);
    void clock.wait(deadline - clock.now(), stopped).then(() => { if (!stopped.aborted) timeout.abort(); });
    const expired = clock.wait(expires - clock.now(), signal).then(async () => {
      if (!signal.aborted) await files.remove();
      return null;
    });
    try {
      began = true;
      const reply = await Promise.race([host.take(request, ticket.slice(0, 32), until), expired]);
      if (!reply || signal.aborted || clock.now() >= expires) return commandLine.pending;
      await files.publish(reply);
      return commandLine.ready;
    } finally { finished.abort(); }
  } catch { return began ? commandLine.pending : commandLine.declined; }
}

const run = promisify(execFile);
async function execute(args: string[], timeout: number) {
  const { stdout } = await run("obsidian", args, { timeout, maxBuffer: commandLine.maxBytes, windowsHide: true });
  return stdout;
}

type Options = {
  readonly argv: readonly string[];
  readonly temp?: string;
  readonly now?: () => number;
  readonly execute?: (args: string[], timeout: number) => Promise<string>;
};

const invalid = (error: string): CommandReply => ({ ok: false, code: "invalid", error });
const unknown = (became: string, until: number): CommandReply => ({
  ok: false, code: "unknown-outcome", error: commandLine.unknown.en, detail: { became, until },
});

export async function runAgentBridge({ argv, temp = tmpdir(), now = Date.now, execute: invoke = execute }: Options): Promise<CommandReply> {
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]!, value = argv[i + 1];
    if (!["--vault", "--path", "--input", "--became", "--mode"].includes(key) || !value || flags.has(key)) return invalid("Check the arguments with --help.");
    flags.set(key, value);
  }
  const name = flags.get("--vault"), path = flags.get("--path"), input = flags.get("--input"), became = flags.get("--became");
  if (!name || /[\x00-\x1f\x7f]/.test(name) || !path || !isAbsolute(path) || !!input === !!became
    || !["auto", "personal", "collab"].includes(flags.get("--mode") ?? "auto")) return invalid("Check the arguments with --help.");

  let ticket: string, vault: string;
  try {
    vault = await realpath(path);
    ticket = input ? await stage(temp, vault, input, now) : became!;
  } catch { return invalid("Provide an absolute vault path and a UTF-8 JSON operation of at most 1 MiB."); }

  let files: Awaited<ReturnType<typeof openStage>>;
  try { files = await openStage(temp, vault, ticket); }
  catch { return invalid("This request is unavailable for this vault."); }
  const expires = files.command.deadline + commandLine.lateMs;
  const discard = async (answer: CommandReply) => {
    try { await files.remove(); }
    catch { return invalid("The private request folder changed. Check the result in Obsidian."); }
    return answer;
  };
  if (now() >= expires) return discard(unknown(ticket, expires));
  const target = "vault=" + name;
  try {
    const info = await invoke([target, "vault", "info=path"], 15_000);
    const paths = info.split(/\r?\n/).filter(line => isAbsolute(line));
    if (paths.length !== 1 || relative(vault, await realpath(paths[0]!)) !== "") throw new Error("Wrong vault");
  } catch {
    const refused = invalid("The registered vault does not match --path or the Obsidian CLI did not answer.");
    return input ? discard(refused) : refused;
  }

  const left = (became ? expires : files.command.deadline) - now();
  if (left <= 0) return input ? discard(invalid("This request expired before it was sent.")) : unknown(ticket, expires);
  const ref: CommandQuery = became ? { became: ticket } : { request: ticket };
  try {
    const status = await invoke([target, commandLine.id, Object.keys(ref)[0] + "=" + ticket], left);
    if (status.trim() === commandLine.declined) return became ? unknown(ticket, expires) : discard(invalid("Obsidian refused the private request."));
    const result = await files.reply();
    if (result && now() < expires) return discard(result);
  } catch { return unknown(ticket, expires); }
  return unknown(ticket, expires);
}

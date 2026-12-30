import { constants } from "node:fs";
import { access, lstat, mkdir, open, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { privateFolders } from "../../../shared/orbit-root.ts";
import type { Host } from "../../../kernel/index.ts";
import { replaceFile } from "../replace-file.ts";

export type PrivateFolderState = Awaited<ReturnType<NonNullable<NonNullable<Host["privacy"]>["git"]>>>;

interface Git {
  text(args: string[], options: { ok?: number[]; signal?: AbortSignal; timeout: number }): Promise<string>;
}

export interface PrivateFolderSession {
  prove(signal?: AbortSignal): Promise<PrivateFolderState>;
  history(signal?: AbortSignal): Promise<"excluded" | "tracked" | "history">;
  common(signal?: AbortSignal): Promise<string>;
  prefix(signal?: AbortSignal): Promise<string>;
  close?(): Promise<void>;
}

export interface PrivateExcludeWrite {
  readonly file: string;
  readonly before: Buffer | null;
  readonly after: Buffer;
}

export interface PrivateExcludeHooks {
  onWritten?(write: PrivateExcludeWrite): void | Promise<void>;
  onProven?(write: PrivateExcludeWrite): void | Promise<void>;
}

const EXCLUDE_BEGIN = "# BEGIN Orbit private folders (managed by Orbit on this device)";
const EXCLUDE_END = "# END Orbit private folders";
const BEGIN_BYTES = Buffer.from(EXCLUDE_BEGIN, "utf8");
const END_BYTES = Buffer.from(EXCLUDE_END, "utf8");
const CRLF = Buffer.from("\r\n");
const MAX_EXCLUDE_BYTES = 1_048_576;

const runOptions = (signal?: AbortSignal) => ({ ...(signal && { signal }), timeout: 5_000 });
const escapeGitPattern = (prefix: string) => prefix.replace(/[\\*?[\]!#]/g, "\\$&");

async function privateFoldersExcluded(git: Git, signal?: AbortSignal): Promise<boolean> {
  const options = runOptions(signal);
  let prefix: string | undefined;
  for (const folder of privateFolders) {
    const rule = await git.text(["check-ignore", "--verbose", "--no-index", "--", folder], { ...options, ok: [0, 1] });
    const [source, matched] = rule.split("\t");
    if (!source || matched !== folder) return false;
    const pattern = source.slice(source.lastIndexOf(":") + 1).replace(/^\/|\/$/g, "");
    const name = folder.slice(0, -1);
    if (pattern !== "private" && pattern !== name) {
      prefix ??= await git.text(["rev-parse", "--show-prefix"], options);
      if (!prefix || pattern !== prefix + name) return false;
    }
  }
  return true;
}

export async function provePrivateFolderHistory(git: Git, signal?: AbortSignal): Promise<"excluded" | "tracked" | "history"> {
  const options = runOptions(signal);
  const paths = privateFolders.map(folder => ":(icase,literal)" + folder.slice(0, -1));
  if (await git.text(["ls-files", "--cached", "--", ...paths], options)) return "tracked";
  if (await git.text(["rev-parse", "--is-shallow-repository"], options) !== "false") return "history";
  if (await git.text(["rev-list", "--all", "--reflog", "--full-history", "--max-count=1", "--", ...paths], options)) return "history";
  return "excluded";
}

export async function provePrivateFolder(git: Git, signal?: AbortSignal): Promise<PrivateFolderState> {
  if (!await privateFoldersExcluded(git, signal)) return "missing";
  return provePrivateFolderHistory(git, signal);
}

export function gitPrivateSession(git: Git): PrivateFolderSession {
  return {
    prove: signal => provePrivateFolder(git, signal),
    history: signal => provePrivateFolderHistory(git, signal),
    common: signal => git.text(["rev-parse", "--path-format=absolute", "--git-common-dir"], runOptions(signal)),
    prefix: signal => git.text(["rev-parse", "--show-prefix"], runOptions(signal)),
  };
}

interface Line {
  readonly start: number;
  readonly raw: Buffer;
}

function scanLines(bytes: Buffer): Line[] {
  const lines: Line[] = [];
  let start = 0;
  while (start < bytes.length) {
    const nl = bytes.indexOf(0x0a, start);
    const lineEnd = nl < 0 ? bytes.length : nl;
    const trimmedEnd = lineEnd > start && bytes[lineEnd - 1] === 0x0d ? lineEnd - 1 : lineEnd;
    lines.push({ start, raw: bytes.subarray(start, trimmedEnd) });
    if (nl < 0) break;
    start = nl + 1;
  }
  return lines;
}

function mergeExcludeBlock(before: Buffer | null, rules: readonly string[]): Buffer | null | "malformed" {
  if (!before || before.length === 0) {
    return Buffer.from([EXCLUDE_BEGIN, ...rules, EXCLUDE_END].join("\n") + "\n", "utf8");
  }
  const eol = before.includes(CRLF) ? "\r\n" : "\n";
  const lines = scanLines(before);
  const begins: number[] = [];
  const ends: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!.raw;
    if (raw.equals(BEGIN_BYTES)) begins.push(i);
    if (raw.equals(END_BYTES)) ends.push(i);
  }
  if (begins.length === 0 && ends.length === 0) {
    const lead = before[before.length - 1] === 0x0a ? "" : eol;
    return Buffer.concat([before, Buffer.from(lead + [EXCLUDE_BEGIN, ...rules, EXCLUDE_END].join(eol) + eol, "utf8")]);
  }
  if (begins.length !== 1 || ends.length !== 1 || begins[0]! >= ends[0]!) return "malformed";
  const inside = new Set(lines.slice(begins[0]! + 1, ends[0]!).map(line => line.raw.toString("utf8")));
  const missing = rules.filter(rule => !inside.has(rule));
  if (missing.length === 0) return null;
  const at = lines[ends[0]!]!.start;
  return Buffer.concat([before.subarray(0, at), Buffer.from(missing.join(eol) + eol, "utf8"), before.subarray(at)]);
}

const exists = (file: string) => lstat(file).catch((error: NodeJS.ErrnoException) => {
  if (error.code === "ENOENT") return null;
  throw error;
});

async function isRealDir(dir: string): Promise<boolean> {
  const entry = await exists(dir);
  return !!entry && entry.isDirectory() && await realpath(dir) === dir;
}

async function readOrdinaryExclude(infoDir: string, file: string): Promise<Buffer | null | "unsafe"> {
  if (!await isRealDir(infoDir)) return "unsafe";
  const entry = await exists(file);
  if (!entry) return null;
  if (!entry.isFile() || entry.nlink !== 1 || entry.size > MAX_EXCLUDE_BYTES || await realpath(file) !== file) return "unsafe";
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const actual = await handle.stat();
    if (!actual.isFile() || actual.nlink !== 1 || actual.dev !== entry.dev || actual.ino !== entry.ino || actual.size > MAX_EXCLUDE_BYTES) {
      return "unsafe";
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

async function addPrivateExclude(
  commonDir: string,
  prefix: string,
  signal?: AbortSignal,
): Promise<{ readonly status: "written"; readonly write: PrivateExcludeWrite } | { readonly status: "unchanged" | "failed" }> {
  if (/[\r\n\0]/.test(prefix)) return { status: "failed" };
  try {
    signal?.throwIfAborted();
    const common = await realpath(commonDir);
    if (!await isRealDir(common)) return { status: "failed" };
    const infoDir = join(common, "info");
    const existingInfo = await exists(infoDir);
    if (!existingInfo) {
      if (await realpath(common) !== common) return { status: "failed" };
      await mkdir(infoDir).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
      });
    }
    if (!await isRealDir(infoDir)) return { status: "failed" };
    const excludeFile = join(infoDir, "exclude");
    const before = await readOrdinaryExclude(infoDir, excludeFile);
    if (before === "unsafe") return { status: "failed" };
    const cleanPrefix = prefix.replace(/^\/+/, "");
    const normalizedPrefix = cleanPrefix && !cleanPrefix.endsWith("/") ? cleanPrefix + "/" : cleanPrefix;
    const escaped = normalizedPrefix ? escapeGitPattern(normalizedPrefix) : "";
    const rules = privateFolders.map(folder => "/" + escaped + folder);
    const next = mergeExcludeBlock(before, rules);
    if (next === null) return { status: "unchanged" };
    if (next === "malformed") return { status: "failed" };
    if (before !== null) await access(excludeFile, constants.W_OK);
    await replaceFile(excludeFile, next, undefined, {
      ...(signal && { signal }),
      async check(target) {
        if (!await isRealDir(infoDir) || dirname(target) !== infoDir) throw new Error("Unsafe info/exclude location");
        const entry = await exists(target);
        if (!entry) {
          if (target === excludeFile && before === null) return;
          throw new Error("Exclude file disappeared");
        }
        if (!entry.isFile() || entry.nlink !== 1 || entry.size > MAX_EXCLUDE_BYTES || await realpath(target) !== target) {
          throw new Error("Unsafe info/exclude file");
        }
      },
      async beforeCommit() {
        const current = await readOrdinaryExclude(infoDir, excludeFile);
        if (current === "unsafe") throw new Error("Unsafe info/exclude file");
        if (before === null ? current !== null : current === null || Buffer.compare(current, before) !== 0) {
          throw new Error("info/exclude changed before commit");
        }
      },
    });
    return { status: "written", write: { file: excludeFile, before, after: next } };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { status: "failed" };
  }
}

export async function ensurePrivateFolder(
  openSession: (signal?: AbortSignal) => Promise<PrivateFolderSession>,
  signal?: AbortSignal,
  hooks?: PrivateExcludeHooks,
): Promise<PrivateFolderState> {
  let common: string;
  let prefix: string;
  const first = await openSession(signal);
  try {
    const initial = await first.prove(signal);
    if (initial !== "missing") return initial;
    const history = await first.history(signal);
    if (history !== "excluded") return history;
    common = await first.common(signal);
    prefix = await first.prefix(signal);
  } finally {
    await first.close?.();
  }
  signal?.throwIfAborted();
  const updated = await addPrivateExclude(common, prefix, signal);
  if (updated.status !== "written") return "missing";
  await hooks?.onWritten?.(updated.write);
  const second = await openSession(signal);
  let result: PrivateFolderState;
  try {
    result = await second.prove(signal);
  } finally {
    await second.close?.();
  }
  if (result === "excluded") await hooks?.onProven?.(updated.write);
  return result;
}

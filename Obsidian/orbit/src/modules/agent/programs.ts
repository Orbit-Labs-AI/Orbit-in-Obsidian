import {
  crewCannot, crewLimits, crewRefusals, FORBIDDEN_FLAGS, programKinds,
  type ProgramBound, type ProgramKind, type ProgramModel, type ProgramProtocol, type ProgramSummary,
} from "../../contracts/crew.ts";
import type { Processes } from "../../contracts/services.ts";
import { Refusal, type Words } from "../../kernel/index.ts";

export interface ProgramSpec {
  readonly kind: ProgramKind;
  readonly agent: string;
  readonly name: Words;
  readonly binary: string;
  readonly protocol: ProgramProtocol;
  readonly bounds: ProgramBound;
  readonly bounded: boolean;
  readonly defaultModel: string;
  readonly levels: readonly string[];
  readonly fallbackModels: readonly ProgramModel[];
}

export const PROGRAM_SPECS: Readonly<Record<ProgramKind, ProgramSpec>> = {
  claude: {
    kind: "claude",
    agent: "claude",
    name: programKinds.claude,
    binary: "claude",
    protocol: "once",
    bounds: "read-only",
    bounded: true,
    defaultModel: "default",
    levels: ["low", "medium", "high", "xhigh", "max"],
    fallbackModels: [
      { model: "sonnet", name: "Claude Sonnet", levels: ["low", "medium", "high", "xhigh", "max"], blocked: null },
      { model: "opus", name: "Claude Opus", levels: ["low", "medium", "high", "xhigh", "max"], blocked: null },
      { model: "haiku", name: "Claude Haiku", levels: ["low", "medium", "high"], blocked: null },
    ],
  },
  codex: {
    kind: "codex",
    agent: "codex",
    name: programKinds.codex,
    binary: "codex",
    protocol: "once",
    bounds: "read-only",
    bounded: true,
    defaultModel: "default",
    levels: ["low", "medium", "high", "xhigh"],
    fallbackModels: [
      { model: "gpt-5.3-codex", name: "GPT-5.3 Codex", levels: ["low", "medium", "high", "xhigh"], blocked: null },
      { model: "gpt-5.4", name: "GPT-5.4", levels: ["low", "medium", "high", "xhigh"], blocked: null },
    ],
  },
  agy: {
    kind: "agy",
    agent: "agy",
    name: programKinds.agy,
    binary: "agy",
    protocol: "acp",
    bounds: "unbounded-own",
    bounded: false,
    defaultModel: "default",
    levels: ["none", "low", "medium", "high", "xhigh", "max"],
    fallbackModels: [
      { model: "gemini-4-neon", name: "Gemini Neon", levels: ["none", "low", "medium", "high", "xhigh", "max"], blocked: null },
    ],
  },
  pi: {
    kind: "pi",
    agent: "pi",
    name: programKinds.pi,
    binary: "pi",
    protocol: "rpc",
    bounds: "read-only",
    bounded: true,
    defaultModel: "default",
    levels: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
    fallbackModels: [
      { model: "default", name: "Pi default", levels: ["off", "minimal", "low", "medium", "high", "xhigh", "max"], blocked: null },
    ],
  },
};

export const ALL_PROGRAM_KINDS: readonly ProgramKind[] = ["claude", "codex", "agy", "pi"];

const PROBE_TIMEOUT_MS = 5_000;
const BASE_ENV_KEYS = new Set([
  "PATH", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME",
  "SystemRoot", "PATHEXT", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL", "TERM", "NO_COLOR",
]);
const FORBIDDEN_PAIR_VALUES: Readonly<Record<string, ReadonlySet<string>>> = {
  "--permission-mode": new Set(["bypassPermissions", "dontAsk"]),
  "--sandbox": new Set(["danger-full-access"]),
  "--approval-mode": new Set(["never", "auto-edit"]),
};
const WRAPPER_PATTERN = /\.(?:cmd|bat)$/i;

export function isWindowsWrapper(executable: string): boolean {
  return WRAPPER_PATTERN.test(executable.trim());
}

export function assertExecutableSafe(executable: string): void {
  const trimmed = executable.trim();
  if (!trimmed || /[\0\r\n]/.test(trimmed)) throw crewCannot("program-missing");
  if (isWindowsWrapper(trimmed)) throw crewCannot("wrapper-cmd");
}

export function assertSafeArgs(args: readonly string[]): void {
  for (let i = 0; i < args.length; i++) {
    const raw = args[i]!;
    const eq = raw.indexOf("=");
    const flag = eq === -1 ? raw : raw.slice(0, eq);
    if (FORBIDDEN_FLAGS.includes(flag)) throw crewCannot("forbidden-flag");
    const blocked = FORBIDDEN_PAIR_VALUES[flag];
    if (!blocked) continue;
    const value = eq === -1 ? args[i + 1] : raw.slice(eq + 1);
    if (value !== undefined && blocked.has(value)) throw crewCannot("forbidden-flag");
  }
}

export function safeChildEnv(
  base: Readonly<Record<string, string | undefined>>,
  extra?: Readonly<Record<string, string>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && BASE_ENV_KEYS.has(key)) out[key] = value;
  }
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (key.startsWith("PI_SESSION") || key === "MCP_POOL_HOME" || key === "CLAUDECODE" || key === "CODEX_THREAD_ID") continue;
      out[key] = value;
    }
  }
  return out;
}

const KIND_ALIASES: Readonly<Record<string, ProgramKind>> = {
  claude: "claude",
  "claude-code": "claude",
  codex: "codex",
  agy: "agy",
  antigravity: "agy",
  pi: "pi",
};

function basenameOf(raw: string): string {
  const normalized = raw.trim().replace(/\\/g, "/");
  const last = normalized.split("/").pop() ?? "";
  return last.replace(/\.(?:exe|cmd|bat|mjs|js|sh)$/i, "").toLowerCase();
}

export function parseProgramOverrides(entries: readonly string[]): Partial<Record<ProgramKind, string>> {
  const out: Partial<Record<ProgramKind, string>> = {};
  for (const raw of entries) {
    const line = raw.trim();
    if (!line) continue;
    const eq = line.indexOf("=");
    if (eq > 0 && eq < 20) {
      const alias = line.slice(0, eq).trim().toLowerCase();
      const target = line.slice(eq + 1).trim();
      const kind = KIND_ALIASES[alias];
      if (kind && target) {
        out[kind] = target;
        continue;
      }
    }
    const guessed = KIND_ALIASES[basenameOf(line)];
    if (guessed) out[guessed] = line;
  }
  return out;
}

export function parseVersionLine(raw: string): string | null {
  const line = raw.split(/\r?\n/).map(one => one.trim()).find(Boolean);
  if (!line) return null;
  const match = line.match(/\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?/);
  return (match ? match[0] : line).slice(0, 80);
}

export function parsePiModelList(raw: string, levels: readonly string[]): readonly ProgramModel[] {
  const seen = new Set<string>();
  const out: ProgramModel[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("provider") || line.startsWith("---") || line.startsWith("Available")) continue;
    const parts = line.split(/\s+/);
    const id = parts[0]?.includes("/") ? parts[0]! : parts.length >= 2 && !parts[1]!.startsWith("(") ? `${parts[0]}/${parts[1]}` : parts[0]!;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ model: id.slice(0, 200), name: id.slice(0, 120), levels: [...levels], blocked: null });
    if (out.length >= crewLimits.maxModels) break;
  }
  return out;
}

function withTimeout(signal: AbortSignal, ms: number): { readonly signal: AbortSignal; dispose(): void } {
  const timer = new AbortController();
  const id = setTimeout(() => timer.abort(), ms);
  const combined = AbortSignal.any([signal, timer.signal]);
  return { signal: combined, dispose: () => clearTimeout(id) };
}

export async function probeProgram(
  kind: ProgramKind,
  processes: Processes,
  overridePath: string | undefined,
  signal: AbortSignal,
  checkedAt: string,
): Promise<ProgramSummary> {
  const spec = PROGRAM_SPECS[kind];
  const executable = (overridePath ?? spec.binary).trim();
  const base = {
    kind,
    agent: spec.agent,
    name: spec.name.en,
    protocol: spec.protocol,
    bounds: spec.bounds,
    bounded: spec.bounded,
    checkedAt,
  };
  if (!executable) {
    return { ...base, status: "missing", executable: null, version: null, models: [], why: crewRefusals["program-missing"].en };
  }
  if (isWindowsWrapper(executable)) {
    return { ...base, status: "refused-wrapper", executable, version: null, models: [], why: crewRefusals["wrapper-cmd"].en };
  }
  const timed = withTimeout(signal, PROBE_TIMEOUT_MS);
  try {
    const result = await processes.run({ program: executable, args: ["--version"] }, timed.signal);
    const text = new TextDecoder().decode(result.out);
    const version = parseVersionLine(text) ?? parseVersionLine(result.err);
    if (result.code !== 0 || !version) {
      return { ...base, status: "failed", executable, version: null, models: [], why: (result.err.trim() || `exit ${result.code}`).slice(0, 400) };
    }
    let models: readonly ProgramModel[] = spec.fallbackModels;
    if (kind === "pi") {
      const listTimed = withTimeout(signal, PROBE_TIMEOUT_MS);
      try {
        const listed = await processes.run({ program: executable, args: ["--list-models"] }, listTimed.signal);
        if (listed.code === 0) {
          const parsed = parsePiModelList(new TextDecoder().decode(listed.out), spec.levels);
          if (parsed.length) models = parsed;
        }
      } catch {
      } finally {
        listTimed.dispose();
      }
    }
    return { ...base, status: "ready", executable, version, models: [...models], why: null };
  } catch (error) {
    const missing = error instanceof Refusal && error.code === "missing";
    return {
      ...base,
      status: missing ? "missing" : "failed",
      executable: missing ? null : executable,
      version: null,
      models: [],
      why: (error instanceof Error ? error.message : String(error)).slice(0, 400),
    };
  } finally {
    timed.dispose();
  }
}

export async function scanInstalledPrograms(
  processes: Processes,
  pathEntries: readonly string[],
  kinds: readonly ProgramKind[] | undefined,
  signal: AbortSignal,
  checkedAt: string,
): Promise<readonly ProgramSummary[]> {
  const overrides = parseProgramOverrides(pathEntries);
  const wanted = kinds?.length ? kinds : ALL_PROGRAM_KINDS;
  return Promise.all(wanted.map(kind => probeProgram(kind, processes, overrides[kind], signal, checkedAt)));
}

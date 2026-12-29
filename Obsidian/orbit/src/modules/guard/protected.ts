export interface ProtectionRuleSet {
  readonly paths: readonly string[];
  readonly allow: readonly string[];
  readonly topLevel: boolean;
  readonly gitHook: boolean;
  readonly unproven?: boolean;
  readonly privateFolder?: string;
}

export const PROTECTION_MAX_ENTRIES = 200;
export const PROTECTION_MAX_LENGTH = 200;

export const FALLBACK_PROTECTION: ProtectionRuleSet = Object.freeze({
  paths: Object.freeze([
    "AGENTS.md",
    "README.md",
    ".agents/",
    ".github/",
    ".gitignore",
    ".gitattributes",
    ".ignore",
    ".split-explorer",
    "guides/",
    "memory/",
    "templates/",
    "tools/",
  ]),
  allow: Object.freeze([
    "memory/members/{login}.md",
    "memory/members/{login}/",
    "memory/members/{person}.md",
    "memory/members/{person}/",
  ]),
  topLevel: false,
  gitHook: false,
  unproven: false,
  privateFolder: "",
});

const WINDOWS_TRAIL = /(?<![. ])[. ]+(?=\/|$)/g;

export function foldVaultPath(input: string): string {
  return input
    .replaceAll("\\", "/")
    .replace(/^\/+/, "")
    .replace(WINDOWS_TRAIL, "")
    .normalize("NFC")
    .toLowerCase();
}

export function validProtectionEntry(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > PROTECTION_MAX_LENGTH) return false;
  if (value.startsWith("/") || value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) return false;
  const trimmed = value.endsWith("/") ? value.slice(0, -1) : value;
  if (!trimmed) return false;
  return trimmed.split("/").every(part => Boolean(part) && part !== "." && part !== "..");
}

export function validateProtectionPatch(input: {
  readonly paths?: readonly string[];
  readonly allow?: readonly string[];
}): { readonly ok: true } | { readonly ok: false; readonly invalid: string } {
  for (const list of [input.paths, input.allow]) {
    if (!list) continue;
    if (list.length > PROTECTION_MAX_ENTRIES) return { ok: false, invalid: `length>${PROTECTION_MAX_ENTRIES}` };
    for (const entry of list) {
      if (!validProtectionEntry(entry)) return { ok: false, invalid: entry };
    }
  }
  return { ok: true };
}

export function effectiveProtection(
  rules: ProtectionRuleSet | null,
  verified: boolean | null,
): { readonly rules: ProtectionRuleSet; readonly fallbackActive: boolean } {
  if (!rules || verified !== true) {
    if (rules) {
      const mergedPaths = new Set<string>([...FALLBACK_PROTECTION.paths, ...rules.paths]);
      if (rules.privateFolder) mergedPaths.add(`${rules.privateFolder.replace(/\/+$/, "")}/`);
      return {
        rules: {
          paths: [...mergedPaths],
          allow: FALLBACK_PROTECTION.allow,
          topLevel: true,
          gitHook: rules.gitHook,
          unproven: true,
          ...(rules.privateFolder ? { privateFolder: rules.privateFolder } : {}),
        },
        fallbackActive: true,
      };
    }
    return {
      rules: { ...FALLBACK_PROTECTION, topLevel: verified !== true },
      fallbackActive: true,
    };
  }
  if (rules.unproven) {
    const mergedPaths = new Set<string>([...FALLBACK_PROTECTION.paths, ...rules.paths]);
    if (rules.privateFolder) mergedPaths.add(`${rules.privateFolder.replace(/\/+$/, "")}/`);
    return {
      rules: {
        paths: [...mergedPaths],
        allow: FALLBACK_PROTECTION.allow,
        topLevel: rules.topLevel,
        gitHook: rules.gitHook,
        unproven: true,
        ...(rules.privateFolder ? { privateFolder: rules.privateFolder } : {}),
      },
      fallbackActive: true,
    };
  }
  return { rules, fallbackActive: false };
}

interface CompiledSet {
  readonly folders: ReadonlySet<string>;
  readonly exact: ReadonlySet<string>;
  readonly empty: boolean;
}

export interface CompiledProtection {
  readonly paths: CompiledSet;
  readonly staticAllow: CompiledSet;
  readonly templates: readonly string[];
  readonly topLevel: boolean;
  readonly gitHook: boolean;
  readonly cache: Map<string, CompiledSet>;
}

function compileSet(entries: readonly string[]): CompiledSet {
  const folders = new Set<string>();
  const exact = new Set<string>();
  for (const raw of entries) {
    if (typeof raw !== "string" || !raw) continue;
    const folded = foldVaultPath(raw);
    if (!folded) continue;
    if (folded.endsWith("/")) {
      folders.add(folded);
      exact.add(folded.slice(0, -1));
    } else {
      exact.add(folded);
    }
  }
  return { folders, exact, empty: folders.size === 0 && exact.size === 0 };
}

function matchesSet(set: CompiledSet, foldedPath: string): boolean {
  if (set.empty) return false;
  const clean = foldedPath.endsWith("/") ? foldedPath.slice(0, -1) : foldedPath;
  if (set.exact.has(clean)) return true;
  if (set.folders.size === 0) return false;
  for (let pos = 0; ; ) {
    const idx = clean.indexOf("/", pos);
    if (idx < 0) break;
    if (set.folders.has(clean.slice(0, idx + 1))) return true;
    pos = idx + 1;
  }
  return false;
}

export function compileProtection(rules: ProtectionRuleSet): CompiledProtection {
  const cleanAllow = rules.allow.filter(entry => typeof entry === "string" && Boolean(entry));
  return {
    paths: compileSet(rules.paths),
    staticAllow: compileSet(cleanAllow.filter(entry => !entry.includes("{login}") && !entry.includes("{person}"))),
    templates: cleanAllow.filter(entry => entry.includes("{login}") || entry.includes("{person}")),
    topLevel: rules.topLevel,
    gitHook: rules.gitHook,
    cache: new Map(),
  };
}

function sanitizeToken(value: string | undefined): string {
  if (!value) return "";
  const clean = value.trim().replace(/^@/, "").toLowerCase();
  return /^[a-z0-9._:@-]{1,120}$/.test(clean) ? clean : "";
}

function actorAllow(compiled: CompiledProtection, login?: string, person?: string): CompiledSet {
  const safeLogin = sanitizeToken(login);
  const safePerson = sanitizeToken(person);
  if ((!safeLogin && !safePerson) || compiled.templates.length === 0) {
    return { folders: new Set(), exact: new Set(), empty: true };
  }
  const key = `${safeLogin}\0${safePerson}`;
  const hit = compiled.cache.get(key);
  if (hit) return hit;
  const expanded: string[] = [];
  for (const tpl of compiled.templates) {
    if (tpl.includes("{login}") && !safeLogin) continue;
    if (tpl.includes("{person}") && !safePerson) continue;
    expanded.push(tpl.replaceAll("{login}", safeLogin).replaceAll("{person}", safePerson));
  }
  const set = compileSet(expanded);
  if (compiled.cache.size >= 128) compiled.cache.clear();
  compiled.cache.set(key, set);
  return set;
}

export function isPathProtected(
  compiled: CompiledProtection,
  vaultPath: string,
  actor?: { readonly login?: string; readonly person?: string },
): boolean {
  if (compiled.paths.empty || !vaultPath) return false;
  const folded = foldVaultPath(vaultPath);
  if (!folded) return false;
  if (!matchesSet(compiled.paths, folded)) return false;
  if (matchesSet(compiled.staticAllow, folded)) return false;
  if (matchesSet(actorAllow(compiled, actor?.login, actor?.person), folded)) return false;
  return true;
}

export function isGitattributesPath(vaultPath: string): boolean {
  const folded = foldVaultPath(vaultPath);
  return folded === ".gitattributes" || folded.endsWith("/.gitattributes");
}

export function topLevelSegment(vaultPath: string): string {
  const folded = foldVaultPath(vaultPath).replace(/\/+$/, "");
  if (!folded) return "";
  const slash = folded.indexOf("/");
  return slash < 0 ? folded : folded.slice(0, slash);
}

export function isVaultRootItem(vaultPath: string): boolean {
  const folded = foldVaultPath(vaultPath).replace(/\/+$/, "");
  return Boolean(folded) && !folded.includes("/");
}

export function isObsidianInternalPath(vaultPath: string, configDir = ".obsidian"): boolean {
  const folded = foldVaultPath(vaultPath);
  const cfg = foldVaultPath(configDir).replace(/\/+$/, "");
  return folded === cfg || folded.startsWith(`${cfg}/`);
}

export class ProtectedLoopGuard {
  readonly #limit: number;
  readonly #windowMs: number;
  readonly #attempts = new Map<string, number[]>();

  constructor(limit = 3, windowMs = 10 * 60_000) {
    this.#limit = limit;
    this.#windowMs = windowMs;
  }

  record(vaultPath: string, now: number): { readonly count: number; readonly held: boolean } {
    const key = foldVaultPath(vaultPath);
    const recent = (this.#attempts.get(key) ?? []).filter(ts => now - ts < this.#windowMs);
    recent.push(now);
    this.#attempts.set(key, recent);
    return { count: recent.length, held: recent.length >= this.#limit };
  }

  isHeld(vaultPath: string, now: number): boolean {
    const key = foldVaultPath(vaultPath);
    const recent = (this.#attempts.get(key) ?? []).filter(ts => now - ts < this.#windowMs);
    if (recent.length === 0) this.#attempts.delete(key);
    else this.#attempts.set(key, recent);
    return recent.length >= this.#limit;
  }

  clear(vaultPath?: string): void {
    if (vaultPath === undefined) this.#attempts.clear();
    else this.#attempts.delete(foldVaultPath(vaultPath));
  }
}

import type { Words } from "../../kernel/index.ts";
import { oldFolder } from "../../contracts/guard.ts";
import {
  protectionLimits, validProtectionEntry,
  type OldGuardSummary, type OldMaintainerVerdict, type PinMethod,
} from "../../contracts/guard-team.ts";
import type { TransferSupport, Turn } from "../../contracts/transfer.ts";

const GITHUB_LOGIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,38})$/i;
const OID_RE = /^[0-9a-f]{40,64}$/i;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const FP_RE = /^SHA256:[A-Za-z0-9+/]{43}$/;
const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/i;
const KEY_RE = /^(?:sk-)?(?:ssh-[a-z0-9]+|ecdsa-sha2-[a-z0-9]+)(?:@openssh\.com)?$/;
const B64_KEY_RE = /^AAAA[A-Za-z0-9+/]+={0,3}$/;

export type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly kind: "newer" | "damaged"; readonly detail: string; readonly schema?: number };

export interface ParsedLegacySync {
  readonly schema: 1;
  readonly maintainers: readonly string[];
}

export interface ParsedLegacyProtection {
  readonly schema: 1;
  readonly paths: readonly string[];
  readonly allow: readonly string[];
  readonly topLevel: boolean;
  readonly gitHook: boolean;
  readonly privateFolder: string;
}

export interface ParsedLegacySigner {
  readonly principal: string;
  readonly keyType: string;
  readonly publicKey: string;
  readonly fingerprint: string;
  readonly line: number;
}

export interface ParsedLegacySignersPin {
  readonly root: string | null;
  readonly commit: string | null;
  readonly fingerprints: readonly string[];
  readonly how: PinMethod;
  readonly at: string | null;
}

export interface ParsedLegacyPluginBuild {
  readonly pluginId: string;
  readonly assets: Readonly<Record<string, string>>;
  readonly source: "collaboration-plugins" | "team-plugins";
}

export interface OldGuardReader {
  /** Reads a vault-relative file (e.g. "Tools/obsidian/sync.json"), returning null if absent. */
  read(path: string): Promise<string | null>;
  /** Reads a .git/orbit-sync/... file (e.g. ".git/orbit-sync/signers-pin.json"), returning null if absent. */
  readGit?(path: string): Promise<string | null>;
}

export interface OldTurnInput {
  readonly workspace: "solo" | "team";
  /**
   * ONLY the login that the running dev.23 edition on this device has confirmed at GitHub (#7016).
   * Never pass a display name, email address, Git config name or synced profile here.
   */
  readonly confirmedGitHubLogin: string | null | undefined;
  readonly files: OldGuardReader;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

export function validGitHubLogin(value: unknown): value is string {
  return typeof value === "string" && GITHUB_LOGIN_RE.test(value);
}

export function normalizeGitHubLogin(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // Strictly refuse display names (spaces), email addresses (@) or surrounding whitespace?
  // Note: dev.23 confirmed logins are bare GitHub handles without whitespace or @.
  if (!GITHUB_LOGIN_RE.test(value)) return null;
  return value.toLowerCase();
}

export function parseLegacySyncJson(text: string): ParseResult<ParsedLegacySync> {
  let raw: unknown;
  try { raw = JSON.parse(stripBom(text)); }
  catch (err) { return { ok: false, kind: "damaged", detail: err instanceof Error ? err.message : "invalid JSON" }; }
  if (!isRecord(raw)) return { ok: false, kind: "damaged", detail: "not an object" };
  if (raw.schema !== 1) {
    if (typeof raw.schema === "number" && Number.isInteger(raw.schema) && raw.schema > 1) {
      return { ok: false, kind: "newer", detail: `schema ${raw.schema}`, schema: raw.schema };
    }
    return { ok: false, kind: "damaged", detail: "schema" };
  }
  if (raw.maintainers === undefined) {
    return { ok: true, value: { schema: 1, maintainers: [] } };
  }
  if (!Array.isArray(raw.maintainers) || raw.maintainers.length > 100) {
    return { ok: false, kind: "damaged", detail: "maintainers" };
  }
  const normalized: string[] = [];
  for (const item of raw.maintainers) {
    const login = normalizeGitHubLogin(item);
    if (!login) return { ok: false, kind: "damaged", detail: "invalid maintainer login" };
    normalized.push(login);
  }
  const maintainers = Object.freeze([...new Set(normalized)].sort());
  return { ok: true, value: { schema: 1, maintainers } };
}

export function parseLegacyProtectionJson(text: string): ParseResult<ParsedLegacyProtection> {
  let raw: unknown;
  try { raw = JSON.parse(stripBom(text)); }
  catch (err) { return { ok: false, kind: "damaged", detail: err instanceof Error ? err.message : "invalid JSON" }; }
  if (!isRecord(raw)) return { ok: false, kind: "damaged", detail: "not an object" };
  if (raw.schema !== 1) {
    if (typeof raw.schema === "number" && Number.isInteger(raw.schema) && raw.schema > 1) {
      return { ok: false, kind: "newer", detail: `schema ${raw.schema}`, schema: raw.schema };
    }
    return { ok: false, kind: "damaged", detail: "schema" };
  }
  const rawPaths = raw.paths === undefined ? [] : raw.paths;
  const rawAllow = raw.allow === undefined ? [] : raw.allow;
  const topLevel = raw.topLevel === undefined ? false : raw.topLevel;
  const gitHook = raw.gitHook === undefined ? false : raw.gitHook;
  const rawPrivate = raw.privateFolder === undefined ? "" : raw.privateFolder;

  if (!Array.isArray(rawPaths) || rawPaths.length > protectionLimits.maxEntries || !rawPaths.every(validProtectionEntry)) {
    return { ok: false, kind: "damaged", detail: "paths" };
  }
  if (!Array.isArray(rawAllow) || rawAllow.length > protectionLimits.maxEntries || !rawAllow.every(validProtectionEntry)) {
    return { ok: false, kind: "damaged", detail: "allow" };
  }
  if (typeof topLevel !== "boolean") return { ok: false, kind: "damaged", detail: "topLevel" };
  if (typeof gitHook !== "boolean") return { ok: false, kind: "damaged", detail: "gitHook" };

  const privateFolder = oldFolder(rawPrivate);
  if (privateFolder === undefined) return { ok: false, kind: "damaged", detail: "privateFolder" };

  return {
    ok: true,
    value: {
      schema: 1,
      paths: Object.freeze([...new Set(rawPaths)]),
      allow: Object.freeze([...new Set(rawAllow)]),
      topLevel,
      gitHook,
      privateFolder,
    },
  };
}

export async function sshKeyFingerprint(base64Key: string): Promise<string | null> {
  if (!B64_KEY_RE.test(base64Key)) return null;
  try {
    const bin = atob(base64Key);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
    let out = "";
    for (let i = 0; i < digest.length; i++) out += String.fromCharCode(digest[i]!);
    return "SHA256:" + btoa(out).replace(/=+$/, "");
  } catch {
    return null;
  }
}

export async function parseLegacyAllowedSigners(text: string): Promise<ParseResult<readonly ParsedLegacySigner[]>> {
  const lines = stripBom(text).split(/\r?\n/);
  const entries: ParsedLegacySigner[] = [];
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = lines[i]!.trim();
    if (!raw || raw.startsWith("#")) continue;
    const tokens = raw.split(/\s+/);
    if (tokens.length < 3) return { ok: false, kind: "damaged", detail: `line ${lineNo}: incomplete signer entry` };
    const principal = tokens[0]!;
    if (!principal || principal.length > 200) return { ok: false, kind: "damaged", detail: `line ${lineNo}: invalid principal` };
    // Support optional OpenSSH options token(s) such as namespaces="git" before keyType
    let keyIndex = -1;
    for (let t = 1; t < tokens.length - 1; t++) {
      if (KEY_RE.test(tokens[t]!)) { keyIndex = t; break; }
    }
    if (keyIndex < 1) return { ok: false, kind: "damaged", detail: `line ${lineNo}: unsupported or missing SSH key type` };
    const keyType = tokens[keyIndex]!;
    const publicKey = tokens[keyIndex + 1]!;
    if (!publicKey || publicKey.length > 4_096) return { ok: false, kind: "damaged", detail: `line ${lineNo}: invalid public key` };
    const fingerprint = await sshKeyFingerprint(publicKey);
    if (!fingerprint) return { ok: false, kind: "damaged", detail: `line ${lineNo}: unreadable SSH public key` };
    entries.push({ principal, keyType, publicKey, fingerprint, line: lineNo });
    if (entries.length > protectionLimits.maxSigners) {
      return { ok: false, kind: "damaged", detail: "too many signers" };
    }
  }
  return { ok: true, value: Object.freeze(entries) };
}

function normalizePinMethod(value: unknown): PinMethod | null {
  if (value === "pinned" || value === "confirmed") return "confirmed";
  if (value === "first-use" || value === "activation" || value === "advance" || value === "advanced") return value;
  return null;
}

function normalizeFingerprint(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const body = trimmed.replace(/^sha256:/i, "");
  const normalized = "SHA256:" + body;
  return FP_RE.test(normalized) ? normalized : null;
}

export function parseLegacySignersPin(text: string): ParseResult<ParsedLegacySignersPin> {
  let raw: unknown;
  try { raw = JSON.parse(stripBom(text)); }
  catch (err) { return { ok: false, kind: "damaged", detail: err instanceof Error ? err.message : "invalid JSON" }; }
  if (!isRecord(raw)) return { ok: false, kind: "damaged", detail: "not an object" };
  if (raw.schema !== undefined && raw.schema !== 1) {
    if (typeof raw.schema === "number" && Number.isInteger(raw.schema) && raw.schema > 1) {
      return { ok: false, kind: "newer", detail: `schema ${raw.schema}`, schema: raw.schema };
    }
    return { ok: false, kind: "damaged", detail: "schema" };
  }
  if (raw.unreadable === true) return { ok: false, kind: "damaged", detail: "unreadable pin" };

  const commit = raw.commit == null || raw.commit === "" ? null : (typeof raw.commit === "string" && OID_RE.test(raw.commit) ? raw.commit.toLowerCase() : undefined);
  const root = raw.root == null || raw.root === "" ? commit : (typeof raw.root === "string" && OID_RE.test(raw.root) ? raw.root.toLowerCase() : undefined);
  if (commit === undefined || root === undefined) return { ok: false, kind: "damaged", detail: "commit/root" };

  const rawFps = raw.fingerprints === undefined ? [] : raw.fingerprints;
  if (!Array.isArray(rawFps) || rawFps.length > protectionLimits.maxSigners) return { ok: false, kind: "damaged", detail: "fingerprints" };
  const fingerprints: string[] = [];
  for (const fp of rawFps) {
    const clean = normalizeFingerprint(fp);
    if (!clean) return { ok: false, kind: "damaged", detail: "invalid fingerprint" };
    fingerprints.push(clean);
  }

  const how = raw.how === undefined ? "confirmed" : normalizePinMethod(raw.how);
  if (!how) return { ok: false, kind: "damaged", detail: "how" };

  let at: string | null = null;
  if (typeof raw.at === "number" && Number.isFinite(raw.at)) {
    at = new Date(raw.at).toISOString();
  } else if (typeof raw.at === "string" && raw.at.trim()) {
    const parsedMs = Date.parse(raw.at);
    if (!Number.isFinite(parsedMs)) return { ok: false, kind: "damaged", detail: "at" };
    at = new Date(parsedMs).toISOString();
  } else if (raw.at !== undefined && raw.at !== null) {
    return { ok: false, kind: "damaged", detail: "at" };
  }

  return {
    ok: true,
    value: {
      root,
      commit,
      fingerprints: Object.freeze([...new Set(fingerprints)].sort()),
      how,
      at,
    },
  };
}

export function parseLegacyPluginManifest(
  text: string,
  source: "collaboration-plugins" | "team-plugins",
): ParseResult<readonly ParsedLegacyPluginBuild[]> {
  let raw: unknown;
  try { raw = JSON.parse(stripBom(text)); }
  catch (err) { return { ok: false, kind: "damaged", detail: err instanceof Error ? err.message : "invalid JSON" }; }
  if (!isRecord(raw)) return { ok: false, kind: "damaged", detail: "not an object" };
  if (raw.schema !== undefined && raw.schema !== 1) {
    if (typeof raw.schema === "number" && Number.isInteger(raw.schema) && raw.schema > 1) {
      return { ok: false, kind: "newer", detail: `schema ${raw.schema}`, schema: raw.schema };
    }
    return { ok: false, kind: "damaged", detail: "schema" };
  }

  const byPlugin = new Map<string, Record<string, string>>();
  const addEntry = (id: unknown, entry: unknown): string | null => {
    if (typeof id !== "string" || !PLUGIN_ID_RE.test(id)) return "invalid plugin id";
    if (!isRecord(entry)) return `plugin ${id}: not an object`;
    const rawAssets = isRecord(entry.assets) ? entry.assets : isRecord(entry.files) ? entry.files : null;
    if (!rawAssets) return null;
    const assets: Record<string, string> = byPlugin.get(id) ?? {};
    for (const [asset, digest] of Object.entries(rawAssets)) {
      if (!asset || asset.length > 120 || asset.includes("/") || asset.includes("\\")) {
        return `plugin ${id}: invalid asset name`;
      }
      if (typeof digest !== "string" || !SHA256_HEX_RE.test(digest.toLowerCase())) {
        return `plugin ${id}: invalid digest for ${asset}`;
      }
      assets[asset] = digest.toLowerCase();
    }
    if (Object.keys(assets).length > 32) return `plugin ${id}: too many assets`;
    byPlugin.set(id, assets);
    return null;
  };

  if (Array.isArray(raw.plugins)) {
    for (const item of raw.plugins) {
      if (typeof item === "string") continue; // list-only entry with no asset digests
      const err = addEntry(isRecord(item) ? item.id : undefined, item);
      if (err) return { ok: false, kind: "damaged", detail: err };
    }
  } else if (isRecord(raw.plugins)) {
    for (const [id, entry] of Object.entries(raw.plugins)) {
      const err = addEntry(id, entry);
      if (err) return { ok: false, kind: "damaged", detail: err };
    }
  } else if (raw.plugins !== undefined) {
    return { ok: false, kind: "damaged", detail: "plugins" };
  }

  if (Array.isArray(raw.optional_plugins)) {
    for (const item of raw.optional_plugins) {
      if (typeof item === "string") continue;
      const err = addEntry(isRecord(item) ? item.id : undefined, item);
      if (err) return { ok: false, kind: "damaged", detail: err };
    }
  } else if (raw.optional_plugins !== undefined) {
    return { ok: false, kind: "damaged", detail: "optional_plugins" };
  }

  const out: ParsedLegacyPluginBuild[] = [];
  for (const [pluginId, assets] of [...byPlugin.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    out.push({ pluginId, assets: Object.freeze(assets), source });
  }
  return { ok: true, value: Object.freeze(out) };
}

function unreadMessage(path: string, kind: "newer" | "damaged"): Words {
  return kind === "newer"
    ? {
      zh: `无法读取 ${path}：该文件由更新版本的 Orbit 写入，当前版本无法接管。`,
      en: `Cannot read ${path}: it was written by a newer Orbit schema and blocks the switch.`,
    }
    : {
      zh: `无法读取 ${path}：文件损坏或格式不受支持，修复前不会开始接管。`,
      en: `Cannot read ${path}: the file is damaged or invalid and blocks the switch.`,
    };
}

async function readFirst(reader: OldGuardReader, paths: readonly string[]): Promise<{ path: string; text: string } | null> {
  for (const path of paths) {
    const text = await reader.read(path);
    if (text !== null) return { path, text };
  }
  return null;
}

/**
 * Kernel-free legacy guard inspection while Orbit sleeps (#7006, #7016, #7293).
 * Answers whether this device's confirmed GitHub login is a maintainer and lists any unreadable
 * legacy guard/protection/signer/plugin files that must block the switch.
 */
export async function inspectOldGuard(input: OldTurnInput): Promise<OldGuardSummary> {
  if (input.workspace === "solo") {
    return { workspace: "solo", maintains: true, maintainers: [], turn: { is: "now" }, unread: [] };
  }

  const unread: Words[] = [];
  let maintainers: readonly string[] = [];
  let syncReadable = false;

  const syncFile = await readFirst(input.files, ["Tools/obsidian/sync.json", "tools/obsidian/sync.json"]);
  if (syncFile) {
    const parsed = parseLegacySyncJson(syncFile.text);
    if (parsed.ok) {
      maintainers = parsed.value.maintainers;
      syncReadable = true;
    } else {
      unread.push(unreadMessage(syncFile.path, parsed.kind));
    }
  }

  const protFile = await readFirst(input.files, ["Tools/obsidian/protection.json", "tools/obsidian/protection.json"]);
  if (protFile) {
    const parsed = parseLegacyProtectionJson(protFile.text);
    if (!parsed.ok) unread.push(unreadMessage(protFile.path, parsed.kind));
  }

  const signersFile = await readFirst(input.files, ["Tools/obsidian/allowed_signers", "tools/obsidian/allowed_signers"]);
  if (signersFile) {
    const parsed = await parseLegacyAllowedSigners(signersFile.text);
    if (!parsed.ok) unread.push(unreadMessage(signersFile.path, parsed.kind));
  }

  for (const [source, candidates] of [
    ["collaboration-plugins", ["Tools/obsidian/collaboration-plugins.json", "tools/obsidian/collaboration-plugins.json"]],
    ["team-plugins", ["Tools/obsidian/team-plugins.json", "tools/obsidian/team-plugins.json"]],
  ] as const) {
    const manFile = await readFirst(input.files, candidates);
    if (manFile) {
      const parsed = parseLegacyPluginManifest(manFile.text, source);
      if (!parsed.ok) unread.push(unreadMessage(manFile.path, parsed.kind));
    }
  }

  const pinText = input.files.readGit
    ? (await input.files.readGit(".git/orbit-sync/signers-pin.json")) ?? (await input.files.readGit("signers-pin.json"))
    : await input.files.read(".git/orbit-sync/signers-pin.json");
  if (pinText !== null) {
    const parsed = parseLegacySignersPin(pinText);
    if (!parsed.ok) unread.push(unreadMessage(".git/orbit-sync/signers-pin.json", parsed.kind));
  }

  const confirmed = normalizeGitHubLogin(input.confirmedGitHubLogin);
  let maintains: OldMaintainerVerdict;
  if (!syncReadable || maintainers.length === 0 || confirmed === null) {
    maintains = null;
  } else {
    maintains = maintainers.includes(confirmed);
  }

  const turn: Turn = maintains === true ? { is: "now" } : { is: "after", maintainers };
  return { workspace: "team", maintains, maintainers, turn, unread };
}

/** Directly wires into TransferSupport.turn and TransferSupport.unread without starting a kernel. */
export function createOldGuardSupport(input: OldTurnInput): Pick<TransferSupport, "turn" | "unread"> {
  return {
    turn: async () => (await inspectOldGuard(input)).turn,
    unread: async () => (await inspectOldGuard(input)).unread,
  };
}

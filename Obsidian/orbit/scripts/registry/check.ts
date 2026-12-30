import type {
  ContractLike, Declaration, Feature, FeatureId, FeatureView, ItemView, Kind,
  LabelEntry, MergeRow, Module, Name, Old, OldKey, Owner, Platforms, Ref, RegistryInput, RenamedLivesOn, Solo, SuccessorRef, SuccessorValue, Takeover, TestState,
} from "./types.ts";
import { kinds, platforms } from "./types.ts";
import { codeLinks } from "./code.ts";
import { taggedFeatures } from "../../test/kit/features.ts";
import { finder, fold, mismatches, teamOnlyHits } from "./terms.ts";

const slug = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const idShape = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const kindSet: ReadonlySet<string> = new Set(kinds);
const uniqueByKind = new Set<Kind>(["operation", "setting", "view"]);
const freeId = new Set<Kind>(["property", "view", "fence", "link"]);
const featureFields = new Set(["id", "zh", "en", "what", "code", "refs", "solo", "level", "platforms", "platformsZh"]);
const mergeFields = new Set(["id", "zh", "en", "what", "solo", "level", "platforms", "from", "fate", "why"]);
const platformKeys = new Set<string>([...platforms, "mobile"]);
const platformNote = /^(?:another way|no): \S.*$/;
const soloProduct = /^(?:hidden|changed: \S.*)$/;
const soloMerge = /^(?:(?:same|hidden)(?:: \S.*)?|changed: \S.*)$/;
const oldFields = new Set(["old", "to", "why", "reader", "test", "successor", "source", "fromContract"]);
const symbolShape = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)?$/;
const sourceShape = /^(?:owner:[0-9a-f]{7,40}#[A-Za-z0-9._/-]+|contract:src\/[A-Za-z0-9._/-]+\.ts|doc:[A-Za-z0-9._/-]+#[A-Za-z0-9._/-]+)$/;

export const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
}

function safeRepoPath(value: string): boolean {
  return text(value) && value === value.trim() && !/\s/.test(value)
    && !value.startsWith("/") && !value.includes("\\")
    && value.split("/").every(part => part.length > 0 && part !== "." && part !== "..");
}

export function stripComments(source: string): string {
  let out = "";
  let i = 0;
  let prev = "";
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      out += ch;
      i++;
      while (i < source.length) {
        const c = source[i]!;
        out += c;
        i++;
        if (c === "\\" && i < source.length) {
          out += source[i]!;
          i++;
          continue;
        }
        if (c === quote) break;
      }
      prev = quote;
      continue;
    }
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < source.length && source[i] !== "\n") {
        out += " ";
        i++;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      out += "  ";
      while (i < source.length) {
        const c = source[i]!;
        if (c === "*" && source[i + 1] === "/") {
          out += "  ";
          i += 2;
          break;
        }
        out += c === "\n" ? "\n" : " ";
        i++;
      }
      continue;
    }
    if (ch === "/" && (!prev || "=([,:;!&|?{}+-*/%^~<>".includes(prev))) {
      out += ch;
      i++;
      let inClass = false;
      while (i < source.length) {
        const c = source[i]!;
        out += c;
        i++;
        if (c === "\\" && i < source.length) {
          out += source[i]!;
          i++;
          continue;
        }
        if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) break;
        else if (c === "\n") break;
      }
      prev = "/";
      continue;
    }
    out += ch;
    if (!/\s/.test(ch)) prev = ch;
    i++;
  }
  return out;
}

function hasSymbolDecl(stripped: string, name: string): boolean {
  const esc = escapeRegex(name);
  const decl = new RegExp(`\\b(?:function(?:\\s*\\*\\s*|\\s+)|(?:const|let|var|class|interface|type|enum)\\s+)${esc}\\b`);
  if (decl.test(stripped)) return true;
  const reExport = new RegExp(`\\bexport\\s*\\{[^}]*\\b${esc}\\b`);
  if (reExport.test(stripped)) return true;
  const member = new RegExp(`(?:^|[\\s{,;])(?:readonly\\s+|async\\s+|static\\s+|get\\s+|set\\s+)?${esc}\\s*(?:\\??\\s*:|\\(|<)`, "m");
  return member.test(stripped);
}

export function hasDeclaredSymbol(source: string, symbol: string): boolean {
  if (!symbolShape.test(symbol)) return false;
  const stripped = stripComments(source);
  const dot = symbol.indexOf(".");
  if (dot < 0) return hasSymbolDecl(stripped, symbol);
  const base = symbol.slice(0, dot);
  const member = symbol.slice(dot + 1);
  if (!hasSymbolDecl(stripped, base)) return false;
  const escM = escapeRegex(member);
  const propDef = new RegExp(`(?:^|[\\s{,;])(?:readonly\\s+|async\\s+|static\\s+|get\\s+|set\\s+)?(?:["']${escM}["']|${escM})\\s*(?:\\??\\s*:|\\(|<)`, "m");
  if (propDef.test(stripped)) return true;
  const dotted = new RegExp(`\\b${escapeRegex(base)}\\.${escM}\\b`);
  return dotted.test(stripped);
}

const oldSettingsFile = /^Obsidian\/orbit\/src\/shared\/old-settings[^/]*\.ts$/;
const transferPlacesFile = "Obsidian/orbit/src/modules/transfer/places.ts";

function isDroppedListReader(file: string, sym: string): boolean {
  const base = sym.split(".")[0] ?? "";
  if (oldSettingsFile.test(file) && /^DROPPED(?:_|$)/.test(base)) return true;
  if (file === transferPlacesFile && base === "left") return true;
  return false;
}

function scanDelimited(source: string, start: number, open: string, close: string): number {
  let depth = 0;
  let i = start;
  let prev = "";
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      i++;
      while (i < source.length) {
        const c = source[i]!;
        i++;
        if (c === "\\" && i < source.length) { i++; continue; }
        if (c === quote) break;
      }
      prev = quote;
      continue;
    }
    if (ch === "/" && (!prev || "=([,:;!&|?{}+-*/%^~<>".includes(prev))) {
      i++;
      let inClass = false;
      while (i < source.length) {
        const c = source[i]!;
        i++;
        if (c === "\\" && i < source.length) { i++; continue; }
        if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) break;
        else if (c === "\n") break;
      }
      prev = "/";
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return i + 1;
    }
    if (!/\s/.test(ch)) prev = ch;
    i++;
  }
  return source.length;
}

function testCasesOf(source: string): readonly { readonly title: string; readonly body: string }[] {
  const cases: { readonly title: string; readonly body: string }[] = [];
  const re = /\b(?:test|it)\s*\(/g;
  for (let match = re.exec(source); match !== null; match = re.exec(source)) {
    const open = match.index + match[0].length - 1;
    let i = open + 1;
    while (i < source.length && /\s/.test(source[i]!)) i++;
    let title = "";
    const quote = source[i];
    if (quote === '"' || quote === "'" || quote === "`") {
      let j = i + 1;
      while (j < source.length) {
        if (source[j] === "\\") { j += 2; continue; }
        if (source[j] === quote) break;
        j++;
      }
      title = source.slice(i + 1, j);
    }
    cases.push({ title, body: source.slice(open, scanDelimited(source, open, "(", ")")) });
  }
  return cases;
}

function isStringNameList(stripped: string, base: string): boolean {
  const re = new RegExp(`\\b(?:export\\s+)?const\\s+${escapeRegex(base)}\\b[^=;]*=\\s*\\[`);
  const match = re.exec(stripped);
  if (!match) return false;
  const open = match.index + match[0].length - 1;
  const end = scanDelimited(stripped, open, "[", "]");
  const inner = stripped.slice(open + 1, Math.max(open + 1, end - 1));
  const withoutStrings = inner
    .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, "")
    .replace(/[\s,]+/g, "");
  return inner.trim().length > 0 && withoutStrings.length === 0;
}

function splitDroppedBlocks(file: string, stripped: string): { active: string; dropped: string } {
  if (!oldSettingsFile.test(file) && file !== transferPlacesFile) {
    return { active: stripped, dropped: "" };
  }
  const ranges: [number, number][] = [];
  if (oldSettingsFile.test(file)) {
    const re = /\b(?:export\s+)?const\s+DROPPED(?:_[A-Z0-9_]*)?\b[^=]*=\s*\[/g;
    for (let m = re.exec(stripped); m !== null; m = re.exec(stripped)) {
      const openIdx = m.index + m[0].length - 1;
      const endIdx = scanDelimited(stripped, openIdx, "[", "]");
      ranges.push([m.index, endIdx]);
      re.lastIndex = endIdx;
    }
  } else {
    let i = 0;
    let prev = "";
    while (i < stripped.length) {
      const ch = stripped[i]!;
      if (ch === "'" || ch === '"' || ch === "`") {
        const quote = ch;
        i++;
        while (i < stripped.length) {
          const c = stripped[i]!;
          i++;
          if (c === "\\" && i < stripped.length) { i++; continue; }
          if (c === quote) break;
        }
        prev = quote;
        continue;
      }
      if (ch === "/" && (!prev || "=([,:;!&|?{}+-*/%^~<>".includes(prev))) {
        i++;
        let inClass = false;
        while (i < stripped.length) {
          const c = stripped[i]!;
          i++;
          if (c === "\\" && i < stripped.length) { i++; continue; }
          if (c === "[") inClass = true;
          else if (c === "]") inClass = false;
          else if (c === "/" && !inClass) break;
          else if (c === "\n") break;
        }
        prev = "/";
        continue;
      }
      if (stripped.startsWith("left", i)) {
        const before = i > 0 ? stripped[i - 1]! : "";
        const afterWord = stripped[i + 4] ?? "";
        if (!/[A-Za-z0-9_$.]/.test(before) && !/[A-Za-z0-9_$]/.test(afterWord)) {
          const prefix = stripped.slice(Math.max(0, i - 20), i);
          let j = i + 4;
          while (j < stripped.length && /\s/.test(stripped[j]!)) j++;
          if (stripped[j] === "(" && !/\b(?:const|let|var|function)\s+$/.test(prefix)) {
            const endIdx = scanDelimited(stripped, j, "(", ")");
            ranges.push([i, endIdx]);
            i = endIdx;
            prev = ")";
            continue;
          }
        }
      }
      if (!/\s/.test(ch)) prev = ch;
      i++;
    }
  }
  if (!ranges.length) return { active: stripped, dropped: "" };
  let active = "";
  let dropped = "";
  let cursor = 0;
  for (const [start, end] of ranges) {
    active += stripped.slice(cursor, start) + " ";
    dropped += stripped.slice(start, end) + "\n";
    cursor = end;
  }
  active += stripped.slice(cursor);
  return { active, dropped };
}

function containsKey(source: string, fixed: string): boolean {
  return source.includes(fixed) || source.replace(/\\([/.])/g, "$1").includes(fixed);
}

function literalPartsOf(key: OldKey): readonly string[] {
  const parsed = parseOldKey(key);
  if (!parsed) return [];
  if (parsed.kind !== "record") return [parsed.id];
  const trimmed = parsed.id.replace(/^<config>\/plugins\//, "");
  const parts = trimmed
    .split(/<[^>]+>/)
    .map(p => p.replace(/^\/+|\/+$/g, ""))
    .filter(p => p.length > 0);
  const nonExt = parts.filter(p => !/^\.[a-z0-9]+$/i.test(p));
  return nonExt.length ? nonExt : parts;
}

export function fixedPartOf(key: OldKey): string {
  const pool = literalPartsOf(key);
  return [...pool].sort((a, b) => b.length - a.length)[0] ?? "";
}

function isName(value: unknown): value is Name {
  return typeof value === "object" && value !== null && "zh" in value && "en" in value;
}

function replacesOf(raw: readonly (OldKey | { readonly key: OldKey })[] | undefined): readonly OldKey[] | undefined {
  if (!raw?.length) return undefined;
  return raw.map(entry => typeof entry === "string" ? entry : entry.key);
}

export const orbitKey = (kind: Kind | "feature", id: string): OldKey => `orbit/orbit/${kind}/${id}`;

export function parseOldKey(key: string) {
  const i1 = key.indexOf("/");
  const i2 = i1 > 0 ? key.indexOf("/", i1 + 1) : -1;
  const i3 = i2 > i1 + 1 ? key.indexOf("/", i2 + 1) : -1;
  if (i3 < 0) return null;
  const product = key.slice(0, i1);
  const plugin = key.slice(i1 + 1, i2);
  const kind = key.slice(i2 + 1, i3);
  const id = key.slice(i3 + 1);
  if ((product !== "team" && product !== "personal" && product !== "orbit") || !plugin || !kind || !id) return null;
  return { product, plugin, kind, id } as const;
}

function operationOf(t: Declaration): Ref | undefined {
  return t.refs?.find(r => r.startsWith("operation:")) ?? (t.kind === "command" ? `operation:${t.id}` : undefined);
}

export function formatPlatforms(value: Platforms): string {
  return value === "all" ? "all" : Object.entries(value).map(([k, v]) => `${k}: ${v}`).join("; ");
}

export function validatePlatforms(value: unknown, at: string, errors: string[]): boolean {
  if (value === "all") return true;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    errors.push(`${at}: platforms must be "all" or an object of platform exceptions`);
    return false;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (!entries.length) {
    errors.push(`${at}: platforms cannot be empty; use "all"`);
    return false;
  }
  let ok = true;
  const record = value as Record<string, unknown>;
  for (const [key, note] of entries) {
    if (!platformKeys.has(key)) {
      errors.push(`${at}: unknown platform "${key}"; use mac, windows, linux, tablet, phone or mobile`);
      ok = false;
      continue;
    }
    if (typeof note !== "string" || !platformNote.test(note)) {
      errors.push(`${at}: platforms.${key} must begin with "another way: " or "no: " followed by a reason`);
      ok = false;
    }
  }
  if ("mobile" in record && ("tablet" in record || "phone" in record)) {
    errors.push(`${at}: platforms cannot name mobile beside tablet or phone`);
    ok = false;
  }
  if (ok) {
    const allNo = platforms.every(p => {
      const note = record[p] ?? (p === "tablet" || p === "phone" ? record["mobile"] : undefined);
      return typeof note === "string" && note.startsWith("no: ");
    });
    if (allNo) {
      errors.push(`${at}: platforms cannot mark all five platforms as "no"; a feature must work on at least one platform`);
      ok = false;
    }
  }
  return ok;
}

export function validatePlatformsZh(value: unknown, platforms: Platforms | undefined, at: string, errors: string[]): boolean {
  if (value === undefined) return true;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    errors.push(`${at}: platformsZh must be an object of Chinese platform sentences keyed by platform`);
    return false;
  }
  let ok = true;
  for (const [key, note] of Object.entries(value as Record<string, unknown>)) {
    if (!platformKeys.has(key)) {
      errors.push(`${at}: platformsZh.${key} names an unknown platform; use mac, windows, linux, tablet, phone or mobile`);
      ok = false;
      continue;
    }
    if (typeof platforms !== "object" || platforms === null || Array.isArray(platforms) || !(key in platforms)) {
      errors.push(`${at}: platformsZh.${key} has no matching platform exception in platforms`);
      ok = false;
      continue;
    }
    if (!text(note)) {
      errors.push(`${at}: platformsZh.${key} must be a non-empty Chinese sentence`);
      ok = false;
    }
  }
  return ok;
}

export function splitMerge(rows: readonly MergeRow[]): { features: Feature[]; old: Old[] } {
  const features: Feature[] = [];
  const old: Old[] = [];
  for (const r of rows) {
    if (r.fate !== "drop") {
      const solo: Solo | undefined = r.solo.startsWith("same") ? undefined : r.solo.startsWith("hidden") ? "hidden" : (r.solo as Solo);
      features.push({
        id: r.id,
        zh: r.zh,
        en: r.en,
        what: r.what,
        ...(solo ? { solo } : {}),
        ...(r.level === "advanced" ? { level: "advanced" as const } : {}),
        ...(r.platforms !== undefined ? { platforms: r.platforms } : {}),
      });
    }
    for (const origin of r.from) {
      old.push(r.fate === "drop" ? { old: origin, why: r.why } : { old: origin, to: r.id, ...(r.why ? { why: r.why } : {}) });
    }
  }
  return { features, old };
}

export function validateMergeRows(moduleId: string, rows: readonly MergeRow[], errors: string[]) {
  let prev = "";
  const seen = new Set<string>();
  const anyPlatforms = rows.some(r => r.fate !== "drop" && r.platforms !== undefined);
  for (const r of rows) {
    const at = `${moduleId}/features#${r.id}`;
    if (prev && r.id < prev) errors.push(`${moduleId}/features: keep rows in the order of their IDs (${r.id} comes before ${prev})`);
    prev = r.id;
    if (seen.has(r.id)) errors.push(`${at}: duplicate row in ${moduleId}.jsonl; keep one`);
    seen.add(r.id);
    const extra = Object.keys(r).filter(k => !mergeFields.has(k));
    if (extra.length) errors.push(`${at}: remove derived or unknown fields: ${extra.join(", ")}`);
    if (!idShape.test(r.id) || !r.id.startsWith(moduleId + ".")) errors.push(`${at}: use ${moduleId}.<short-name>`);
    if (!text(r.what) || !soloMerge.test(r.solo) || (r.level !== "main" && r.level !== "advanced")) {
      errors.push(`${at}: give what, solo (same, hidden, or changed: …) and level (main or advanced)`);
    }
    if (r.platforms !== undefined) validatePlatforms(r.platforms, at, errors);
    else if (r.fate !== "drop" && anyPlatforms) {
      errors.push(`${at}: give platforms; ${moduleId} already names platforms on another feature, so finish every row of ${moduleId}`);
    }
    if (!["new", "keep", "move", "merge", "drop"].includes(r.fate)
      || (r.fate !== "new" && r.fate !== "keep" && !text(r.why)) || (r.fate === "new" && "why" in r)) {
      errors.push(`${at}: set fate and give why for move, merge or drop (none for new)`);
    }
    if (!Array.isArray(r.from) || (r.from.length === 0) !== (r.fate === "new")) {
      errors.push(`${at}: list survey/id keys in from; only new uses []`);
    }
  }
  return splitMerge(rows);
}

function collectContractItems(
  contract: ContractLike,
  contractFile: string,
  implFile: string,
  options: { readonly checkOrder: boolean; readonly anyFeatureModule?: true },
): { things: Declaration[]; owners: Owner[]; refs: { at: string; target: Ref }[]; labels: LabelEntry[]; errors: string[] } {
  const errors: string[] = [];
  const things: Declaration[] = [];
  const owners: Owner[] = (contract.points ?? []).map(({ id, feature }) => ({ kind: "point", id, feature, at: `${contractFile}#point:${id}` }));
  const extraRefs: { at: string; target: Ref }[] = [];

  const ordered = (section: string, ids: readonly string[]) => {
    if (!options.checkOrder) return;
    let prev = "";
    for (const id of ids) {
      if (prev && id < prev) errors.push(`${contract.id}/${section}: keep declarations in the order of their IDs (${id} comes before ${prev})`);
      prev = id;
    }
  };

  const add = (
    kind: Kind,
    id: string,
    feature: FeatureId,
    more: { name?: Name; replaces?: readonly OldKey[]; refs?: readonly Ref[]; softRefs?: readonly Ref[]; handler?: string; at?: string },
  ) => {
    things.push({
      kind,
      id,
      feature,
      at: more.at ?? `${contractFile}#${kind}:${id}`,
      ...(more.name ? { name: more.name } : {}),
      ...(more.replaces?.length ? { replaces: more.replaces } : {}),
      ...(more.refs?.length ? { refs: more.refs } : {}),
      ...(more.softRefs?.length ? { softRefs: more.softRefs } : {}),
      ...(more.handler ? { handler: more.handler } : {}),
      ...(options.anyFeatureModule ? { anyFeatureModule: true as const } : {}),
    });
  };

  const collections = contract.collections ?? [];
  const collectionIds = collections.map(c => c.id ?? (typeof c.name === "string" ? c.name : ""));
  ordered("collections", collectionIds);
  for (const [i, c] of collections.entries()) {
    const id = collectionIds[i]!;
    const name = isName(c.label) ? c.label : isName(c.name) ? c.name : undefined;
    const replaces = replacesOf(c.replaces);
    add("record", id, (c.feature ?? "") as FeatureId, { ...(name ? { name } : {}), ...(replaces ? { replaces } : {}) });
  }

  const ops = Object.entries(contract.operations ?? {});
  ordered("operations", ops.map(([, op]) => op.id));
  for (const [key, op] of ops) {
    const replaces = replacesOf(op.replaces);
    add("operation", op.id, op.feature, {
      name: op.name,
      ...(replaces ? { replaces } : {}),
      ...(op.with?.length ? { softRefs: op.with.map(w => `operation:${w.id}` as Ref) } : {}),
      handler: `${implFile}#operations.${key}`,
    });
  }

  const events = contract.events ?? [];
  ordered("events", events.map(e => e.id));
  for (const e of events) {
    const replaces = replacesOf(e.replaces);
    const ofId = e.of?.id ?? (typeof e.of?.name === "string" ? e.of.name : undefined);
    add("event", e.id, e.feature, {
      ...(e.name ? { name: e.name } : {}),
      ...(replaces ? { replaces } : {}),
      ...(ofId ? { refs: [`record:${ofId}` as Ref] } : {}),
    });
  }

  const signals = contract.signals ?? [];
  ordered("signals", signals.map(s => s.id));
  for (const s of signals) {
    const replaces = replacesOf(s.replaces);
    add("event", s.id, s.feature, {
      ...(s.name ? { name: s.name } : {}),
      ...(replaces ? { replaces } : {}),
      at: `${contractFile}#signal:${s.id}`,
    });
  }

  const rawSettings = contract.settings;
  if (Array.isArray(rawSettings)) {
    ordered("settings", rawSettings.map(s => s.id));
    for (const s of rawSettings) {
      const replaces = replacesOf(s.replaces);
      add("setting", s.id, s.feature, {
        name: s.name,
        ...(replaces ? { replaces } : {}),
        ...(typeof s.fromOld === "function" ? { handler: `${contractFile}#setting:${s.id}.fromOld` } : {}),
      });
    }
  } else if (rawSettings && typeof rawSettings === "object") {
    const entries = Object.entries(rawSettings);
    ordered("settings", entries.map(([key]) => key.includes(".") ? key : `${contract.id}.${key}`));
    for (const [key, opt] of entries) {
      const id = key.includes(".") ? key : `${contract.id}.${key}`;
      add("setting", id, (opt.feature ?? "") as FeatureId, { name: opt.words });
    }
  }

  const properties = contract.properties ?? [];
  ordered("properties", properties.map(p => p.id));
  for (const p of properties) {
    const replaces = replacesOf(p.replaces);
    add("property", p.id, p.feature, { ...(p.name ? { name: p.name } : {}), ...(replaces ? { replaces } : {}) });
  }

  const givenLabels: LabelEntry[] = [];
  const gives = contract.gives ?? [];
  ordered("gives", gives.map(g => g.id));
  for (const g of gives) {
    const data = (typeof g.data === "object" && g.data !== null ? g.data : {}) as Record<string, unknown>;
    const fenceId = typeof g.fence === "string" ? g.fence : typeof data["fence"] === "string" ? data["fence"] : undefined;
    const rawKind = (typeof data["kind"] === "string" ? data["kind"] : undefined)
      ?? (g.kind && kindSet.has(g.kind) ? g.kind : undefined)
      ?? (g.to?.id === "views" ? "view" : g.to?.id === "fences" || fenceId !== undefined ? "fence"
        : g.to?.id === "properties" ? "property" : g.kind);
    const invokes = (data["invokes"] ?? data["main"]) as { readonly id?: string; readonly feature?: FeatureId } | undefined;
    const feature = (g.feature ?? (data["feature"] as FeatureId | undefined) ?? invokes?.feature) as FeatureId | undefined;
    const name = g.name ?? (isName(data["name"]) ? data["name"] : undefined);
    const replaces = replacesOf(g.replaces ?? (data["replaces"] as readonly (OldKey | { readonly key: OldKey })[] | undefined));
    if (rawKind === "command") {
      add("command", g.id, feature as FeatureId, {
        ...(name ? { name } : {}),
        ...(replaces ? { replaces } : {}),
        ...(invokes?.id && invokes.id !== g.id ? { refs: [`operation:${invokes.id}` as Ref] } : {}),
      });
    } else if (rawKind === "link") {
      add("link", g.id, feature as FeatureId, {
        ...(name ? { name } : {}),
        ...(replaces ? { replaces } : {}),
        ...(invokes?.id ? { refs: [`operation:${invokes.id}` as Ref] } : {}),
      });
    } else if (rawKind === "view" || rawKind === "fence") {
      const id = rawKind === "fence" && fenceId !== undefined ? fenceId : g.id;
      add(rawKind, id, feature as FeatureId, { ...(name ? { name } : {}), ...(replaces ? { replaces } : {}), handler: `${implFile}#gives["${g.id}"]` });
    } else if (rawKind === "property") {
      add("property", g.id, feature as FeatureId, { ...(name ? { name } : {}), ...(replaces ? { replaces } : {}) });
    } else {
      const at = `${contractFile}#${rawKind ?? "give"}:${g.id}`;
      if (feature) owners.push({ kind: "give", feature, id: g.id, at });
      if (name) givenLabels.push({ zh: name.zh, en: name.en, at, ...(feature ? { feature } : {}) });
      if (invokes?.id) extraRefs.push({ at, target: `operation:${invokes.id}` as Ref });
    }
  }

  for (const [key, follow] of Object.entries(contract.follows ?? {})) {
    if (follow.feature) owners.push({ kind: "follow", feature: follow.feature, id: key, at: `${contractFile}#follows.${key}` });
    if (follow.event?.id) extraRefs.push({ at: `${contractFile}#follows.${key}`, target: `event:${follow.event.id}` as Ref });
  }

  const contractLabels: LabelEntry[] = Object.entries(contract.labels ?? {}).map(([key, copy]) => ({
    zh: copy.zh,
    en: copy.en,
    at: `${contractFile}#labels.${key}`,
    ...(copy.feature ? { feature: copy.feature } : {}),
  }));
  const labels = [...contractLabels, ...givenLabels];
  return { things, owners, refs: extraRefs, labels, errors };
}

export function sortThings(things: Declaration[]): Declaration[] {
  return [...things].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : kinds.indexOf(a.kind) - kinds.indexOf(b.kind));
}

export function projectContract(
  contract: ContractLike,
  features: readonly Feature[],
  options?: { readonly contractFile?: string; readonly implFile?: string; readonly shown?: boolean },
): { module: Module; errors: string[] } {
  const contractFile = options?.contractFile ?? `src/contracts/${contract.id}.ts`;
  const implFile = options?.implFile ?? `src/modules/${contract.id}/index.ts`;
  const collected = collectContractItems(contract, contractFile, implFile, { checkOrder: true });
  const title = contract.name ?? { zh: "", en: "" };
  const needs = [...new Set((contract.needs ?? []).map(n => n.id))];
  return {
    module: {
      id: contract.id,
      zh: title.zh,
      en: title.en,
      ...(options?.shown !== undefined ? { shown: options.shown } : {}),
      needs,
      features,
      things: sortThings(collected.things),
      owners: collected.owners,
      ...(collected.refs.length ? { refs: collected.refs } : {}),
      ...(collected.labels.length ? { labels: collected.labels } : {}),
      contractFile,
      implFile,
    },
    errors: collected.errors,
  };
}

export function projectOrbitContract(
  contract: ContractLike,
  validModuleIds: ReadonlySet<string>,
  options?: { readonly contractFile?: string; readonly implFile?: string },
): {
  byModule: Map<string, { things: Declaration[]; refs: { at: string; target: Ref }[] }>;
  labels: LabelEntry[];
  owners: Owner[];
  errors: string[];
} {
  const contractFile = options?.contractFile ?? "src/kernel/own.ts";
  const implFile = options?.implFile ?? contractFile;
  const errors: string[] = [];
  const byModule = new Map<string, { things: Declaration[]; refs: { at: string; target: Ref }[] }>();
  if (contract.id !== "orbit") {
    errors.push(`${contractFile}: only the single kernel contract with id "orbit" may span modules`);
    return { byModule, labels: [], owners: [], errors };
  }
  const collected = collectContractItems(contract, contractFile, implFile, { checkOrder: false, anyFeatureModule: true });
  for (const thing of collected.things) {
    const dot = thing.id.indexOf(".");
    const owner = dot > 0 ? thing.id.slice(0, dot) : "";
    if (!owner || !validModuleIds.has(owner)) {
      errors.push(`${contractFile}#${thing.kind}:${thing.id}: route each orbit declaration to a registered module via <module>.<short-name>`);
      continue;
    }
    const bucket = byModule.get(owner) ?? { things: [], refs: [] };
    bucket.things.push(thing);
    byModule.set(owner, bucket);
  }
  for (const [, bucket] of byModule) bucket.things = sortThings(bucket.things);
  if (collected.refs.length) {
    const runtime = byModule.get("runtime") ?? { things: [], refs: [] };
    runtime.refs.push(...collected.refs);
    byModule.set("runtime", runtime);
  }
  return { byModule, labels: collected.labels, owners: collected.owners, errors };
}

export function readTests(
  files: readonly { readonly testFile: string; readonly source: string }[],
  prove?: (id: FeatureId, testFiles: readonly string[]) => boolean,
): { tests: Map<FeatureId, TestState>; filesByFeature: Map<FeatureId, string[]>; errors: string[] } {
  const filesByFeature = new Map<FeatureId, string[]>();
  const errors: string[] = [];
  for (const { testFile, source } of files) {
    let ids: FeatureId[];
    try {
      ids = taggedFeatures(source);
    } catch (error) {
      errors.push(`${testFile}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    for (const id of ids) filesByFeature.set(id, [...filesByFeature.get(id) ?? [], testFile]);
  }
  const tests = new Map<FeatureId, TestState>();
  for (const [id, list] of filesByFeature) tests.set(id, prove?.(id, list) ? "passed" : "named");
  return { tests, filesByFeature, errors };
}

export function formatFeature(row: FeatureView): string {
  const meta = [row.state, row.level ?? "main", ...(row.solo ? [`solo: ${row.solo}`] : [])].join("; ");
  const items = row.items.map(it =>
    `  ${it.kind}:${it.id}  ${it.name.zh} / ${it.name.en}  at ${it.at}${it.handler ? `  fn ${it.handler}` : ""}`);
  return [
    `${row.id}  ${row.zh} / ${row.en}  [${meta}]`,
    `  ${row.what}`,
    ...(row.platforms !== undefined ? [`  platforms: ${formatPlatforms(row.platforms)}`] : []),
    ...(row.from.length ? [`  from: ${row.from.join(", ")}`] : []),
    ...items,
  ].join("\n");
}

export function check(input: RegistryInput, release = false) {
  const { modules, words, released, awaited, live, rows: frozenRows, old, tools = [], tests, partial = false, readFile } = input;
  const errors: string[] = [];
  const names = new Map<string, string>();
  const labels: (Name & { at: string })[] = [];
  const soloLabels: (Name & { at: string })[] = [];
  const known = (key: OldKey) => released.has(key) || awaited.has(key);

  const checkName = (value: Name, kind: string | null, at: string, shown = true) => {
    if (!text(value?.zh) || !text(value?.en)) return void errors.push(`${at}: give both a Chinese and an English name`);
    if (shown) labels.push({ zh: value.zh, en: value.en, at });
    if (!kind) return;
    for (const side of ["zh", "en"] as const) {
      const key = `${kind}/${side}/${fold(value[side])}`;
      const first = names.get(key);
      if (first) errors.push(`${at}: ${first} is already called "${value[side]}"; merge them or say the difference`);
      else names.set(key, at);
    }
  };

  const checkPrefix = (kind: Kind | "feature", id: string, moduleId: string) => {
    if (!idShape.test(id) || (!id.startsWith(moduleId + ".") && !known(orbitKey(kind, id)))) {
      errors.push(`${kind}:${id}: a new ID is ${moduleId}.<short-name>`);
    }
  };

  const moduleIds = new Set<string>();
  const home = new Map<FeatureId, string>();
  const featureById = new Map<FeatureId, Feature>();
  const there = new Map<OldKey, string>();
  const claims = new Map<OldKey, string>();
  const takeover: Takeover[] = [];
  const renamedLivesOn: RenamedLivesOn[] = [];
  const strippedCache = new Map<string, string | null>();
  const readStripped = (repoPath: string): string | null => {
    if (!readFile) return null;
    if (strippedCache.has(repoPath)) return strippedCache.get(repoPath)!;
    const raw = readFile(repoPath);
    const val = raw === null ? null : stripComments(raw);
    strippedCache.set(repoPath, val);
    return val;
  };
  const casesCache = new Map<string, readonly { readonly title: string; readonly body: string }[]>();
  const readCases = (repoPath: string, source: string) => {
    const cached = casesCache.get(repoPath);
    if (cached) return cached;
    const cases = testCasesOf(source);
    casesCache.set(repoPath, cases);
    return cases;
  };
  const refsToCheck: { moduleId: string; needs: readonly string[]; at: string; target: Ref; soft?: boolean }[] = [];
  const itemsByFeature = new Map<FeatureId, { thing: Declaration; at: string }[]>();
  const resolvedNames = new Map<Ref, Name>();
  const handlers = new Map<Ref, string>();

  for (const m of modules) {
    if (!slug.test(m.id) || moduleIds.has(m.id)) errors.push(`module:${m.id}: use a unique lowercase module ID`);
    moduleIds.add(m.id);
    checkName(m, "module", `module:${m.id}`, m.shown !== false);
    if (m.shown !== false && m.features.some(f => f.solo !== "hidden") && text(m.zh) && text(m.en)) {
      soloLabels.push({ zh: m.zh, en: m.en, at: `module:${m.id}` });
    }
    for (const copy of m.labels ?? []) checkName(copy, null, copy.at ?? `${m.id}/labels`);

    let prevFeature = "";
    const anyPlatforms = m.features.some(f => f.platforms !== undefined);
    for (const f of m.features) {
      if (prevFeature && f.id < prevFeature) {
        errors.push(`${m.id}/features: keep features in the order of their IDs (${f.id} comes before ${prevFeature})`);
      }
      prevFeature = f.id;
      const at = `${m.id}/features#${f.id}`;
      const extra = Object.keys(f).filter(k => !featureFields.has(k));
      if (extra.length || !text(f.what) || (f.solo !== undefined && !soloProduct.test(f.solo)) || (f.level !== undefined && f.level !== "advanced")) {
        errors.push(`${at}: keep only id, zh, en, what, optional code, refs, solo ("hidden" or "changed: …"), level ("advanced"), platforms and platformsZh`);
      }
      if (f.platforms !== undefined) validatePlatforms(f.platforms, at, errors);
      else if (release) errors.push(`${at}: give platforms ("all" or platform exceptions) before release`);
      else if (anyPlatforms) {
        errors.push(`${at}: give platforms; ${m.id} already names platforms on another feature, so finish every row of ${m.id}`);
      }
      validatePlatformsZh(f.platformsZh, f.platforms, at, errors);
      checkPrefix("feature", f.id, m.id);
      if (home.has(f.id)) errors.push(`${f.id}: in ${home.get(f.id)} and in ${m.id}; keep one`);
      else {
        home.set(f.id, m.id);
        featureById.set(f.id, f);
        there.set(orbitKey("feature", f.id), m.id);
      }
      checkName(f, "feature", f.id);
      if (m.shown !== false && f.solo !== "hidden" && text(f.zh) && text(f.en)) {
        soloLabels.push({ zh: f.zh, en: f.en, at: f.id });
      }
    }
  }

  const claim = (key: OldKey, by: string, entry: Takeover, expectedKind?: Kind) => {
    if (!known(key)) errors.push(`${by}: no released version has ${key}`);
    else if (expectedKind) {
      const parsed = parseOldKey(key);
      if (!parsed || parsed.kind !== expectedKind) errors.push(`${by}: ${key} has kind ${parsed?.kind ?? "unknown"}, not ${expectedKind}`);
    }
    if (claims.has(key)) errors.push(`${key}: claimed by ${claims.get(key)} and by ${by}; choose one`);
    else {
      claims.set(key, by);
      takeover.push(entry);
    }
  };

  for (const m of modules) {
    for (const need of m.needs) {
      if (!moduleIds.has(need)) errors.push(`module:${m.id}: needs unknown module "${need}"`);
    }
  }
  const waits = new Map(modules.map(m => [m.id, new Set(m.needs.filter(need => moduleIds.has(need)))]));
  for (let free = true; free;) {
    free = false;
    for (const [id, needs] of waits) {
      if ([...needs].every(need => !waits.has(need))) {
        waits.delete(id);
        free = true;
      }
    }
  }
  if (waits.size) errors.push(`modules: need each other in a circle: ${[...waits.keys()].join(", ")}`);

  for (const m of modules) {
    const file = m.contractFile ?? `src/contracts/${m.id}.ts`;
    for (const copy of m.labels ?? []) {
      const at = copy.at ?? `${m.id}/labels`;
      if (copy.feature) {
        const feat = featureById.get(copy.feature);
        if (!feat) errors.push(`${at}: name an existing feature, not ${copy.feature}`);
        else if (feat.solo !== "hidden" && text(copy.zh) && text(copy.en)) {
          soloLabels.push({ zh: copy.zh, en: copy.en, at });
        }
      } else if (text(copy.zh) && text(copy.en)) {
        soloLabels.push({ zh: copy.zh, en: copy.en, at });
      }
    }

    let prevThing = "";
    for (const t of m.things) {
      if (prevThing && t.id < prevThing) {
        errors.push(`${m.id}/things: keep declarations in the order of their IDs (${t.id} comes before ${prevThing})`);
      }
      prevThing = t.id;
      if (!kindSet.has(t.kind)) {
        errors.push(`${t.kind}:${t.id}: ${t.kind} is not one of the nine declared kinds`);
        continue;
      }
      const ref: Ref = `${t.kind}:${t.id}`;
      const oKey = orbitKey(t.kind, t.id);
      if (!freeId.has(t.kind)) checkPrefix(t.kind, t.id, m.id);
      else if (!text(t.id) || /\s/.test(t.id) || t.id.startsWith("orbit:")) {
        errors.push(`${ref}: give a non-empty ID without whitespace or host prefix`);
      }
      if (there.has(oKey)) errors.push(`${ref}: declared by ${there.get(oKey)} and by ${m.id}; keep one`);
      else there.set(oKey, m.id);

      const owner = home.get(t.feature);
      if (!owner) errors.push(`${ref}: name an existing feature, not ${t.feature}`);
      else if (!t.anyFeatureModule && owner !== m.id && !m.needs.includes(owner)) {
        errors.push(`${ref}: serves ${t.feature} in ${owner}, which ${m.id} does not need`);
      }

      const feat = featureById.get(t.feature);
      if (t.kind === "command") {
        if (operationOf(t) === `operation:${t.id}`) {
          if (t.name !== undefined) errors.push(`${ref}: remove name; a command has the name of its operation`);
          refsToCheck.push({ moduleId: m.id, needs: m.needs, at: ref, target: `operation:${t.id}` });
        } else if (t.name) {
          checkName(t.name, "operation", ref);
          resolvedNames.set(ref, t.name);
          if (m.shown !== false && feat?.solo !== "hidden" && text(t.name.zh) && text(t.name.en)) {
            soloLabels.push({ zh: t.name.zh, en: t.name.en, at: ref });
          }
        } else {
          errors.push(`${ref}: give it a name; only a command with the ID of its operation inherits one`);
        }
      } else {
        const called = t.name ?? (feat ? { zh: feat.zh, en: feat.en } : undefined);
        if (uniqueByKind.has(t.kind)) {
          if (called) checkName(called, t.kind, ref, t.name !== undefined);
        } else if (t.name !== undefined) {
          checkName(t.name, null, ref, true);
        }
        if (m.shown !== false && feat?.solo !== "hidden" && t.name !== undefined && text(t.name.zh) && text(t.name.en)) {
          soloLabels.push({ zh: t.name.zh, en: t.name.en, at: ref });
        }
        if (called) resolvedNames.set(ref, { zh: called.zh, en: called.en });
      }

      if (t.handler) handlers.set(ref, t.handler);
      for (const target of t.refs ?? []) refsToCheck.push({ moduleId: m.id, needs: m.needs, at: ref, target });
      for (const target of t.softRefs ?? []) refsToCheck.push({ moduleId: m.id, needs: m.needs, at: ref, target, soft: true });
      for (const from of t.replaces ?? []) claim(from, ref, { from, to: ref }, t.kind);
      if (owner) itemsByFeature.set(t.feature, [...itemsByFeature.get(t.feature) ?? [], { thing: t, at: t.at ?? `${file}#${ref}` }]);
    }
    for (const r of m.refs ?? []) refsToCheck.push({ moduleId: m.id, needs: m.needs, at: r.at, target: r.target });
  }

  for (const { moduleId, needs, at, target, soft } of refsToCheck) {
    const colon = target.indexOf(":");
    const kind = target.slice(0, colon) as Kind;
    const id = target.slice(colon + 1);
    const targetMod = kindSet.has(kind) ? there.get(orbitKey(kind, id)) : undefined;
    if (!targetMod) errors.push(`${at}: declare ${target} or fix the reference`);
    else if (!soft && targetMod !== moduleId && !needs.includes(targetMod)) {
      errors.push(`${at}: uses ${target} in ${targetMod}, which ${moduleId} does not need`);
    }
  }

  for (const tool of tools) {
    const ref = `tool:${tool.id}`;
    for (const from of tool.replaces ?? []) claim(from, ref, { from, to: `feature:${tool.feature}` });
  }

  const hasRegisteredSuccessor = (ref: string): ref is SuccessorRef => {
    const colon = ref.indexOf(":");
    if (colon <= 0) return false;
    const kind = ref.slice(0, colon);
    const id = ref.slice(colon + 1);
    if (kind === "feature") return home.has(id as FeatureId);
    return kindSet.has(kind) && there.has(orbitKey(kind as Kind, id));
  };

  const went = new Map<string, readonly FeatureId[]>();
  for (const row of old) {
    const { old: key, to, why, reader, test: testRef, successor, source, fromContract } = row;
    const extra = Object.keys(row).filter(k => !oldFields.has(k));
    if (extra.length) errors.push(`${key}: unknown field(s) in old.jsonl: ${extra.join(", ")}`);
    const targets: FeatureId[] = to === undefined ? [] : Array.isArray(to) ? [...to] : [to];
    if (went.has(key)) errors.push(`${key}: appears twice in old.jsonl; keep one`);
    else went.set(key, targets);

    const hasLivesOn = reader !== undefined || testRef !== undefined || successor !== undefined;
    if (frozenRows.has(key)) {
      if (hasLivesOn || source !== undefined) {
        errors.push(`${key}: origin rows use only old, to, and why`);
      }
      if (targets.length ? !targets.every(t => home.has(t)) : !text(why)) {
        errors.push(`${key}: point it at an existing feature or say why it goes`);
      }
      continue;
    }

    if (hasLivesOn) {
      if (targets.length || why !== undefined || source !== undefined) {
        errors.push(`${key}: lives-on rows use reader, test, and optional successor (not to, why, or source)`);
      }
      let readerActive: string | null = null;
      let readerDropped = "";
      let testSource: string | null = null;
      if (!text(reader)) {
        errors.push(`${key}: lives-on row requires reader as "<file>#<symbol>"`);
      } else {
        const hash = reader.indexOf("#");
        const file = hash > 0 ? reader.slice(0, hash) : "";
        const sym = hash > 0 ? reader.slice(hash + 1) : "";
        if (hash < 0 || reader.indexOf("#", hash + 1) >= 0 || !safeRepoPath(file) || !file.startsWith("Obsidian/orbit/src/") || !/\.(?:ts|tsx|mts|js|mjs)$/.test(file) || !symbolShape.test(sym)) {
          errors.push(`${key}: reader "${reader}" must be "Obsidian/orbit/src/<file>#<symbol>"`);
        } else if (isDroppedListReader(file, sym)) {
          errors.push(`${key}: reader "${reader}" points to a dropped-item list, not an active reader`);
        } else if (readFile) {
          const raw = readFile(file);
          if (raw === null) {
            errors.push(`${key}: reader file "${file}" does not exist in the repository`);
          } else {
            const stripped = readStripped(file);
            if (stripped !== null) {
              const split = splitDroppedBlocks(file, stripped);
              readerActive = split.active;
              readerDropped = split.dropped;
            }
            if (!hasDeclaredSymbol(raw, sym)) {
              errors.push(`${key}: reader symbol "${sym}" is not declared in "${file}"`);
            } else if (isStringNameList(stripComments(raw), sym.split(".")[0] ?? sym)) {
              errors.push(`${key}: reader "${reader}" points to a constant name list, not an active reader`);
            }
          }
        }
      }
      if (!text(testRef)) {
        errors.push(`${key}: lives-on row requires test as "<test-file>#<probe>"`);
      } else {
        const hash = testRef.indexOf("#");
        const file = hash > 0 ? testRef.slice(0, hash) : "";
        const probe = hash > 0 ? testRef.slice(hash + 1) : "";
        if (hash < 0 || !safeRepoPath(file) || !file.startsWith("Obsidian/orbit/test/") || !/\.test\.(?:ts|mts|cts|js|mjs|cjs)$/.test(file) || !text(probe) || probe.trim().length < 2) {
          errors.push(`${key}: test "${testRef}" must be "Obsidian/orbit/test/<file>.test.<ext>#<probe>"`);
        } else if (readFile) {
          testSource = readStripped(file);
          if (testSource === null) {
            errors.push(`${key}: test file "${file}" does not exist in the repository`);
          } else {
            const cases = readCases(file, testSource);
            if (!cases.length) {
              errors.push(`${key}: test file "${file}" defines no test() or it() cases`);
            } else if (!testSource.includes(probe)) {
              errors.push(`${key}: test probe "${probe}" not found in "${file}"`);
            } else if (!cases.some(one => one.title.includes(probe) || one.body.includes(probe))) {
              errors.push(`${key}: test probe "${probe}" is outside any test() or it() case in "${file}"`);
            }
          }
        }
      }
      let validSuccessor = false;
      let normalizedSuccessor: SuccessorValue | undefined;
      if (successor !== undefined) {
        if (Array.isArray(successor)) {
          if (!successor.length) {
            errors.push(`${key}: successor list cannot be empty`);
          } else {
            const seenSucc = new Set<string>();
            let allOk = true;
            for (const item of successor) {
              if (!text(item) || !hasRegisteredSuccessor(item)) {
                errors.push(`${key}: successor "${String(item)}" is not a declared item or feature`);
                allOk = false;
              } else if (seenSucc.has(item)) {
                errors.push(`${key}: duplicate successor "${item}"`);
                allOk = false;
              } else {
                seenSucc.add(item);
              }
            }
            if (allOk) {
              validSuccessor = true;
              normalizedSuccessor = successor as readonly SuccessorRef[];
            }
          }
        } else if (!text(successor) || !hasRegisteredSuccessor(successor)) {
          errors.push(`${key}: successor "${String(successor)}" is not a declared item or feature`);
        } else {
          validSuccessor = true;
          normalizedSuccessor = successor;
        }
      }
      const fixed = fixedPartOf(key as OldKey);
      const droppedPart = readFile && readerActive !== null && readerDropped
        ? literalPartsOf(key as OldKey).find(part => !containsKey(readerActive!, part) && containsKey(readerDropped, part))
        : undefined;
      if (droppedPart) {
        errors.push(`${key}: reader "${reader}" only lists "${droppedPart}" as dropped/left, not as an active reader`);
      }
      const hasLiteral = Boolean(fixed) && Boolean(readerActive?.includes(fixed) || testSource?.includes(fixed));
      if (readFile && readerActive !== null && testSource !== null && !hasLiteral) {
        if (!validSuccessor) {
          errors.push(`${key}: fixed part "${fixed}" does not appear in reader or test; name a registered successor`);
        } else if (known(key as OldKey)) {
          renamedLivesOn.push({ old: key as OldKey, successor: normalizedSuccessor!, reader: reader!, test: testRef! });
        }
      } else if (validSuccessor && known(key as OldKey)) {
        renamedLivesOn.push({ old: key as OldKey, successor: normalizedSuccessor!, reader: reader ?? "", test: testRef ?? "" });
      }
      claim(key as OldKey, "old.jsonl", {
        from: key as OldKey,
        reader: reader ?? "",
        test: testRef ?? "",
        ...(successor ? { successor } : {}),
      });
      continue;
    }

    if (targets.length ? !targets.every(t => home.has(t)) : !text(why)) {
      errors.push(`${key}: point it at an existing feature or say why it goes`);
    }
    const parsedOld = parseOldKey(key);
    if (known(key as OldKey) && targets.length && parsedOld?.kind !== "feature") {
      errors.push(`${key}: put ${key} in replaces on its successor instead of old.jsonl`);
    }
    if (!targets.length && !fromContract && parsedOld && (parsedOld.product === "team" || parsedOld.product === "personal")) {
      if (!text(source) || !sourceShape.test(source)) {
        errors.push(`${key}: retiring a released key in old.jsonl requires a verifiable source (owner:<rev>#<id> or doc:<path>#<anchor>)`);
      } else if (source.startsWith("doc:") && readFile) {
        const docPath = source.slice(4, source.indexOf("#"));
        if (!safeRepoPath(docPath) || readFile(docPath) === null) {
          errors.push(`${key}: retirement source file "${docPath}" does not exist in the repository`);
        }
      }
    }
    const entry: Takeover = targets.length
      ? { from: key as OldKey, to: targets.length === 1 ? `feature:${targets[0]!}` : targets.map(t => `feature:${t}` as const) }
      : { from: key as OldKey, why: why ?? "", ...(source && !fromContract ? { source } : {}) };
    claim(key as OldKey, "old.jsonl", entry);
  }

  for (const [key, by] of claims) {
    if (there.has(key)) errors.push(`${key}: still declared, so ${by} cannot replace or retire it`);
  }

  if (!partial) {
    for (const row of frozenRows) {
      if (!went.has(row)) errors.push(`${row}: map this old row in old.jsonl to a feature or say why it goes`);
    }
  }

  for (const key of [...released, ...(release ? awaited : [])]) {
    if (live.has(key)) {
      if (claims.has(key)) errors.push(`${key}: remove the old registration in the change that claims it`);
    } else if (!there.has(key) && !claims.has(key)) {
      errors.push(`${key}: released and gone; add it to replaces on its successor or retire it with why in old.jsonl`);
    }
  }

  const find = finder(words);
  const byId = new Map(words.map(w => [w.id, w]));
  const say = (at: string, wordId: string, as: string) => {
    const word = byId.get(wordId);
    errors.push(`${at}: say ${word?.zh} / ${word?.en}, not "${as}"`);
  };
  for (const { at, zh, en } of labels) {
    for (const hit of [...find(zh), ...find(en)]) if (hit.kind === "not") say(at, hit.id, hit.as);
  }
  for (const hit of mismatches(words, labels)) say(hit.label.at, hit.id, hit.as);
  for (const hit of teamOnlyHits(words, soloLabels)) {
    const word = byId.get(hit.id);
    errors.push(`${hit.label.at}: "${hit.as}" (${word?.zh} / ${word?.en}) is team-only; hide this feature in solo (solo: "hidden") or use solo wording`);
  }

  for (const id of tests.keys()) {
    if (!home.has(id)) errors.push(`tests: ${id} is not a feature; update or remove the test tag`);
  }

  const fromByFeature = new Map<FeatureId, string[]>();
  for (const [key, targets] of went) {
    for (const target of targets) fromByFeature.set(target, [...fromByFeature.get(target) ?? [], key]);
  }

  const declarations = Map.groupBy([...itemsByFeature.values()].flat(), ({ thing }) => `${thing.kind}:${thing.id}`);
  const links = codeLinks(input, featureById, errors);
  const rows: FeatureView[] = [];
  for (const [id, module] of home) {
    const f = featureById.get(id)!;
    const state = !tests.has(id) ? "open" : tests.get(id) === "passed" ? "proven" : "tested";
    if (release && state !== "proven") errors.push(`${id}: ${state}; no passing test proves it`);
    const targets = new Set(itemsByFeature.get(id));
    if (f.refs !== undefined && (!Array.isArray(f.refs) || !f.refs.length)) errors.push(`${id}: refs must be a non-empty list of declared items`);
    else for (const ref of f.refs ?? []) {
      const found = declarations.get(ref);
      if (!found || found.length !== 1) errors.push(`${id}: expected one declaration for ${ref}`);
      else targets.add(found[0]!);
    }
    const items: ItemView[] = [...targets].map(({ thing: t, at }) => {
      const ref: Ref = `${t.kind}:${t.id}`;
      const opRef = operationOf(t);
      const name = t.kind === "command"
        ? (resolvedNames.get(ref) ?? (opRef ? resolvedNames.get(opRef) : undefined) ?? { zh: f.zh, en: f.en })
        : (resolvedNames.get(ref) ?? { zh: f.zh, en: f.en });
      const handler = t.handler ?? (opRef ? handlers.get(opRef) : undefined);
      return { kind: t.kind, id: t.id, name, at, ...(handler ? { handler } : {}) };
    });
    items.push(...(links.get(id) ?? []));
    if (!items.length) errors.push(`${id}: link the feature to a declaration or give its code as src/path.ts#symbol`);
    rows.push({ ...f, module, state, from: fromByFeature.get(id) ?? [], items });
  }

  takeover.sort((a, b) => a.from < b.from ? -1 : a.from > b.from ? 1 : 0);
  renamedLivesOn.sort((a, b) => a.old < b.old ? -1 : a.old > b.old ? 1 : 0);
  return { errors, rows, takeover, renamedLivesOn, names: [...there.keys()], claims };
}

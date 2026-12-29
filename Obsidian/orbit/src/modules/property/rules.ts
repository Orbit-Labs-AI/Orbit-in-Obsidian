import { agentAuthor, type About, type NoteChange, type PageType, type reasons } from "../../contracts/property.ts";
import type { Day } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { editYaml, readYaml, type YamlError, type YamlErrorCode, type YamlMap, type YamlOperation, type YamlValue } from "../../shared/markdown/yaml.ts";
import {
  AGENT_FILE_DROPS, agentLabel, boardKindOf, BOOLEAN_KEYS, DATE_KEYS, dateOf, hasTemplate, isDrawing, isInUse, isKnown,
  KIND_TAGS, LEGACY_REVIEW_DROPS, LIST_KEYS, login, LOGIN_LIST_KEYS, LOGIN_VALUE_KEYS, NUMBER_KEYS, OTHER_NAMES,
  PAGE_TYPES, pageType, person, rankOf, SCHEME_FIELDS, tagKey, tagText,
} from "./names.ts";
import { ownerNames } from "./owner.ts";
import type { Choice, NoteAt, Plan, Rules, Scheme, SetValues } from "./parts.ts";
import { isSaid } from "./said.ts";

const MOST = 500;
const CONTROL = /[\x00-\x1f]/;

export const emptyChoice: Choice = { tags: new Set(), properties: new Set() };

const hasOwn = (record: Readonly<Record<string, unknown>>, key: string): boolean =>
  Object.hasOwn(record, key) && record[key] !== undefined;

export function headOf(text: string): {
  readonly bom: string;
  readonly hasHead: boolean;
  readonly before: string;
  readonly raw: string;
  readonly body: string;
  readonly eol: string;
} {
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const span = parse(text).properties;
  if (!span) {
    const eol = /\r\n?|\n/.exec(text)?.[0] ?? "\n";
    return { bom, hasHead: false, before: bom, raw: "", body: text.slice(bom.length), eol };
  }
  const raw = text.slice(span.body.from, span.body.to);
  const open = text.slice(bom.length, span.body.from);
  const eol = /(?:\r\n?|\n)$/.exec(raw || open)![0];
  const afterClose = span.to + (/^(?:\r\n?|\n)/.exec(text.slice(span.to, span.to + 2))?.[0].length ?? 0);
  return { bom, hasHead: true, before: text.slice(0, afterClose), raw, body: text.slice(afterClose), eol };
}

function mapYamlError(code: YamlErrorCode): keyof typeof reasons {
  if (code === "duplicate-key") return "duplicate";
  if (
    code === "comment-unsafe" || code === "unsupported-entry" || code === "alias-conflict" ||
    code === "verification-failed" || code === "rename-conflict" || code.startsWith("limit-")
  ) return "unclear";
  return "unreadable";
}

export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((item, i) => Object.is(item, b[i]));
}

function isEmptyValue(value: YamlValue | undefined): boolean {
  return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
}

function uniqueBy<T>(items: readonly T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>(), out: T[] = [];
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function canonical(field: string, raw: unknown, mode: "read" | "tidy" | "set"): YamlValue | undefined {
  if (raw === null || raw === undefined || raw === "") return null;
  if (hasTemplate(raw)) return undefined;
  if (DATE_KEYS.has(field)) return dateOf(raw) ?? undefined;
  if (LOGIN_VALUE_KEYS.has(field)) return person(raw) ?? undefined;
  if (LOGIN_LIST_KEYS.has(field)) {
    const parts = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[\s,]+/).filter(Boolean) : null;
    if (parts === null) return undefined;
    if (!Array.isArray(raw) && !parts.length) return null;
    const ids: string[] = [];
    for (const item of parts) {
      const id = field === "Author" ? login(item)
        : field === "orbit_notify_senders" && typeof item === "string" && item.trim().replace(/^@/, "").toLowerCase() === "all" ? "all"
        : person(item);
      if (!id) return undefined;
      ids.push(id);
    }
    const deduped = uniqueBy(ids, item => item);
    return deduped.length <= MOST ? deduped : undefined;
  }
  if (field === "Types") {
    const parts = Array.isArray(raw) ? raw : typeof raw === "string" ? (raw.trim() ? [raw] : []) : null;
    if (parts === null) return undefined;
    if (!Array.isArray(raw) && !parts.length) return null;
    const matched = new Set<PageType>();
    for (const item of parts) {
      const kind = pageType(item);
      if (!kind) return undefined;
      matched.add(kind);
    }
    return PAGE_TYPES.filter(item => matched.has(item));
  }
  if (field === "Agent") {
    const parts = Array.isArray(raw) ? raw : typeof raw === "string" ? (raw.trim() ? [raw] : []) : null;
    if (parts === null) return undefined;
    if (!Array.isArray(raw) && !parts.length) return null;
    const labels: string[] = [];
    for (const item of parts) {
      const label = agentLabel(item);
      if (!label) return undefined;
      labels.push(label);
    }
    const deduped = uniqueBy(labels, item => item);
    if (deduped.length > MOST) return undefined;
    return mode === "tidy"
      ? deduped.filter(label => label.includes(" · ") || !deduped.some(other => other.startsWith(`${label} · `)))
      : deduped;
  }
  if (field === "tags") {
    const parts = Array.isArray(raw) ? raw : typeof raw === "string" && !CONTROL.test(raw) ? raw.split(/[\s,]+/).filter(Boolean) : null;
    if (parts === null) return undefined;
    if (!Array.isArray(raw) && !parts.length) return null;
    const items: string[] = [];
    for (const item of parts) {
      if (typeof item !== "string" || CONTROL.test(item)) return undefined;
      const clean = tagText(item);
      if (!clean) return undefined;
      items.push(clean);
    }
    return uniqueBy(items, tagKey);
  }
  if (field === "cssclasses") {
    const parts = Array.isArray(raw) ? raw : typeof raw === "string" && !CONTROL.test(raw) ? raw.split(/[\s,]+/).filter(Boolean) : null;
    if (parts === null) return undefined;
    if (!Array.isArray(raw) && !parts.length) return null;
    const items: string[] = [];
    for (const item of parts) {
      if (typeof item !== "string" || CONTROL.test(item) || !item.trim()) return undefined;
      items.push(item.trim());
    }
    return uniqueBy(items, item => item);
  }
  if (field === "aliases") {
    if (typeof raw === "string") {
      if (raw.includes(",") || CONTROL.test(raw)) return undefined;
      return raw.trim() ? [raw] : null;
    }
    if (!Array.isArray(raw)) return undefined;
    const items: string[] = [];
    for (const item of raw) {
      if (typeof item !== "string" || CONTROL.test(item) || !item.trim()) return undefined;
      items.push(item);
    }
    return uniqueBy(items, item => item);
  }
  if (field === "sources" || field === "orbit_related") {
    if (typeof raw === "string") {
      if (CONTROL.test(raw)) return undefined;
      return raw.trim() ? [raw] : null;
    }
    if (!Array.isArray(raw)) return undefined;
    const items: string[] = [];
    for (const item of raw) {
      if (typeof item !== "string" || CONTROL.test(item) || !item.trim()) return undefined;
      items.push(item);
    }
    return uniqueBy(items, item => item);
  }
  if (NUMBER_KEYS.has(field)) {
    const n = typeof raw === "string" && /^-?\d+$/.test(raw.trim()) ? Number(raw.trim()) : raw;
    return typeof n === "number" && Number.isSafeInteger(n) ? n : undefined;
  }
  if (BOOLEAN_KEYS.has(field)) {
    return raw === true || raw === "true" ? true : raw === false || raw === "false" ? false : undefined;
  }
  return typeof raw === "string" && !CONTROL.test(raw) ? raw : undefined;
}

function formatExample(value: YamlValue | undefined): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value.replace(/\s+/g, " ").trim().slice(0, 200);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return value
      .filter(item => item !== null && item !== "")
      .map(item => typeof item === "object" ? JSON.stringify(item) : String(item))
      .join(", ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 200);
  }
  return Object.entries(value)
    .map(([k, v]) => `${k}: ${typeof v === "object" && v !== null ? JSON.stringify(v) : String(v ?? "")}`)
    .join(", ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

function rawFormats(raw: string, eol: string): Map<string, { readonly flowList: boolean; readonly quotedScalar: boolean }> {
  const map = new Map<string, { readonly flowList: boolean; readonly quotedScalar: boolean }>();
  if (!raw) return map;
  const trimmed = raw.endsWith(eol) ? raw.slice(0, -eol.length) : raw;
  const parsed = readYaml(trimmed);
  if (!parsed.ok) return map;
  for (const entry of parsed.entries) {
    const firstLine = trimmed.slice(entry.from, entry.to).split(/\r\n?|\n/, 1)[0] ?? "";
    const colon = firstLine.indexOf(":");
    const rest = colon >= 0 ? firstLine.slice(colon + 1).trimStart() : "";
    map.set(entry.key, {
      flowList: rest.startsWith("["),
      quotedScalar: rest.startsWith("'") || rest.startsWith('"'),
    });
  }
  return map;
}

function missingFields(scheme: Scheme, values: Readonly<Record<string, unknown>>): string[] {
  return SCHEME_FIELDS[scheme].filter(key => !hasOwn(values, key) || values[key] === null);
}

function ownEntries(keys: readonly string[], values: Readonly<YamlMap>): readonly { readonly name: string; readonly value: string }[] {
  return keys.filter(key => !isInUse(key)).map(name => ({ name, value: formatExample(values[name]) }));
}

function currentTags(values: Readonly<YamlMap>): readonly string[] {
  const parsed = hasOwn(values, "tags") ? canonical("tags", values["tags"], "tidy") : null;
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
}

function unchangedPlan(before: string, refused: Plan["refused"], missing: readonly string[] = [], kept: readonly string[] = [], tags: readonly string[] = [], own: Plan["own"] = []): Plan {
  return { refused, before, after: before, changes: [], kept, missing, tags, own };
}

/** A line of the properties is one further down in the note, where the dashes stand above them. */
const inNote = (says: string, above: number) => says.replace(/(\b[Ll]ine |第 )(\d+)/g, (_, word: string, line: string) => word + (Number(line) + above));
/** The note stays as it is, and the person hears what is in the way and where. */
const stuck = (before: string, { code, message, line }: YamlError, ...rest: Parameters<typeof unchangedPlan> extends [unknown, unknown, ...infer More] ? More : never): Plan =>
{
  const above = before ? 1 : 0;
  return { ...unchangedPlan(before, mapYamlError(code), ...rest), stands: { says: { zh: inNote(message.zh, above), en: inNote(message.en, above) }, line: line === null ? null : line + above } };
};

function aliasMapFor(scheme: Scheme): Map<string, { readonly target: string; readonly rank: number }> {
  const targets = ["added", "updated", "aliases", "tags", "cssclasses"];
  if (scheme === "four" || scheme === "seven") targets.push("Agent", "Types");
  if (scheme === "seven") targets.push("Author", "Owner", "Reviewer");
  const map = new Map<string, { readonly target: string; readonly rank: number }>();
  for (const target of targets) {
    map.set(target.toLowerCase(), { target, rank: -1 });
    const aliases = OTHER_NAMES[target] ?? [];
    for (let i = 0; i < aliases.length; i++) {
      const lower = aliases[i]!.toLowerCase();
      if (!map.has(lower)) map.set(lower, { target, rank: i });
    }
  }
  return map;
}

const agentAliasWorks = (value: YamlValue): boolean =>
  value === null || (Array.isArray(value) && value.every(item => typeof item === "string" && item.split(" · ").filter(part => part.trim()).length > 1));

export function read(note: Pick<NoteAt, "path" | "scheme">, values: Readonly<Record<string, unknown>>): About {
  if (note.scheme === "none") {
    return { path: note.path, added: null, updated: null, agents: null, types: null, people: null, unclear: [] };
  }
  const unclear: string[] = [];
  const mark = (name: string) => { if (!unclear.includes(name)) unclear.push(name); };
  const readKey = <T>(key: string, field: string): T | null => {
    if (!hasOwn(values, key)) return null;
    const raw = values[key];
    if (raw === null || raw === "") return null;
    const parsed = canonical(field, raw, "read");
    if (parsed === undefined) {
      mark(key);
      return null;
    }
    return parsed as T;
  };

  const added = readKey<Day>("added", "added");
  const updated = readKey<Day>("updated", "updated");
  const hasFour = note.scheme === "four" || note.scheme === "seven";
  const agents = hasFour ? readKey<string[]>("Agent", "Agent") : null;
  const types = hasFour ? readKey<PageType[]>("Types", "Types") : null;

  if (note.scheme !== "seven") {
    return { path: note.path, added, updated, agents, types, people: null, unclear };
  }

  const authorKey = hasOwn(values, "Author") ? "Author" : hasOwn(values, "orbit_author") ? "orbit_author" : null;
  const authors = authorKey ? readKey<string[]>(authorKey, "Author") : null;

  let owner: string | null = null;
  const [canonicalOwner, legacyOwner, legacyAuthor] = ownerNames as readonly [string, string, string];
  if (hasOwn(values, canonicalOwner)) {
    owner = readKey<string>(canonicalOwner, "Owner");
  } else if (hasOwn(values, legacyOwner)) {
    owner = readKey<string>(legacyOwner, "Owner");
  } else if (!hasOwn(values, "Author") && hasOwn(values, legacyAuthor)) {
    const raw = values[legacyAuthor];
    if (raw !== null && raw !== "") {
      if (login(raw) === agentAuthor) owner = null;
      else {
        const who = person(raw);
        if (who) owner = who;
        else mark(legacyAuthor);
      }
    }
  }

  const reviewerKey = hasOwn(values, "Reviewer") ? "Reviewer" : hasOwn(values, "orbit_reviewers") ? "orbit_reviewers" : null;
  const reviewers = reviewerKey ? readKey<string[]>(reviewerKey, "Reviewer") : null;

  return { path: note.path, added, updated, agents, types, people: { authors, owner, reviewers }, unclear };
}

export function set(note: NoteAt, values: SetValues): Plan {
  const head = headOf(note.text);
  if (note.scheme === "none") return unchangedPlan(head.before, null);
  if (isDrawing(note.path)) return unchangedPlan(head.before, "drawing");

  const readRes = editYaml(note.text, []);
  if (!readRes.ok) return stuck(head.before, readRes.error);
  if (isDrawing(note.path, readRes.keys)) return unchangedPlan(head.before, "drawing");

  const allowed = new Set(SCHEME_FIELDS[note.scheme]);
  const setOrder = ["added", "updated", "Author", "Owner", "Agent", "Reviewer", "Types"] as const;
  const currentKeys = [...readRes.keys];
  const ops: YamlOperation[] = [];
  const changes: NoteChange[] = [];

  for (const key of setOrder) {
    if (!allowed.has(key) || !Object.hasOwn(values, key) || values[key] === undefined) continue;
    const rawNext = values[key];
    let next: YamlValue;
    if (key === "Owner" && rawNext === null) {
      const hasOwnerSource = ownerNames.some(name => hasOwn(readRes.values, name));
      if (!hasOwnerSource) continue;
      if (hasOwn(readRes.values, "Owner") && readRes.values["Owner"] === null) continue;
      next = null;
    } else {
      const normalized = canonical(key, rawNext, "set");
      if (normalized === undefined || (normalized === null && rawNext !== null)) {
        return unchangedPlan(head.before, "unclear", missingFields(note.scheme, readRes.values), [], currentTags(readRes.values), ownEntries(readRes.keys, readRes.values));
      }
      next = normalized;
    }

    const exists = currentKeys.includes(key);
    if (exists && sameValue(readRes.values[key], next)) continue;
    if (exists) {
      ops.push({ kind: "set", key, value: next });
    } else {
      const before = currentKeys.find(existing => rankOf(existing) > rankOf(key));
      ops.push(before !== undefined ? { kind: "set", key, value: next, before } : { kind: "set", key, value: next });
      const at = before !== undefined ? currentKeys.indexOf(before) : currentKeys.length;
      currentKeys.splice(at, 0, key);
    }
    changes.push({ what: "set", name: key });
  }

  if (!ops.length) {
    return unchangedPlan(head.before, null, missingFields(note.scheme, readRes.values), [], currentTags(readRes.values), ownEntries(readRes.keys, readRes.values));
  }

  const res = editYaml(note.text, ops);
  if (!res.ok) {
    return stuck(head.before, res.error, missingFields(note.scheme, readRes.values), [], currentTags(readRes.values), ownEntries(readRes.keys, readRes.values));
  }
  const after = res.text.slice(0, res.text.length - head.body.length);
  const changed = after !== head.before;
  return {
    refused: null,
    before: head.before,
    after,
    changes: changed ? changes : [],
    kept: [],
    missing: missingFields(note.scheme, res.values),
    tags: currentTags(res.values),
    own: ownEntries(res.keys, res.values),
  };
}

export function tidy(note: NoteAt, choice: Choice): Plan {
  const head = headOf(note.text);
  if (note.scheme === "none") return unchangedPlan(head.before, null);
  if (isDrawing(note.path)) return unchangedPlan(head.before, "drawing");

  const readRes = editYaml(note.text, []);
  if (!readRes.ok) return stuck(head.before, readRes.error);
  if (isDrawing(note.path, readRes.keys)) return unchangedPlan(head.before, "drawing");
  if (!head.hasHead) return unchangedPlan(head.before, null, [...SCHEME_FIELDS[note.scheme]]);

  const formats = rawFormats(head.raw, head.eol);
  const schemeFields = new Set(SCHEME_FIELDS[note.scheme]);
  const hasFour = note.scheme === "four" || note.scheme === "seven";
  const hasSeven = note.scheme === "seven";
  const isBoard = hasSeven && boardKindOf(note.path, readRes.values) !== null;
  const aliases = aliasMapFor(note.scheme);
  const droppedTags = new Set([...choice.tags].map(tagKey));

  const kept: string[] = [];
  const markKept = (name: string) => { if (!kept.includes(name)) kept.push(name); };
  const changes: NoteChange[] = [];
  const touchedTargets = new Set<string>();
  const toRemove = new Set<string>();
  const toRename = new Map<string, string>();
  const toSet = new Map<string, YamlValue>();
  const toReformat = new Map<string, string>();

  interface GroupState {
    readonly ownKey: string | null;
    readonly primarySource: string | null;
    value: YamlValue | undefined;
    readonly unclear: boolean;
  }
  const grouped = new Map<string, string[]>();
  const remaining = new Set<string>();
  const droppedEarly = new Set<string>();

  for (const key of readRes.keys) {
    if (note.scheme === "dates") {
      if (AGENT_FILE_DROPS.has(key) || ((key === "Author" || key === "Owner") && isEmptyValue(readRes.values[key]))) {
        toRemove.add(key);
        droppedEarly.add(key);
        changes.push({ what: "removed", name: key });
        continue;
      }
    }
    if (hasSeven) {
      if (LEGACY_REVIEW_DROPS.has(key)) {
        toRemove.add(key);
        droppedEarly.add(key);
        changes.push({ what: "removed", name: key });
        continue;
      }
      if (key === "status" && readRes.values[key] === "approved") {
        toRemove.add(key);
        droppedEarly.add(key);
        changes.push({ what: "removed", name: key });
        continue;
      }
      if (isBoard && key === "origin") {
        toRemove.add(key);
        droppedEarly.add(key);
        changes.push({ what: "removed", name: key });
        continue;
      }
    }
    const mapped = aliases.get(key.toLowerCase());
    if (mapped) {
      const list = grouped.get(mapped.target) ?? [];
      list.push(key);
      grouped.set(mapped.target, list);
    } else {
      remaining.add(key);
    }
  }

  let ownerFromOrbitAuthor: string | null = null;
  if (hasSeven && hasOwn(readRes.values, "orbit_author") && !hasOwn(readRes.values, "Author") && !hasOwn(readRes.values, "Owner") && !hasOwn(readRes.values, "orbit_owner")) {
    ownerFromOrbitAuthor = person(readRes.values["orbit_author"]);
  }

  const states = new Map<string, GroupState>();
  const foldOrder = ["added", "updated", "Author", "Owner", "Agent", "Reviewer", "Types", "aliases", "tags", "cssclasses"];

  for (const target of foldOrder) {
    const keys = grouped.get(target) ?? [];
    if (!keys.length && !(target === "Owner" && ownerFromOrbitAuthor)) continue;
    const ownKey = keys.includes(target) ? target : null;
    const rest = keys
      .filter(k => k !== target)
      .sort((a, b) => aliases.get(a.toLowerCase())!.rank - aliases.get(b.toLowerCase())!.rank);

    let value: YamlValue | undefined = ownKey !== null ? canonical(target, readRes.values[ownKey], "tidy") : null;
    if (ownKey !== null && value === undefined) {
      markKept(target);
      for (const aliasKey of rest) {
        remaining.add(aliasKey);
        if (aliasKey.startsWith("orbit_")) markKept(aliasKey);
      }
      states.set(target, { ownKey, primarySource: ownKey, value: undefined, unclear: true });
      continue;
    }

    let primarySource: string | null = ownKey;
    const isList = LIST_KEYS.has(target);
    let anyFolded = false;

    for (const aliasKey of rest) {
      const raw = readRes.values[aliasKey];
      const next = canonical(target, raw, "tidy");
      const validAlias = next !== undefined && (target !== "Agent" || agentAliasWorks(next));
      if (!validAlias) {
        remaining.add(aliasKey);
        if (aliasKey.startsWith("orbit_")) markKept(aliasKey);
        continue;
      }
      if (target === "Owner") {
        if (next === null) {
          toRemove.add(aliasKey);
          changes.push({ what: "removed", name: aliasKey });
        } else if (value === null) {
          value = next;
          if (primarySource === null) {
            primarySource = aliasKey;
            toRename.set(aliasKey, target);
          } else {
            toRemove.add(aliasKey);
          }
          changes.push({ what: "renamed", name: aliasKey, to: target });
          touchedTargets.add(target);
          anyFolded = true;
        } else {
          toRemove.add(aliasKey);
          changes.push({ what: "removed", name: aliasKey });
        }
        continue;
      }
      const compatible = next === null || value === null || isList || sameValue(value, next);
      if (!compatible) {
        remaining.add(aliasKey);
        continue;
      }
      if (next !== null) {
        value = value !== null && isList && Array.isArray(value) && Array.isArray(next)
          ? canonical(target, [...value, ...next], "tidy")!
          : next;
      }
      const shouldKeepEmptyAlias = next === null && value === null && schemeFields.has(target) && primarySource === null;
      if (primarySource === null && (next !== null || shouldKeepEmptyAlias)) {
        primarySource = aliasKey;
        toRename.set(aliasKey, target);
      } else {
        toRemove.add(aliasKey);
      }
      if (next !== null || shouldKeepEmptyAlias) {
        changes.push({ what: "renamed", name: aliasKey, to: target });
        touchedTargets.add(target);
        anyFolded = true;
      } else {
        changes.push({ what: "removed", name: aliasKey });
      }
    }

    if (target === "Owner" && ownerFromOrbitAuthor && value === null) {
      value = ownerFromOrbitAuthor;
      changes.push({ what: "renamed", name: "orbit_author", to: "Owner" });
      touchedTargets.add("Owner");
      anyFolded = true;
    }

    if (ownKey === null && !anyFolded && value === null && primarySource === null) continue;
    states.set(target, { ownKey, primarySource, value, unclear: false });
  }

  const addedState = states.get("added");
  const updatedState = states.get("updated");
  const hasUnparsedUpdatedAlias = [...remaining].some(key => aliases.get(key.toLowerCase())?.target === "updated");
  if (
    addedState && !addedState.unclear && typeof addedState.value === "string" &&
    (!updatedState || (!updatedState.unclear && isEmptyValue(updatedState.value))) &&
    !hasUnparsedUpdatedAlias
  ) {
    if (updatedState) updatedState.value = addedState.value;
    else states.set("updated", { ownKey: null, primarySource: null, value: addedState.value, unclear: false });
    changes.push({ what: "filled", name: "updated" });
    touchedTargets.add("updated");
  }

  let listedTags: string[] = [];
  const tagsState = states.get("tags");
  if (tagsState && !tagsState.unclear && Array.isArray(tagsState.value)) {
    let tags = tagsState.value.filter((item): item is string => typeof item === "string");
    if (hasSeven) {
      const peopleTags = tags.filter(tag => /^people\//i.test(tag));
      if (peopleTags.length) {
        tags = tags.filter(tag => !/^people\//i.test(tag));
        for (const tag of peopleTags) changes.push({ what: "tag", name: tag });
        touchedTargets.add("tags");
      }
    }
    const typesState = states.get("Types");
    if (hasFour && !typesState?.unclear) {
      for (const { tag, type, same } of KIND_TAGS) {
        const marks = tags.filter(item => tagKey(item) === tag || tagKey(item).startsWith(`${tag}/`));
        if (!marks.length) continue;
        tags = tags.filter(item => !marks.includes(item));
        const existingTypes = Array.isArray(typesState?.value) ? typesState.value.filter((v): v is PageType => typeof v === "string") : [];
        if (!existingTypes.some(item => same.includes(item))) {
          const nextTypes = canonical("Types", [...existingTypes, type], "tidy")!;
          if (typesState) typesState.value = nextTypes;
          else states.set("Types", { ownKey: null, primarySource: null, value: nextTypes, unclear: false });
          touchedTargets.add("Types");
        }
        for (const mark of marks) changes.push({ what: "renamed", name: `#${mark}`, to: "Types" });
        touchedTargets.add("tags");
      }
    }

    const keys = tags.map(tagKey);
    const parentDropped = tags.filter(tag => keys.some(other => other.startsWith(`${tagKey(tag)}/`)));
    const withoutParents = tags.filter(tag => !parentDropped.includes(tag));
    listedTags = withoutParents;
    const choiceDropped = withoutParents.filter(tag => droppedTags.has(tagKey(tag)));
    const allDropped = [...parentDropped, ...choiceDropped];
    if (allDropped.length) {
      tags = withoutParents.filter(tag => !choiceDropped.includes(tag));
      for (const tag of allDropped) changes.push({ what: "tag", name: tag });
      touchedTargets.add("tags");
    }
    tagsState.value = tags;
  }

  for (const [target, state] of states) {
    if (state.unclear) continue;
    const isModel = schemeFields.has(target);
    const empty = isEmptyValue(state.value);
    if (empty) {
      if (!isModel) {
        if (state.primarySource !== null) {
          toRename.delete(state.primarySource);
          toRemove.add(state.primarySource);
          if (!touchedTargets.has(target)) changes.push({ what: "removed", name: target });
        }
        continue;
      }
      if (state.ownKey !== null && isEmptyValue(readRes.values[state.ownKey])) continue;
      if (state.primarySource !== null && state.ownKey === null && isEmptyValue(readRes.values[state.primarySource])) continue;
    }

    const finalValue = state.value!;
    const sourceKey = state.primarySource;
    const sourceRaw = sourceKey !== null ? readRes.values[sourceKey] : undefined;
    const format = sourceKey !== null ? formats.get(sourceKey) : undefined;
    const needsFlowToBlock = sourceKey !== null && LIST_KEYS.has(target) && Array.isArray(finalValue) && finalValue.length > 0 && Boolean(format?.flowList);
    const needsUnquoteDate = sourceKey !== null && DATE_KEYS.has(target) && typeof finalValue === "string" && Boolean(format?.quotedScalar);

    if (needsFlowToBlock || needsUnquoteDate) {
      toReformat.set(sourceKey, target);
      toSet.set(target, finalValue);
    } else if (sourceKey === null || !sameValue(sourceRaw, finalValue)) {
      toSet.set(target, finalValue);
      if (!touchedTargets.has(target) && sourceKey !== null) changes.push({ what: "set", name: target });
    }
  }

  const own: { readonly name: string; readonly value: string }[] = [];
  for (const key of readRes.keys) {
    if (!remaining.has(key) || droppedEarly.has(key)) continue;
    const raw = readRes.values[key];
    if (!isInUse(key)) {
      own.push({ name: key, value: formatExample(raw) });
      if (choice.properties.has(key)) {
        toRemove.add(key);
        changes.push({ what: "removed", name: key });
      }
      continue;
    }
    if (!isKnown(key)) continue;
    if (key === "orbit_owner" || key === "orbit_author" || key === "orbit_reviewers") continue;
    const normalized = canonical(key, raw, "tidy");
    if (normalized === undefined) {
      markKept(key);
      continue;
    }
    if (isEmptyValue(normalized)) {
      if (!schemeFields.has(key)) {
        toRemove.add(key);
        changes.push({ what: "removed", name: key });
      }
      continue;
    }
    const format = formats.get(key);
    const needsFlowToBlock = LIST_KEYS.has(key) && Array.isArray(normalized) && normalized.length > 0 && Boolean(format?.flowList);
    const needsUnquoteDate = DATE_KEYS.has(key) && typeof normalized === "string" && Boolean(format?.quotedScalar);
    if (needsFlowToBlock || needsUnquoteDate) {
      toReformat.set(key, key);
      toSet.set(key, normalized);
    } else if (!sameValue(raw, normalized)) {
      toSet.set(key, normalized);
      changes.push({ what: "set", name: key });
    }
  }

  let working = note.text;
  const reformattedTargets = new Set<string>();
  if (toReformat.size > 0) {
    const batch = editYaml(working, [...toReformat.keys()].map(key => ({ kind: "set" as const, key, value: null })));
    if (batch.ok) {
      working = batch.text;
      for (const target of toReformat.values()) reformattedTargets.add(target);
    } else {
      for (const [sourceKey, target] of toReformat) {
        const single = editYaml(working, [{ kind: "set", key: sourceKey, value: null }]);
        if (single.ok) {
          working = single.text;
          reformattedTargets.add(target);
        }
      }
    }
  }

  const ops: YamlOperation[] = [];
  for (const [from, to] of toRename) ops.push({ kind: "rename", from, to });
  for (const key of toRemove) ops.push({ kind: "remove", key });
  for (const [key, value] of toSet) ops.push({ kind: "set", key, value });
  const sortRank = (key: string) => hasOwn(readRes.values, key) && hasTemplate(readRes.values[key]) ? rankOf("") : rankOf(key);
  ops.push({ kind: "order", order: (a, b) => sortRank(a) - sortRank(b) });

  const res = editYaml(working, ops);
  if (!res.ok) {
    return stuck(head.before, res.error, missingFields(note.scheme, readRes.values), kept, listedTags, own);
  }

  const after = res.text.slice(0, res.text.length - head.body.length);
  if (after === head.before) {
    return unchangedPlan(head.before, null, missingFields(note.scheme, res.values), kept, listedTags, own);
  }

  for (const target of reformattedTargets) {
    if (!touchedTargets.has(target) && !changes.some(c => c.name === target)) {
      changes.push({ what: "format", name: target });
    }
  }
  const survivingBefore = readRes.keys.filter(key => res.keys.includes(key));
  const survivingAfter = res.keys.filter(key => readRes.keys.includes(key));
  if (survivingBefore.join("\n") !== survivingAfter.join("\n") || !changes.length) {
    changes.push({ what: "order", name: "" });
  }

  return {
    refused: null,
    before: head.before,
    after,
    changes,
    kept,
    missing: missingFields(note.scheme, res.values),
    tags: listedTags,
    own,
  };
}

export const rules: Rules = { tidy, set, read, isSaid };

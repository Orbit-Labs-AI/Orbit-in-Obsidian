import { MOST, type PageType } from "../../contracts/property.ts";
import type { YamlValue } from "../../shared/markdown/yaml.ts";
import {
  agentLabel, BOOLEAN_KEYS, DATE_KEYS, dateOf, hasTemplate, login, LOGIN_LIST_KEYS, LOGIN_VALUE_KEYS,
  NUMBER_KEYS, PAGE_TYPES, pageType, person, tagKey, tagText,
} from "./names.ts";

const CONTROL = /[\x00-\x1f]/;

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

export function canonical(field: string, raw: unknown, mode: "read" | "tidy" | "set"): YamlValue | undefined {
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
  if (field === "aliases" || field === "sources" || field === "orbit_related") {
    if (typeof raw === "string") {
      if (CONTROL.test(raw) || field === "aliases" && raw.includes(",")) return undefined;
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

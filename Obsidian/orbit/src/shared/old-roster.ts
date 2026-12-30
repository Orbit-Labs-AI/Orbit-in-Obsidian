const GITHUB_LOGIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,38})$/i;

export type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly kind: "newer" | "damaged"; readonly detail: string; readonly schema?: number };

export interface ParsedLegacySync {
  readonly schema: 1;
  readonly maintainers: readonly string[];
}

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

export function normalizeGitHubLogin(value: unknown): string | null {
  return typeof value === "string" && GITHUB_LOGIN_RE.test(value) ? value.toLowerCase() : null;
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

export function emptyLegacyRoster(raw: string): boolean {
  const parsed = parseLegacySyncJson(raw);
  return parsed.ok ? !parsed.value.maintainers.length : /^\s*\{\s*\}\s*$/.test(raw);
}

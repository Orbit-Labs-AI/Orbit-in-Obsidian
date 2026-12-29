import { Refusal, type Json, type Type } from "../kernel/index.ts";

export type Params = Readonly<Record<string, string>>;
type Link<T> = { readonly id: string; readonly data: { readonly kind: string; readonly invokes: { readonly does: string; readonly input: Type<T> }; readonly input?: Json } };
const prefix = "obsidian://orbit?";
export const short = (id: string) => id.replace(/\.link$/, "");
const unsafe = /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}\u00AD\u180E\u200B\u2060-\u2064\u206A-\u206F\uFEFF\uFFF9-\uFFFB\uFFFD<>\\]|^(?:\/|[a-z]:|[a-z][\w+.-]*:\/\/)|(?:^|\/)\.\.(?:\/|$)/iu;
export const safe = (value: unknown): boolean => typeof value === "string"
  ? !unsafe.test(value)
  : !value || typeof value !== "object" || Object.entries(value).every(([key, item]) => !["__proto__", "prototype", "constructor"].includes(key) && safe(key) && safe(item));

export function bounded(params: Params) {
  const entries = Object.entries(params);
  return entries.length <= 32 && entries.every(([key, value]) => /^[a-z][\w.-]{0,79}$/i.test(key) && typeof value === "string" && value.length <= (key === "view" ? 8000 : 1024));
}

function parseQuery(address: string): Params | null {
  if (!address.startsWith(prefix) || address.length > 100_000 || /#|%(?![\da-f]{2})/i.test(address)) return null;
  const query = address.slice(prefix.length);
  if (!query) return null;
  const parsed: Record<string, string> = Object.create(null);
  for (const part of query.split("&")) {
    const eq = part.indexOf("=");
    if (eq <= 0) return null;
    const key = decodeURIComponent(part.slice(0, eq)), value = decodeURIComponent(part.slice(eq + 1));
    if (Object.hasOwn(parsed, key)) return null;
    parsed[key] = value;
  }
  return parsed;
}

export function readLink<T>(way: Link<T>, address: string | Params): T | null {
  try {
    const params = typeof address === "string" ? parseQuery(address) : address;
    if (!params) return null;
    const { open, vault, ...fields } = params, { invokes, input, kind } = way.data;
    if (kind !== "link" || invokes.does !== "read" || !bounded(params) || !open || open !== short(way.id) || vault !== undefined && (!vault || !safe(vault))) return null;
    const given = Object.fromEntries(Object.entries(fields).map(([key, raw]) => [key, key !== "view" && invokes.input.fields?.[key]?.check(raw).ok ? raw : JSON.parse(raw)]));
    if (!safe(given)) return null;
    const found = invokes.input.check({ ...given, ...input as object });
    return found.ok ? found.value : null;
  } catch { return null; }
}

export function linkAddress<T>(way: Link<T>, input: T, vault: string): string {
  const pairs: [string, string][] = [["open", short(way.id)]];
  for (const [key, value] of Object.entries(input as object)) {
    if (value !== undefined) pairs.push([key, key !== "view" && typeof value === "string" ? value : JSON.stringify(value)]);
  }
  pairs.push(["vault", vault]);
  const address = prefix + pairs.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join("&");
  if (readLink(way, address) === null) throw new Refusal("invalid", { zh: "无法创建这个链接。", en: "This link can't be created." });
  return address;
}

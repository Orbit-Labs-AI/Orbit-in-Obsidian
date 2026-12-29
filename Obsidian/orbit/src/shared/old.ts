import { isDay } from "./day.ts";

export interface Remark {
  readonly is: "damaged" | "value" | "version" | "words" | "link" | "decided" | "guess" | "later";
  readonly says: { readonly zh: string; readonly en: string };
  readonly words?: string;
  readonly path?: string;
  readonly line?: number;
  readonly endLine?: number;
  readonly id?: string;
  readonly field?: string;
}

export function uninterrupted<A extends unknown[], T>(steps: (...args: A) => Generator<void, T>) {
  return (...args: A): T => {
    const work = steps(...args);
    let step = work.next();
    while (!step.done) step = work.next();
    return step.value;
  };
}

export async function inTurns<T>(work: Generator<void, T>, pause: () => Promise<void>): Promise<T> {
  let step = work.next(), done = 0;
  while (!step.done) {
    if (++done % 32 === 0) await pause();
    step = work.next();
  }
  return step.value;
}

export function *oldLines(text: string) {
  let line = 0;
  for (const words of text.split(/\r?\n/)) {
    line++;
    if (!words.trim()) continue;
    let value: unknown;
    try { value = JSON.parse(words); } catch { value = null; }
    yield { words, value, line };
  }
}

export const deviceSilence = 180 * 86_400_000;
export const oldTeamLayouts = [
  ["Collaboration", "team/", "state/"],
  ["Agent/collaboration", "", ""],
  ["Collaboration", "", ""],
] as const;

export const hiddenEvent = /^\.orbit-collab\/events\/(?:[a-z0-9_-]+\/)?[a-z0-9_-]+\.json$/i;
export const oldFolderMarker = "orbit-member-folder.json";
export const isOldMarker = (path: string) => path.endsWith("/" + oldFolderMarker);
export const oldTeamConfig = /^Tools\/obsidian\/(?:(?:projects|sync|protection|collaboration-plugins|team-plugins|access)\.json|allowed_signers)$/i;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const fold = (name: string) => name.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
export const oneLine = (text: string) => text.replace(/\s+/gu, " ").trim();
export const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
export const shorten = (text: string, most: number) => text.length <= most ? text : text.slice(0, most).replace(/[\ud800-\udbff]$/, "").trimEnd();
export const canonical = (value: unknown): string => Array.isArray(value) ? "[" + value.map(canonical).join() + "]" : plain(value)
  ? "{" + Object.keys(value).filter(name => value[name] !== undefined).sort().map(name => JSON.stringify(name) + ":" + canonical(value[name])).join() + "}" : JSON.stringify(value) ?? "null";

const TIME = /^(\d{4}-\d\d-\d\d)(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?)(?:\s*(Z|GMT|UTC|[+-](?:[01]\d|2[0-3]):?[0-5]\d))?)?$/i;
const isLoose = (moment: string) => { const match = TIME.exec(moment.trim()); return !!match?.[2] && !match[3]; };
export function timeOf(moment: string): number {
  const [, day, clock = "00:00", zone = "Z"] = TIME.exec(moment.trim()) ?? [];
  return isDay(day) ? Date.parse(day + "T" + clock + (/^[+-]/.test(zone) ? zone : "Z")) : NaN;
}
export const isZoneDeciding = (a: string, b: string) => (isLoose(a) || isLoose(b)) && Math.abs(timeOf(a) - timeOf(b)) <= 26 * 3_600_000;

interface FieldType {
  readonly json: object; readonly merges?: string; readonly maybe?: true; readonly empty?: unknown; readonly member?: FieldType; readonly keyOf?: (member: any) => string;
  check(value: unknown): { readonly ok: true; readonly value: unknown } | { readonly ok: false };
}
export type Fitted = (field: string, how: "shortened" | "left", words: string) => void;
export function fit<V extends object>(fields: Readonly<Record<string, unknown>>, values: V, tell: Fitted): V {
  const words = (value: unknown) => typeof value === "string" ? value : canonical(value);
  return Object.fromEntries(Object.entries(values).map(([field, value]) => {
    const type = fields[field] as FieldType, { maxLength = 0, maxItems = 0 } = type.json as { maxLength?: number; maxItems?: number }, read = type.check(value);
    if (read.ok || (value === null && type.maybe)) return [field, read.ok ? read.value : null];
    if (type.merges === "each" && Array.isArray(value)) {
      const kept = new Map<string, unknown>(), left: unknown[] = [];
      for (const one of value) {
        const sound = type.member!.check(one), key = sound.ok ? type.keyOf!(sound.value) : "";
        if (sound.ok && kept.has(key) ? canonical(kept.get(key)) !== canonical(one) : !sound.ok || kept.size >= maxItems) left.push(one);
        else if (sound.ok) kept.set(key, sound.value);
      }
      if (left.length) tell(field, "left", left.map(words).join("\n"));
      return [field, [...kept.values()]];
    }
    const short = typeof value === "string" && value.length > maxLength ? type.check(shorten(value, maxLength)) : read;
    tell(field, short.ok ? "shortened" : "left", words(value));
    return [field, short.ok ? short.value : type.maybe ? null : type.empty];
  })) as V;
}

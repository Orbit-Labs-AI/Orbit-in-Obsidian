export interface Member { readonly login?: string; readonly id?: string; readonly label?: string; readonly alias?: string; readonly aliases?: readonly string[] }
export interface Roster { readonly names: ReadonlyMap<string, ReadonlySet<string>>; readonly lengths: readonly number[]; readonly everyone: readonly string[] }
export interface People { readonly logins: readonly string[]; readonly unclear: readonly string[] }
interface Mentioned extends People { readonly rest: string }

const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/, HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const NAME = /(?<=^|[^\p{L}\p{N}_@/\\.+-]|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])@(?:\{([^{}\r\n]+)\}|([\p{L}\p{N}_-]+)(?![\p{L}\p{N}_/-]|\.[\p{L}\p{N}]))/gu;
const LATIN = /^([A-Za-z0-9_-]+)(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])/u;
const keyOf = (name: string) => name.trim().normalize("NFKC").toLowerCase();
const isEveryone = (name: string) => ["all", "everyone", "所有人"].includes(keyOf(name).replace(/^@/, ""));
const once = (all: readonly string[]) => [...new Set(all)];

export function rosterOf(members: readonly Member[]): Roster {
  const names = new Map<string, Set<string>>(), everyone: string[] = [];
  for (const { id, login, label, alias, aliases = [] } of members) {
    const own = (id || login || "").toLowerCase();
    if (!LOGIN.test(own)) continue;
    everyone.push(own);
    for (const name of [own, label, alias, ...aliases]) if (name?.trim()) names.set(keyOf(name), (names.get(keyOf(name)) ?? new Set()).add(own));
  }
  return { names, everyone: once(everyone), lengths: once([...names.keys()].filter(name => HAN.test(name)).map(name => String(name.length))).map(Number).sort((a, b) => b - a) };
}
export const nobody = rosterOf([]);

export const loginOf = (value: unknown) => { const login = typeof value === "string" ? value.trim().replace(/^@/, "").toLowerCase() : ""; return LOGIN.test(login) ? login : null; };

function named(name: string, { names, everyone }: Roster): People | null {
  if (isEveryone(name)) return { logins: everyone, unclear: everyone.length ? [] : [name] };
  const known = names.get(keyOf(name));
  if (known) return known.size === 1 ? { logins: [...known], unclear: [] } : { logins: [], unclear: [name] };
  return LOGIN.test(keyOf(name)) ? { logins: [keyOf(name)], unclear: [] } : null;
}
export function mentioned(text: string, roster: Roster, mark?: (from: number, to: number) => void): Mentioned {
  const logins: string[] = [], unclear: string[] = [];
  let rest = "", last = 0;
  if (text.includes("@")) for (const { 0: whole, 1: braced, 2: bare, index } of text.matchAll(NAME)) {
    const token = braced ?? bare!, starts = braced === undefined ? [LATIN.exec(token)?.[1] ?? "", ...(token.startsWith("所有人") ? ["所有人"] : []), ...roster.lengths.map(length => length < token.length ? token.slice(0, length) : "")] : [];
    const found = [token, ...starts].map(name => name ? { name, people: named(name, roster) } : null).find(one => one?.people);
    if (!found) { if (HAN.test(token) || braced) unclear.push(token); continue; }
    logins.push(...found.people!.logins);
    unclear.push(...found.people!.unclear);
    rest += text.slice(last, index).trimEnd() + " ";
    last = index + (found.name === token ? whole.length : 1 + found.name.length);
    mark?.(index, last);
  }
  return { logins: once(logins), unclear: once(unclear), rest: rest + text.slice(last) };
}

const together = (all: readonly People[]): People => ({ logins: once(all.flatMap(one => one.logins)), unclear: once(all.flatMap(one => one.unclear)) });
export function assigned(value: unknown, roster: Roster): People {
  const entries: unknown[] = Array.isArray(value) ? value : typeof value === "string" ? value.split(/,\s*/).filter(Boolean) : value == null ? [] : [value];
  return together(entries.map((entry): People => {
    if (typeof entry !== "string") return { logins: [], unclear: [String(entry)] };
    if (entry.startsWith("@")) { const found = mentioned(entry, roster); return found.logins.length ? found : { logins: [], unclear: [entry] }; }
    const whole = named(entry, roster);
    if (whole) return whole;
    const words = entry.trim().split(/\s+/), each = words.map(word => named(word, roster));
    return roster.names.size && each.every(one => one) ? together(each as People[]) : { logins: [], unclear: [entry] };
  }));
}
export function editorsIn(value: unknown): People {
  const entries: unknown[] = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\s,]+/).filter(Boolean) : value == null ? [] : [value];
  const read = entries.map(entry => ({ entry, login: isEveryone(String(entry)) ? null : loginOf(entry) }));
  return { logins: once(read.flatMap(one => one.login ?? [])), unclear: read.flatMap(one => one.login ? [] : String(one.entry)) };
}

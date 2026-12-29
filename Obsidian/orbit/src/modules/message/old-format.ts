import { GITHUB_LOGIN as LOGIN, personOfLogin } from "../../contracts/identity.ts";
import type { By } from "../../kernel/index.ts";
import { canonical, plain } from "../../shared/old.ts";

export interface OldFile { readonly kind: "notice" | "address" | "reports"; readonly path: string; readonly text: string | null }

export interface OldName { readonly login: string; readonly agent: null | "all" | { readonly program: string; readonly model: string } }

export interface OldMessage {
  readonly key: `message:${string}`;
  readonly by: By;
  readonly at: string;
  readonly until: string | null;
  readonly title: string;
  readonly text: string;
  readonly to: { readonly is: "known"; readonly names: readonly OldName[] } | { readonly is: "open"; readonly logins: readonly string[] };
  readonly with: readonly OldName[];
  readonly about: { readonly paths: readonly string[]; readonly tasks: readonly string[]; readonly decisions: readonly string[] };
  readonly files: readonly string[];
}

export type AsideWhy = "unreadable" | "too-large" | "garbled" | "newer-version" | "does-not-fit" | "two-texts" | "alone";

export interface Aside { readonly path: string; readonly why: AsideWhy; readonly entry?: number }
export type ReadOld = (files: readonly OldFile[]) => {
  readonly messages: readonly OldMessage[];
  readonly aside: readonly Aside[];
  readonly receipts: ReadonlyMap<string, unknown>;
};

export const oldFileMax = { notice: 1 << 20, address: 1 << 20, reports: 8 << 20 } as const;

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/, BREAK = /[\r\n\u2028\u2029]/, ALL = "*", AGENT = "agent", DAY = 86_400_000;

class Refused extends Error { readonly why: AsideWhy; constructor(why: AsideWhy) { super(why); this.why = why; } }
function need(ok: boolean, why: AsideWhy = "garbled"): asserts ok { if (!ok) throw new Refused(why); }

const only = (v: object, names: string) => Object.keys(v).every(name => names.split(" ").includes(name));

const idOf = (path: string) => (path.split("/").at(-1) ?? "").replace(/\.json$/, "");
const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

const moment = (ms: number): string | null => Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : null;
function time(v: unknown): number {
  need(typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(v));
  const at = Date.parse(v);
  need(Number.isFinite(at) && new Date(v.slice(0, 10)).toISOString().startsWith(v.slice(0, 10)));
  return at;
}
function label(v: unknown): string {
  need(typeof v === "string");
  const words = v.trim().replace(/\s+/g, " ");
  need(words !== "" && words.length <= 80 && !CONTROL.test(words) && !words.includes("@"));
  return words;
}
const program = (v: unknown) => { need(plain(v) && only(v, "harness model")); return { program: label(v["harness"]), model: label(v["model"]) }; };
function texts(v: unknown, longest: number): readonly string[] {
  if (v === undefined) return [];
  need(Array.isArray(v) && v.length <= 20 && v.every(one => typeof one === "string" && one !== "" && one.length <= longest && !CONTROL.test(one)) && new Set(v).size === v.length);
  return v as string[];
}

function json(file: OldFile): Record<string, unknown> {
  need(file.text !== null, "unreadable");
  need(new TextEncoder().encode(file.text).length <= oldFileMax[file.kind], "too-large");
  let v: unknown;
  try { v = JSON.parse(file.text); } catch { throw new Refused("garbled"); }
  need(plain(v));
  need(!(typeof v["schema"] === "number" && v["schema"] > 1), "newer-version");
  return v;
}

function oldName(v: unknown, pattern: boolean): OldName {
  need(plain(v) && only(v, "login agent") && typeof v["login"] === "string");
  const login = v["login"] === ALL ? ALL : v["login"].trim().replace(/^@/, "").toLowerCase();
  need(login === ALL || (LOGIN.test(login) && login !== AGENT));
  const agent = !Object.hasOwn(v, "agent") ? null : v["agent"] === ALL ? "all" : program(v["agent"]);
  need(pattern || (login !== ALL && agent !== "all"));
  return { login, agent };
}

const nameId = ({ login, agent }: OldName) => (agent === null ? login : agent === "all" ? `${login}@*` : `${login}@${agent.program}@${agent.model}`).toLowerCase();
const nameIds = (all: readonly OldName[]) => all.map(nameId).sort().join("\n");

interface Address { readonly path: string; readonly id: string; readonly by: string; readonly from: readonly OldName[] | null; readonly to: readonly OldName[] }
function address(file: OldFile): Address {
  const v = json(file), id = idOf(file.path), by = v["by"];
  need(v["schema"] === 1 && only(v, "schema id at by from to") && v["id"] === id && UUID.test(id) && typeof by === "string" && LOGIN.test(by));
  time(v["at"]);
  const names = (all: unknown, min: number, max: number, pattern: boolean) => {
    need(Array.isArray(all) && all.length >= min && all.length <= max);
    const read = all.map(one => oldName(one, pattern));
    need(new Set(read.map(nameId)).size === read.length);
    return read;
  };
  return { path: file.path, id, by, from: Object.hasOwn(v, "from") ? names(v["from"], 2, 10, false) : null, to: names(v["to"], 1, 50, true) };
}

interface Notice { readonly id: string; readonly same: string; readonly by: string; readonly sender: OldName; readonly logins: readonly string[]; readonly message: Omit<OldMessage, "to" | "with"> }
function notice(file: OldFile): Notice {
  const v = json(file), id = idOf(file.path), by = v["by"], to = v["to"], title = v["title"] ?? "", body = v["body"], sent = v["key"];
  need(v["schema"] === 1 && only(v, "schema id at by authors agent to title body paths tasks decisions key expires") && v["id"] === id && UUID.test(id));
  need(typeof by === "string" && LOGIN.test(by) && by !== AGENT);
  const at = time(v["at"]), named = v["agent"] === undefined ? null : program(v["agent"]), authors = JSON.stringify(v["authors"]), byAgent = authors === JSON.stringify([AGENT, by]);
  need(byAgent || (authors === JSON.stringify([by]) && !named));
  need(Array.isArray(to) && to.length >= 1 && to.length <= 50 && new Set(to).size === to.length && ((to.length === 1 && to[0] === ALL) || to.every(one => typeof one === "string" && LOGIN.test(one))));
  need(typeof title === "string" && title.trim().length <= 120 && !CONTROL.test(title) && !BREAK.test(title.trim()) && typeof body === "string");
  const text = body;
  need(text.trim() !== "" && text.length <= 2_000 && !CONTROL.test(text) && (sent === undefined || (typeof sent === "string" && KEY.test(sent))));
  const until = v["expires"] === undefined ? at + 30 * DAY : time(v["expires"]);
  need(until >= at && until <= at + 90 * DAY);
  const agent = named ? { id: `old:${named.program}`, model: named.model } : { id: "unknown" };
  return {
    id, same: canonical(v), by, logins: to as string[], sender: { login: by, agent: !byAgent ? null : named ?? "all" },
    message: {
      key: `message:${id}`, by: byAgent ? { person: personOfLogin(by), agent } : { person: personOfLogin(by) }, at: v["at"] as string, until: moment(until), title: title.trim(), text,
      about: { paths: texts(v["paths"], 1_024), tasks: texts(v["tasks"], 256), decisions: texts(v["decisions"], 256) }, files: [file.path],
    },
  };
}

const fits = (n: Notice, a: Address) => a.by === n.by
  && (n.logins[0] === ALL ? a.to.some(one => one.login === ALL) :
    a.to.every(one => n.logins.includes(one.login)) && n.logins.every(login => a.to.some(one => one.login === login)))
  && (a.from === null || nameId(a.from[0]!) === nameId(n.sender));

function report(v: unknown, path: string): OldMessage {
  need(plain(v) && typeof v["id"] === "string" && /^[0-9a-f]{64}$/.test(v["id"]) && typeof v["at"] === "number" && typeof v["summary"] === "string" && v["summary"].trim() !== "" && v["summary"].length <= 20_000 && !CONTROL.test(v["summary"]));
  const at = moment(v["at"]);
  need(at !== null);
  return {
    key: `message:${v["id"]}`, by: { person: "me", agent: { id: "unknown" } }, at, until: moment(v["at"] + 30 * DAY), title: "", text: v["summary"],
    to: { is: "known", names: [{ login: "me", agent: null }] }, with: [], about: { paths: texts(v["paths"], 1_024), tasks: texts(v["tasks"], 256), decisions: [] }, files: [path],
  };
}

export const readOld: ReadOld = given => {
  const aside: Aside[] = [], files = [...new Map(given.map(file => [file.path + "\0" + file.text, file])).values()].sort((a, b) => Number(a.path.endsWith("/data.json")) - Number(b.path.endsWith("/data.json")) || byText(a.path, b.path) || byText(a.text ?? "", b.text ?? ""));
  const attempt = <T>(path: string, read: () => T, entry?: number): T | null => {
    try { return read(); } catch (error) { if (!(error instanceof Refused)) throw error; aside.push({ path, why: error.why, ...(entry === undefined ? {} : { entry }) }); return null; }
  };

  const addresses = new Map<string, (Address | null)[]>(), notices = new Map<string, Notice[]>(), found = new Map<string, OldMessage>();
  const put = <T>(into: Map<string, T[]>, id: string, one: T) => void (into.get(id)?.push(one) ?? into.set(id, [one]));
  const keep = (one: OldMessage, entry?: number) => {
    const there = found.get(one.key);
    if (!there) found.set(one.key, one);
    else if (canonical({ ...there, files: 0 }) === canonical({ ...one, files: 0 })) found.set(one.key, { ...there, files: [...new Set([...there.files, ...one.files])] });
    else aside.push({ path: one.files[0]!, why: "two-texts", ...(entry === undefined ? {} : { entry }) });
  };
  const receipts = new Map<string, unknown>();
  for (const file of files) {
    if (file.kind === "address") put(addresses, idOf(file.path), attempt(file.path, () => address(file)));
    else if (file.kind === "notice") { const one = attempt(file.path, () => notice(file)); if (one) put(notices, one.id, one); }
    else for (const [entry, one] of (attempt(file.path, () => {
      const data = json(file), seen = data["receipts"], all = data["notices"] ?? [];
      if (plain(seen)) {
        for (const [id, value] of Object.entries(seen)) if (!receipts.has(id)) receipts.set(id, value);
      } else if (seen !== undefined) aside.push({ path: file.path, why: "garbled" });
      need(Array.isArray(all));
      return all as unknown[];
    }) ?? []).entries()) {
      const read = attempt(file.path, () => report(one, file.path), entry);
      if (read) keep(read, entry);
    }
  }
  for (const [id, all] of notices) {
    const [first] = all as [Notice], others = all.filter(one => one.same !== first.same), named = addresses.get(id) ?? [];
    for (const one of others) aside.push({ path: one.message.files[0]!, why: "two-texts" });
    const usable = named.filter(one => one !== null), fitting = usable.filter(one => fits(first, one));
    for (const one of usable) if (!fitting.includes(one)) aside.push({ path: one.path, why: "does-not-fit" });
    const agreed = new Set(fitting.map(one => `${nameIds(one.to)}\n\n${nameIds(one.from ?? [])}`)).size === 1 && fitting.length === named.length && !others.length;
    if (!agreed && fitting.length > 1) for (const one of fitting.slice(1)) aside.push({ path: one.path, why: "two-texts" });
    const [address] = fitting;
    keep({
      ...first.message, files: [...all.map(one => one.message.files[0]!), ...fitting.map(one => one.path)],
      to: agreed && address ? { is: "known", names: address.to } : { is: "open", logins: first.logins }, with: agreed ? (address?.from ?? []).slice(1) : [],
    });
  }
  for (const [id, all] of addresses) if (!notices.has(id)) for (const one of all) if (one) aside.push({ path: one.path, why: "alone" });
  return { messages: [...found.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || byText(a.key, b.key)), aside, receipts };
};

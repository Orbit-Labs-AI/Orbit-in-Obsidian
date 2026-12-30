import { items, listChanges, type ItemCode, type ItemData } from "../../contracts/detail.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { Refusal, type Act, type Change, type Context, type Eye, type Item, type Json, type Of, type Stamp, type Type } from "../../kernel/index.ts";
import { watchPoint } from "../../shared/points.ts";
import { authorOf } from "../../shared/author.ts";
import { homesOf, type Home } from "./page.ts";
import { recordStamps, stampProof } from "./proof.ts";
import { nameOfField } from "./rules.ts";

export type Entry = Of<typeof listChanges.output>["changes"][number];
type Field = Entry["fields"][number];
type Request = Of<typeof listChanges.input>;

function valueOf(type: Type<unknown>, path: string, raw: unknown, eye: Eye): Json | undefined {
  if (raw === null) return null;
  const member = type.merges === "each";
  const value = member && type.plain && raw === true ? path.slice(path.indexOf("/") + 1) : raw;
  const check = member ? type.of : type;
  if (!check?.check(value).ok) return;
  if (typeof value === "string" && (check.keys || check.of?.keys) && eye.nameOf(value) === value) return;
  return value as Json;
}

function fieldsOf(change: Change, before: Map<string, Change>, home: Home, data: ItemData, context: Context, eye: Eye): Field[] {
  const workspace = context.workspace.kind;
  const rows = new Map<string, Field>();
  for (const [path, value] of Object.entries(change.set)) {
    const field = path.split("/", 1)[0]!, label = data.fields[field], type = home.of.fields[field];
    if (!type || field.startsWith("$") || label?.for && label.for !== workspace) continue;
    const name = label ? nameOfField(label, workspace) : home.labels[field];
    if (!name || !label && !(type.options || type.json.type === "boolean" || type.of?.json.type === "boolean")) continue;
    const to = valueOf(type, path, value, eye);
    if (to === undefined) continue;
    const prior = change.over?.[path]?.[0];
    const from = prior ? valueOf(type, path, before.get(prior)?.set[path], eye) : null;
    const previous = rows.get(field);
    const row = { field, name: context.say(name), known: from !== undefined && previous?.known !== false };
    if (type.merges === "each") {
      const list = (existing: Json | undefined, item: Json | undefined): Json[] => [
        ...Array.isArray(existing) ? existing : [], ...item != null ? [item] : [],
      ];
      rows.set(field, { ...row, from: list(previous?.from, from), to: list(previous?.to, to) });
    } else rows.set(field, { ...row, from: from ?? null, to });
  }
  return [...rows.values()].filter(row => {
    const fits = data.fields[row.field]?.fits;
    return !fits || [row.from, row.to].every(value => value === null || fits(value as never, workspace));
  });
}

function entry(act: Act, change: Change, before: Map<string, Change>, home: Home, data: ItemData, context: Context, eye: Eye, proven: boolean): Entry {
  const { old } = change, stamp = old ? old.made ?? old : act, by = authorOf(stamp);
  const solo = context.workspace.kind === "solo";
  return {
    act: act.act, did: act.op, at: stamp.at ?? null,
    what: change.made ? "created" : !("$gone" in change.set) ? "changed" : change.set.$gone ? "deleted" : "restored",
    source: old ? "import" : act.device === context.device ? "here" : "away",
    by: !proven || !by || solo && !by.agent ? null : { person: by.person, agent: by.agent?.id ?? null },
    reason: old ? "" : act.words ?? "", fields: fieldsOf(change, before, home, data, context, eye),
  };
}

async function provedOf(
  act: Act,
  change: Change,
  standing: ReadonlyMap<string, Stamp>,
  home: Home,
  item: string,
  context: Context,
  eye: Eye,
  identity: Pick<IdentityReads, "proof"> | null | undefined,
  secret: boolean,
): Promise<boolean> {
  const check = { workspace: context.workspace.kind, private: secret, identity };
  const fixed = standing.get(act.act);
  if (fixed) return stampProof(fixed, check).state === "proven";
  if (change.old) return stampProof({ act: act.act, device: act.device, by: act.by, old: change.old }, check).state === "proven";
  if (typeof identity?.proof !== "function") return true;
  const snap = await eye.asOf(home.of, item, act.act);
  const hist = snap?.$.last?.act === act.act ? snap.$.last : snap?.$.made?.act === act.act ? snap.$.made : null;
  return hist !== null && stampProof(hist, check).state === "proven";
}

export function changes(context: Context) {
  let homes = new Map<string, Home>(), kinds: readonly Item<ItemData, ItemCode>[] = [], identityNow: IdentityReads | undefined;
  context.defer(watchPoint(context, identityReads, code => { identityNow = code; }).dispose);
  const ready = Promise.all([
    new Promise<void>(done => context.items(items, all => { kinds = all; done(); })),
    new Promise<void>(done => context.modules(all => { homes = homesOf(all); done(); })),
  ]);
  return async ({ item, after, limit, act }: Request, eye: Eye): Promise<Of<typeof listChanges.output>> => {
    await ready;
    const prefix = item.split(":", 1)[0]!, home = homes.get(prefix), kind = kinds.find(one => one.data.kind === prefix);
    const missing = () => new Refusal("missing", listChanges.refuses.missing);
    if (!home || !kind) throw missing();
    if (!kind.code) await kind.load();
    if (eye.fate(home.of, item) === "unknown") throw missing();
    const { acts, next, since } = await eye.past({ records: [item], most: limit ?? 20, ...after && { before: after }, ...act && { acts: [act] } });
    const target = (act: Act) => act.do.find(c => c.in === home.of.id && c.id === item);
    const lines = acts.flatMap(({ act }) => {
      const change = target(act);
      return change ? [{ act, change }] : [];
    });
    const before = new Map(lines.map(({ act, change }) => [act.act, change]));
    const needed = new Set<string>();
    for (const { change } of lines) for (const ids of Object.values(change.over ?? {})) {
      if (ids[0] && !before.has(ids[0])) needed.add(ids[0]);
    }
    const ids = [...needed];
    for (let i = 0; i < ids.length; i += 100) {
      const prior = await eye.past({ records: [item], acts: ids.slice(i, i + 100), most: 100 });
      for (const { act } of prior.acts) {
        const change = target(act);
        if (change) before.set(act.act, change);
      }
    }
    if (eye.fate(home.of, item) === "unknown") throw missing();
    const row = eye.get(home.of, item) ?? eye.deleted(home.of, item), secret = Boolean(row?.$.private);
    const standing = new Map<string, Stamp>();
    for (const stamp of recordStamps(eye, home.of, item)) if (stamp.act) standing.set(stamp.act, stamp);
    const teamProof = context.workspace.kind === "team" && !secret;
    const changes = await Promise.all(lines.map(async ({ act, change }) => {
      const proven = !teamProof || await provedOf(act, change, standing, home, item, context, eye, identityNow, secret);
      return entry(act, change, before, home, kind.data, context, eye, proven);
    }));
    return { changes, more: next, partial: since !== null };
  };
}

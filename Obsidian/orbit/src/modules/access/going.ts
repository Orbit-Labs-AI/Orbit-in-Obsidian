import { crossings, enforceRules, noteCrossings, places, refusals, type Going, type HeldBack, type PlaceMay, type Touch, type Why } from "../../contracts/access.ts";
import { personOfLogin } from "../../contracts/identity.ts";
import type { Moving, SentChange } from "../../contracts/guard.ts";
import { digest, filesChanged, type By, type Context, type Of, type Tx } from "../../kernel/index.ts";
import { folderKey } from "../../shared/home.ts";
import { policyFile } from "../../shared/old-documents.ts";
import { excepted, ownsVote, peopleBefore, uncertain } from "./exceptions.ts";
import type { Places } from "./places.ts";

const waiting: Why = { code: "not-ready", says: refusals["not-ready"], ask: [], from: null };
const denied = (answer: PlaceMay) => answer.yes ? undefined : answer;
const reserved = /^(?:Orbit-Ob\/(?:log|state|data|migration)\/|\.obsidian\/)/i;

export function paired(files: readonly Moving[], moved: ReadonlyMap<string, string>) {
  const older = new Map<string, string[]>(), pairs = new Map<string, string>();
  for (const file of files) {
    const version = file.previous ?? (file.gone ? file.version : undefined);
    if (!version) continue;
    const found = older.get(version);
    if (found) found.push(file.path);
    else older.set(version, [file.path]);
  }
  for (const file of files) if (!file.gone) {
    const from = file.from ?? moved.get(file.path), prior = file.version && older.get(file.version);
    const source = from ?? (prior && prior.length === 1 ? prior[0] : undefined);
    if (source && source !== file.path) pairs.set(file.path, source);
  }
  return pairs;
}

export function together(pairs: ReadonlyMap<string, string>, refused: ReadonlyMap<string, Why>) {
  const edges = new Map<string, Set<string>>(), result = new Map<string, HeldBack>();
  const tie = (a: string, b: string) => {
    const next = edges.get(a);
    if (next) next.add(b);
    else edges.set(a, new Set([b]));
  };
  for (const [to, from] of pairs) { tie(to, from); tie(from, to); }
  for (const [path, why] of refused) result.set(path, { ...why, path, because: null });
  for (const row of result.values()) for (const path of edges.get(row.path) ?? []) if (!result.has(path))
    result.set(path, { ...row, path, because: row.because ?? row.path });
  return result;
}

const action = (file: Moving): Touch => ({ path: file.path, does: file.gone ? "delete" : file.created ? "create" : "edit" });
type Judgment = Pick<Places, "before">;

export async function judgeBatch(here: Judgment, files: readonly Moving[], by: By, moved: ReadonlyMap<string, string>,
  owns: ReturnType<typeof ownsVote>, signal: AbortSignal, breathe: () => Promise<void>) {
  const refused = new Map<string, Why>(), pairs = paired(files, moved), allowed = new Map<string, string>();
  const pending: { file: Moving; why: Why; before: string }[] = [];
  for (const [i, file] of files.entries()) {
    if (i && i % 256 === 0) await breathe();
    signal.throwIfAborted();
    if (reserved.test(file.path)) continue;
    const touch = action(file);
    const ownerOnly = file.path === "Tools/obsidian/access.json" || policyFile.test(file.path);
    const why = denied(here.before(ownerOnly ? { does: "look-after" } : touch, by, uncertain));
    if (!why) continue;
    if ((why.code === "in-charge" || why.code === "nobody") && !file.created && /\.md$/i.test(file.path)) {
      const before = await file.before?.();
      if (before != null && !before.includes("\0")) {
        if (here.before(touch, by, peopleBefore(before)).yes) continue;
        if (!file.gone && file.after) { pending.push({ file, why, before }); continue; }
      }
    }
    refused.set(file.path, why);
  }
  const names = new Set(files.map(file => file.path));
  for (const [to, from] of pairs) {
    const source = denied(here.before({ does: "delete", path: from }, by, uncertain));
    const target = denied(here.before({ does: "create", path: to }, by, uncertain));
    if (source) refused.set(from, source);
    if (target) refused.set(to, target);
    if (!source && !target && names.has(from) && !refused.has(from) && !refused.has(to)) allowed.set(folderKey(from), to);
  }
  for (const { file, why, before } of pending) {
    signal.throwIfAborted();
    const after = await file.after!();
    if (after == null || !excepted(before, after, by.person, owns, allowed)) refused.set(file.path, why);
  }
  signal.throwIfAborted();
  const all = together(pairs, refused);
  return [...all.values()].filter(row => names.has(row.path));
}

export function outgoing(context: Context, here: Places, local: Map<string, HeldBack>): Going {
  const moved = new Map<string, string>();
  context.hear(filesChanged, ({ moved: moves }) => {
    const prior = new Map(moved);
    for (const { from } of moves) moved.delete(from);
    for (const { from, to, origin, folder } of moves) if (!folder && origin.is !== "carrier") moved.set(to, prior.get(from) ?? from);
  });
  const judge = (files: readonly Moving[], by: By, signal: AbortSignal, moves: ReadonlyMap<string, string>) =>
    judgeBatch(here, files, by, moves, ownsVote(context, by), signal, () => context.work.breathe());
  const audit = async ({ files, person: login, commit, at }: SentChange) => {
    const person = login ? personOfLogin(login) : null;
    if (person && (person === context.me || here.maintains(person))) return;
    const held = await judge(files, { person: person ?? "" }, context.signal, new Map());
    const rows = held.flatMap(({ path, from, code }) => !from || !["locked", "in-charge", "nobody", "protected"].includes(code)
      || path.length > 1_000 || here.scope(path, false) !== "shared" ? [] : [{
        crossing: `crossing:${digest(JSON.stringify([commit, path]))}` as const, path, rule: from, person, commit, at: new Date(at).toISOString(),
      }]).slice(0, 200);
    if (rows.length) await context.work.run({ lane: "soon", keys: ["access:crossings"], from: context.own }, turn => turn.call(noteCrossings, { rows }));
  };
  return {
    watch(changed) {
      const stops = [context.live(places, {}, changed), context.rights(changed)];
      if (context.workspace.kind === "team") stops.push(context.settings([enforceRules], changed));
      return () => { for (const stop of stops) stop(); };
    },
    async send(files, signal) {
      if (!here.all()) return files.map(({ path }) => ({ ...waiting, path, because: null }));
      const held = await judge(files, { person: context.me }, signal, moved);
      local.clear();
      for (const row of held) local.set(row.path, row);
      return held;
    },
    get audit() { return context.workspace.kind === "team" && context.role() === "maintainer" ? audit : undefined; },
  };
}

export function remember(tx: Tx, { rows }: Of<typeof noteCrossings.input>) {
  for (const { crossing, ...row } of rows) if (tx.fate(crossings, crossing) !== "deleted" && !tx.get(crossings, crossing))
    tx.create(crossings, row, { key: crossing });
}

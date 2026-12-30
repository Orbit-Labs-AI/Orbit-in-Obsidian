import { registeredFiles, type FileKey, type FileRegister } from "../../contracts/document.ts";
import {
  archiveDays, archiveFolder, archiveOf, finds, inArchive, kept, limits, listFinds, listMoves, moves, noteLinks, outcomes, states,
  type Find, type Listed, type Loose, type MoveState,
} from "../../contracts/lifecycle.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import type { Reference, References } from "../../contracts/reference.ts";
import {
  digest, files, type AnyCollection, type Context, type Eye, type Item, type Look, type Of, type Rec, type Revision,
} from "../../kernel/index.ts";
import { creditedAuthor, type CreditContext } from "../../shared/record-credit.ts";

type Result = Of<typeof listFinds.output>;
export type Issue = Result["files"][number];
type Lost = Loose["files"][number];
type Source = Item<Record<never, never>, References>;
type Provider = { module: string; read: References };

export interface Check {
  context: Context;
  register: FileRegister;
  sources(): readonly Source[];
  ready(): boolean;
  listIssues?(eye: Eye): Promise<readonly Issue[]>;
  readonly identity?: IdentityReads | undefined;
}

type LostFile = { lost: Lost; source: Rec<typeof registeredFiles> };
type Actions = { archive?: Reference; remove?: Reference };
interface Match {
  id: string;
  module: string;
  actions: Actions;
  linked: LostFile[];
  private: boolean;
  kept: Revision | undefined;
}
export interface Candidate extends Actions {
  row: Loose;
  private: boolean;
  revisions: readonly Revision[];
}

export async function providers(check: Check) {
  return Promise.all(check.sources().map(async item => ({ module: item.module, read: item.code ?? await item.load() })));
}

function singlePass(look: Look): Look {
  const rows = new Map<AnyCollection, readonly unknown[]>();
  return {
    ...look,
    all<C extends AnyCollection>(of: C, scope?: "shared"): Iterable<Rec<C>> {
      if (scope) return look.all(of, scope);
      if (!rows.has(of)) rows.set(of, [...look.all(of)]);
      return rows.get(of) as readonly Rec<C>[];
    },
  };
}

interface Scan {
  readonly total: number;
  readonly matches: Match[];
}

function keepBy(kept: Match[], match: Match, limit: number): void {
  if (limit <= 0) return;
  if (!Number.isFinite(limit)) {
    kept.push(match);
    return;
  }
  if (kept.length < limit) {
    let at = kept.length;
    while (at > 0 && kept[at - 1]!.id > match.id) at--;
    kept.splice(at, 0, match);
  } else if (match.id < kept[limit - 1]!.id) {
    let at = limit - 1;
    while (at > 0 && kept[at - 1]!.id > match.id) { kept[at] = kept[at - 1]!; at--; }
    kept[at] = match;
  }
}

function scanCandidates(check: Check, eye: Look, from: readonly Provider[], limit: number): Scan {
  const { context, register } = check;
  const folder = archiveOf(context.setting(archiveFolder));
  const away = new Map<FileKey, LostFile>();
  for (const source of eye.all(registeredFiles)) {
    if (source.$.open.length || !source.gone && !inArchive(source.path, folder)) continue;
    const state = register.about(source.file, eye);
    if (state.is !== "deleted" && !(state.is === "here" && inArchive(state.path, folder))) continue;
    if (state.private !== source.$.private || state.key !== source.file && !eye.get(registeredFiles, state.key)) continue;
    const lost: Lost = { file: source.file, path: state.path, is: state.is === "deleted" ? "deleted" : "archived" };
    away.set(source.file, { lost, source });
  }
  if (!away.size) return { total: 0, matches: [] };
  const keys = [...away.keys()], look = singlePass(eye), anyKept = [...eye.all(kept)].length > 0;
  let total = 0;
  const matches: Match[] = [];
  for (const { module, read } of from) {
    const consider = (id: string, archive: Reference | undefined, remove: Reference | undefined): void => {
      const entry = (archive ?? remove)!;
      const files = entry.files.length === 1 ? entry.files : [...new Set(entry.files)];
      if (!files.length) return;
      const first = away.get(files[0]!);
      if (!first) return;
      const mine = first.source.$.private;
      let fits = true, deleted = first.lost.is === "deleted";
      for (let i = 1; i < files.length && fits; i++) {
        const other = away.get(files[i]!);
        if (!other || other.source.$.private !== mine) fits = false;
        else if (other.lost.is === "deleted") deleted = true;
      }
      if (!fits || !archive && !deleted) return;
      const left = anyKept ? eye.get(kept, id) : undefined;
      if (left && files.every(file => left.files.some(saved => file === saved || register.same(saved, file, eye)))) return;
      total++;
      if (limit <= 0 || matches.length >= limit && id >= matches[limit - 1]!.id) return;
      const linked = files.map(file => away.get(file)!);
      const actions: Actions = archive ? remove ? { archive, remove } : { archive } : { remove: remove! };
      keepBy(matches, { id, module, actions, private: mine, linked, kept: left?.$.revision }, limit);
    };
    const archives = new Map<string, Reference>();
    for (const entry of read(keys, look, "archive")) if (!entry.stays) archives.set(entry.id, entry);
    for (const entry of read(keys, look, "delete")) {
      if (entry.stays) continue;
      const archive = archives.get(entry.id);
      if (archive !== undefined) archives.delete(entry.id);
      consider(entry.id, archive, entry);
    }
    for (const [id, archive] of archives) consider(id, archive, undefined);
  }
  return { total, matches };
}

export function candidates(check: Check, eye: Look, from: readonly Provider[]): Match[] {
  return scanCandidates(check, eye, from, Infinity).matches;
}

export function candidatePage(matches: Match[], limit: number): Candidate[] {
  return matches.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).slice(0, limit).map(match => {
    const { id, module, actions, linked } = match;
    const entry = (actions.archive ?? actions.remove)!;
    const choices: Loose["choices"][number][] = [];
    if (actions.archive) choices.push("archive");
    if (actions.remove) choices.push("delete");
    choices.push("keep");
    if (entry.attach) choices.push("attach");
    const revisions = [...new Set([
      ...actions.archive?.revisions ?? [], ...actions.remove?.revisions ?? [],
      ...linked.map(f => f.source.$.revision), ...match.kept ? [match.kept] : [],
    ])];
    return {
      ...actions, private: match.private, revisions,
      row: { id, module, title: entry.title, stays: null, along: entry.along ?? [], files: linked.map(f => f.lost), choices },
    };
  });
}

export function stampFor(items: readonly Candidate[], mine: boolean) {
  const part = items.filter(item => item.private === mine);
  return part.length + ":" + digest(JSON.stringify(part.map(({ row, revisions }) => [row, revisions]))).slice(0, 15);
}

export const stopped = (state: MoveState) => state === "blocked" || state === "changed" || state === "not-returned";

function* history(look: Look, credit: Pick<CreditContext, "workspace" | "identity">): Iterable<Listed> {
  for (const row of [...look.all(moves), ...look.deletedOf(moves)]) {
    const { ticket, path, folder, action, taken, $: { made } } = row, result = look.get(outcomes, ticket);
    const author = creditedAuthor(made, row.$.last, { ...credit, private: row.$.private });
    yield {
      ticket, path, folder, action, records: taken.length,
      destination: result?.destination ?? row.destination, state: result?.state ?? "pending",
      at: made.at ?? null, person: author?.person ?? null, agent: author?.agent ?? null, device: made.device,
    };
  }
}

export function historyPage(input: Of<typeof listMoves.input>, eye: Eye, credit: Pick<CreditContext, "workspace" | "identity">) {
  const search = input.search?.trim().toLowerCase();
  const rows = [...history(eye, credit)].filter(row =>
    (!input.state || (input.state === "open" ? row.state !== "applied" && row.state !== "returned" : row.state === "applied"))
    && (!input.since || row.at && row.at >= input.since)
    && (!input.device || input.device === row.device)
    && (!search || [row.path, row.destination, row.person, row.agent].some(s => s?.toLowerCase().includes(search))));
  rows.sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "") || a.ticket.localeCompare(b.ticket));
  return { rows: rows.slice(0, input.limit ?? limits.page), all: rows.length };
}

export function operationsToCheck(check: Pick<Check, "context" | "identity">, eye: Look) {
  const { context } = check, issues: Issue[] = [], days = context.setting(archiveDays), destinations = new Map<string, string>();
  const credit = { workspace: context.workspace.kind, identity: check.identity };
  let next = Infinity;
  for (const row of history(eye, credit)) {
    const { ticket, state, path, destination, at } = row;
    if (stopped(state)) {
      if (row.person === eye.by.person) issues.push({ of: "stopped", path, ticket, why: states.options[state] });
    } else if (state === "applied" && row.action === "archive") {
      destinations.set(destination, path);
      if (!at || !days || !context.use(files).get(destination)) continue;
      const due = Date.parse(at) + days * 86_400_000;
      if (due <= context.now()) issues.push({ of: "expired", path: destination, ticket });
      else next = Math.min(next, due);
    }
  }
  return { issues, destinations, next: Number.isFinite(next) ? new Date(next).toISOString() : null };
}

function checkFiles(check: Check, eye: Eye, issues: Issue[], destinations: Map<string, string>) {
  const { context, register } = check;
  const vault = context.use(files), folder = archiveOf(context.setting(archiveFolder));
  const links = context.has(noteLinks) ? context.use(noteLinks) : undefined;
  const allowed = (path: string) => {
    const scope = register.privacy(path, eye);
    if (scope === "unknown" || scope === "private" && eye.by.person !== context.me) return false;
    const key = register.keyOf(path, eye);
    return !key || !!eye.get(registeredFiles, key);
  };
  for (const { path, bytes, folder: directory } of vault.all()) {
    if (directory) continue;
    if (inArchive(path, folder)) {
      if (!/\.md$/i.test(path)) continue;
      const live = destinations.get(path) ?? path.slice(folder.length + 1);
      if (vault.get(live) && allowed(live) && allowed(path)) issues.push({ of: "twice", path: live, other: path });
    } else if (links?.complete && !/\.(md|canvas|base)$/i.test(path) && !links.usedBy(path).length && allowed(path)) {
      issues.push({ of: "unused", path, bytes });
    }
  }
  return links?.complete ? null : { en: "Orbit is waiting for the links in all notes and canvases before listing unused files.", zh: "等所有笔记和白板的链接都读完后，Orbit 才会列出未使用的文件。" };
}

export async function report(check: Check, { of, limit = limits.page }: Of<typeof listFinds.input>, eye: Eye): Promise<Result> {
  const ready = check.ready();
  const scanned = ready ? scanCandidates(check, eye, await providers(check), of && of !== "loose" ? 0 : limit) : { total: 0, matches: [] };
  const { issues, destinations } = ready ? operationsToCheck(check, eye) : { issues: [] as Issue[], destinations: new Map<string, string>() };
  const waits = !ready ? { en: "Orbit is still starting. Check again in a moment.", zh: "Orbit 正在启动，请稍后再检查。" }
    : !of || of === "unused" || of === "twice" ? checkFiles(check, eye, issues, destinations) : null;
  if (ready && check.listIssues && (!of || of === "list")) issues.push(...await check.listIssues(eye));
  const shown = of && of !== "loose" ? [] : candidatePage(scanned.matches, limit);
  const totals = new Map<Find, number>([["loose", scanned.total]]);
  for (const issue of issues) totals.set(issue.of, (totals.get(issue.of) ?? 0) + 1);
  return {
    stamp: stampFor(shown, false) + "." + stampFor(shown, true),
    counts: (Object.keys(finds) as Find[]).map(of => ({ of, count: totals.get(of) ?? 0 })),
    loose: shown.map(item => item.row),
    files: issues.filter(issue => !of || of === issue.of).slice(0, limit),
    expect: [...new Set(shown.flatMap(item => item.revisions))], waits,
  };
}

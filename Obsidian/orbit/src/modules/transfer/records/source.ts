import { lifecyclePath } from "../../../contracts/old-lifecycle.ts";
import type { OldFile, OldKind, OldRemark, OldSource, RecordHost } from "../../../contracts/old-records.ts";
import { Refusal } from "../../../kernel/index.ts";
import { canonical, hiddenEvent, isOldMarker, oldTeamConfig, plain } from "../../../shared/old.ts";
import { oldVersions, type OldEvent } from "../../../shared/old-journal.ts";
import { placesOf } from "../places.ts";

const oldKindPlaces = new Set([
  "task.old", "project.old", "comment.old-comments", "anchor.old-passages", "review.old", "board.old-views",
  "graph.old", "identity.old", "access.old", "guard.old", "message.old", "activity.old", "metrics.old", "document.old",
  "lifecycle.old", "forge.old", "sync.old-conflicts",
]);
const handledOutsideKinds = (path: string) =>
  placesOf("vault", path.replace(/^(?:agent\/)?collaboration\//i, "Collaboration/")).some(place => !("by" in place) || !oldKindPlaces.has(place.by));

const team = /^(?:collaboration|agent\/collaboration|\.orbit-collab)\//i, personal = /^Orbit\/(?:data\/|projects\.json$|任务\.md$)/;
const journal = /^(?:log\/)?(packs\/)?events\/.+\.json$/, admin = /^(?:log\/)?admin\/(?:[^/]+\/)?[^/]+\.json$/;
const lost = { en: "This file has not arrived yet.", zh: "这个文件尚未到达。" };
const unreadable = { en: "This event pack could not be read.", zh: "无法读取这个事件包。" };
const damaged = { en: "This old event is incomplete or has an unknown format.", zh: "旧事件不完整或格式未知。" };
const unknown = { en: "No reader claims this kind of old record.", zh: "尚无模块接管此类旧记录。" };
const conflict = { en: "Two events use this ID with different words.", zh: "两个事件共用编号，内容不同。" };
const incomplete = { en: "Part of this decision is missing. Wait for the event pack before importing it.", zh: "这项决策的记录不完整，请等事件包到达后再导入。" };
type Entry = { path: string; event?: string; text?: string };
type Scanned = { entry: OldFile; words: string; parents: readonly string[]; decision: OldEvent | undefined };
type Note = (remark: OldRemark, waiting?: boolean) => void;

function parse(path: string, text: string, note: Note): unknown {
  try { return JSON.parse(text); } catch { note({ is: "damaged", says: damaged, path, words: text }); return undefined; }
}

function *events(path: string, text: string, pack: boolean, note: Note) {
  const body = parse(path, text, note);
  if (body === undefined) return;
  if (pack && (!plain(body) || body.schema !== 1 || !Array.isArray(body.events) || !body.events.length)) {
    note({ is: "damaged", says: damaged, path, words: text });
    return;
  }
  for (const event of pack ? (body as { events: unknown[] }).events : [body]) {
    const words = pack ? JSON.stringify(event) : text;
    if (!plain(event) || event.schema !== 1 || typeof event.id !== "string" || !event.id || typeof event.entity !== "string" ||
      typeof event.entityId !== "string" || !plain(event.patch) || !Array.isArray(event.parents)) {
      note({ is: "damaged", says: damaged, path, words });
    } else {
      const parents = event.parents.filter((parent): parent is string => typeof parent === "string");
      const decision: OldEvent | undefined = event.entity === "decision" ? {
        id: event.id, entityId: event.entityId, parents, patch: event.patch,
        at: typeof event.at === "string" ? event.at : "", path, text: words,
      } : undefined;
      yield { id: event.id, words: canonical(event), parents, entry: { path, text: words, event: event.entity }, decision };
    }
  }
}

async function scan(host: RecordHost, paths: ReadonlySet<string>, edition: OldSource["edition"], kinds: readonly OldKind[], note: Note, pause: (force?: boolean) => Promise<void>, personalNotes?: Map<string, string>, dryRun = false) {
  const files: Entry[] = [], seen = new Map<string, Scanned>();
  const failedPacks = new Set<string>();
  const packProblem: Note = (remark, waiting) => {
    if (remark.path) failedPacks.add(remark.path);
    note(remark, waiting);
  };
  const load = async (path: string, pack = false) => {
    let text: string | undefined;
    try { text = await host.read(path); } catch (error) {
      if (!pack || error instanceof Refusal || error instanceof Error && error.name === "AbortError") throw error;
      packProblem({ is: "waiting", says: unreadable, path }, true);
      return undefined;
    }
    if (text === undefined) (pack ? packProblem : note)({ is: "waiting", says: lost, path }, true);
    return text;
  };
  const add = async (entry: Entry, inStore: boolean) => {
    files.push(entry);
    const placePath = entry.path.replace(/^(?:agent\/)?collaboration\//i, "Collaboration/");
    const leftHere = placesOf("vault", placePath).some(place => !("by" in place))
      || !!entry.event && placesOf("event", entry.event).some(place => !("by" in place));
    if (!inStore || kinds.some(kind => kind.accepts(entry.path, entry.event))
      || leftHere || !entry.event && handledOutsideKinds(placePath)) return;
    const words = entry.text ?? await load(entry.path);
    if (words !== undefined) note({ is: "unknown", says: unknown, path: entry.path, words, ...(entry.event && { field: entry.event }) });
  };
  for (const path of paths) {
    await pause();
    const inStore = edition === "team" ? team.test(path) : personal.test(path);
    if (!inStore && (team.test(path) || path.startsWith("Orbit/") || !/\.md$/i.test(path) && !(edition === "team" && (oldTeamConfig.test(path) || isOldMarker(path))))) continue;
    if (personalNotes && edition === "personal" && !inStore) {
      files.push({ path });
      continue;
    }
    const rel = edition === "team" && inStore ? path.replace(team, "") : "";
    if (rel && admin.test(rel)) {
      const text = await load(path);
      if (text === undefined) continue;
      const body = parse(path, text, note);
      if (body === undefined) continue;
      const event = plain(body) && typeof body.entity === "string" ? "admin:" + body.entity : undefined;
      await add({ path, text, ...(event && { event }) }, true);
      continue;
    }
    const packed = rel ? journal.exec(rel) : null;
    if (!packed) {
      if (!inStore || !path.endsWith("/README.md")) await add({ path }, inStore);
      continue;
    }
    if (packed[1] && path.endsWith(".index.json")) {
      const body = path.replace(/\.index\.json$/, ".json");
      if (!paths.has(body)) packProblem({ is: "waiting", says: lost, path: body }, true);
      continue;
    }
    const pack = !!packed[1];
    const text = await load(path, pack);
    if (text === undefined) continue;
    for (const { id, words, parents, entry, decision } of events(path, text, pack, pack ? packProblem : note)) {
      await pause();
      const had = seen.get(id);
      if (!had || words < had.words || words === had.words && path < had.entry.path) seen.set(id, { entry, words, parents, decision });
      if (had && words !== had.words) {
        const other = words < had.words ? had.entry : entry;
        note({ is: "version", says: conflict, id, path: other.path, words: other.text });
      }
    }
  }
  const pendingResults = new Map<string, string>();
  let unindexedFailedPack = false;
  for (const body of failedPacks) {
    await pause();
    const path = body.replace(/\.json$/, ".index.json");
    if (!paths.has(path)) { unindexedFailedPack = true; continue; }
    const text = await load(path);
    if (text === undefined) { unindexedFailedPack = true; continue; }
    const index = parse(path, text, note);
    if (!plain(index) || index.schema !== 1 || !Array.isArray(index.topics)) { unindexedFailedPack = true; continue; }
    for (const topic of index.topics) {
      if (plain(topic) && topic.kind === "decision" && typeof topic.id === "string") pendingResults.set(topic.id, body);
    }
  }
  let incompleteJournal = unindexedFailedPack;
  if (!incompleteJournal) {
    for (const { entry, parents } of seen.values()) {
      if ((entry.event === "decision" || entry.event === "ballot") && parents.some(parent => !seen.has(parent))) {
        incompleteJournal = true;
        break;
      }
    }
  }
  const histories = new Map<string, OldEvent[]>();
  for (const { decision } of seen.values()) if (decision) {
    await pause();
    if (!histories.has(decision.entityId)) histories.set(decision.entityId, []);
    histories.get(decision.entityId)!.push(decision);
  }
  const pendingDecisions = new Map<string, string>();
  for (const [id, history] of histories) {
    await pause();
    const state = oldVersions(history);
    if (!state || state.roots.length !== 1 || pendingResults.has(id) && state.values.status !== "closed") {
      if (!state || state.roots.length !== 1) incompleteJournal = true;
      pendingDecisions.set(id, history[0]!.path);
      for (const event of history) {
        seen.delete(event.id);
        note({ is: "missing-pack", says: incomplete, field: "decision", id, path: event.path, words: event.text }, true);
      }
    }
  }
  for (const [id, body] of pendingResults) {
    if (!histories.has(id)) {
      pendingDecisions.set(id, body);
      note({ is: "missing-pack", says: incomplete, field: "decision", id, path: body }, true);
    }
  }
  for (const { entry } of seen.values()) { await pause(); await add(entry, true); }
  seen.clear();
  const resolved = new Map<string, ReturnType<OldSource["file"]>>(), privatePaths = new Set<string>();
  const checked = new Set<string>(), attempted = new Set<string>();
  const source = (kind?: OldKind, project: OldSource["project"] = () => null): OldSource => ({
    edition, device: host.device ?? null, movedAt: host.movedAt ?? null, ...(host.now && { now: host.now }), ...(incompleteJournal && { incompleteJournal }), ...(pendingDecisions.size && { pendingDecisions }), ...(personalNotes && { pair: pause }), roster: host.roster, pause: () => pause(true), isHere: path => paths.has(path),
    private(path) {
      if (host.private(path)) return true;
      if (!checked.has(path) && /\.md$/i.test(path)) {
        checked.add(path);
        const moved = host.moved(path, "");
        if (moved && host.private(moved)) privatePaths.add(path);
      }
      return privatePaths.has(path);
    },
    async ensure(path, at) {
      if (!host.ensure || dryRun || this.file(path, at)) return;
      const target = host.moved(path, at) ?? path;
      if (!paths.has(target) || !/\.md$/i.test(target) || team.test(target) || /^(?:Orbit|Tools\/obsidian)\//i.test(target) || attempted.has(target)) return;
      attempted.add(target);
      await pause();
      try { await host.ensure(target); }
      catch (error) {
        if (!(error instanceof Refusal) || ["cancelled", "over", "uncertain", "maintainer-first"].includes(error.code)) throw error;
        note({ is: error.code, says: error.says, path: target }, true);
      }
    },
    project, person: login => host.person(login, edition),
    file(path, at) {
      const key = JSON.stringify([path, at]);
      if (!resolved.has(key)) {
        let file = host.file(path, at);
        if (!file || host.hasMoves?.(path)) {
          const moved = host.moved(path, at, file !== null);
          if (moved) {
            if (host.private(moved)) privatePaths.add(path);
            file = host.file(moved, at) ?? file;
          }
        }
        if (!file) return null;
        resolved.set(key, file);
      }
      return resolved.get(key)!;
    },
    async *files(accepts, missing) {
      for (const entry of files) {
        await pause();
        if (kind && !kind.accepts(entry.path, entry.event) && !kind.inspects?.(entry.path, entry.event) || accepts && !accepts(entry.path, entry.event)) continue;
        if (personalNotes && edition === "team" && personalNotes.has(entry.path)) continue;
        const personalNote = personalNotes && edition === "personal" && !personal.test(entry.path);
        const text = personalNote ? personalNotes!.get(entry.path) : entry.text ?? await load(entry.path);
        if (text === undefined) { missing?.(entry.path); continue; }
        if (lifecyclePath(entry.path)) entry.text = text;
        if (personalNotes && edition === "team" && !team.test(entry.path) && /\.md$/i.test(entry.path) && kinds.some(one => one.personalNote?.(text))) {
          personalNotes.set(entry.path, text);
        } else yield { ...entry, text };
      }
    },
  });
  return source;
}

export async function sources(host: RecordHost, edition: OldSource["edition"] | "mixed", kinds: readonly OldKind[], note: Note, pause: (force?: boolean) => Promise<void>,
  apply?: (store: OldSource["edition"], kind: OldKind, input: OldSource, read: OldKind["read"]) => Promise<void>, dryRun = false) {
  const projects = kinds.filter(kind => kind.projects);
  if (projects.length > 1) throw new Error("More than one old project lookup");
  const paths = new Set<string>();
  for await (const path of host.paths()) {
    await pause();
    if (hiddenEvent.test(path) || !/(^|\/)\./.test(path) && !path.startsWith("/") && !path.includes("\\") && !path.endsWith(".tmp")) paths.add(path);
  }
  const texts = new Set<string>();
  const stores: { store: OldSource["edition"]; source: Awaited<ReturnType<typeof scan>>; ready: Map<OldKind, OldKind["read"]> }[] = [];
  const notes = edition === "mixed" ? new Map<string, string>() : undefined;
  for (const store of edition === "mixed" ? ["team", "personal"] as const : [edition]) {
    let deferred: Parameters<Note>[] | null = [];
    const source = await scan(host, paths, store, kinds, (...args) => { if (deferred) deferred.push(args); else note(...args); }, pause, notes, dryRun);
    if (apply) {
      for (const phase of ["privacy", "files"] as const) for (const kind of kinds) {
        if (kind.before === phase) await apply(store, kind, source(kind), kind.read);
      }
    }
    for (const args of deferred) note(...args);
    deferred = null;
    stores.push({ store, source, ready: new Map() });
  }
  for (const { source, ready } of stores) {
    for (const kind of kinds) if (kind.prepare) ready.set(kind, await kind.prepare(source(kind), text => texts.add(text)));
  }
  const combined: OldSource = {
    ...stores[0]!.source(),
    async *files(accepts, missing) {
      for (const { source } of stores) yield* source().files(accepts, missing);
    },
  };
  const project = await projects[0]?.projects?.(combined, texts);
  return stores.map(({ store, source, ready }, index) => ({
    store, kinds: kinds.filter(kind => !(apply && kind.before) && !(index && kind.projects)),
    source(kind: OldKind) {
      const read = ready.get(kind) ?? kind.read;
      ready.delete(kind);
      return { input: source(kind, project), read };
    },
  }));
}

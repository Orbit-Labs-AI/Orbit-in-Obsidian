import type { OldFile, OldKind, OldRemark, OldSource, RecordHost } from "../../../contracts/old-records.ts";
import { canonical, plain } from "../../../shared/old.ts";

const team = /^(?:collaboration|agent\/collaboration)\//i, personal = /^Orbit\/(?:data\/|projects\.json$|任务\.md$)/;
const journal = /^(?:log\/)?(packs\/)?events\/.+\.json$/, admin = /^(?:log\/)?admin\/[^/]+\/[^/]+\.json$/;
const teamConfig = /^Tools\/obsidian\/(?:(?:projects|sync|protection|collaboration-plugins|team-plugins|access)\.json|allowed_signers)$/i;
const lost = { en: "This file has not arrived yet.", zh: "这个文件尚未到达。" };
const damaged = { en: "This old event is incomplete or has an unknown format.", zh: "旧事件不完整或格式未知。" };
const unknown = { en: "No reader claims this kind of old record.", zh: "尚无模块接管此类旧记录。" };
const conflict = { en: "Two events use this ID with different words.", zh: "两个事件共用编号，内容不同。" };
type Entry = { path: string; event?: string; text?: string };
type Note = (remark: OldRemark, waiting?: boolean) => void;

function *events(path: string, text: string, pack: boolean, note: Note) {
  let body: unknown;
  try { body = JSON.parse(text); } catch { note({ is: "damaged", says: damaged, path, words: text }); return; }
  if (pack && (!plain(body) || body.schema !== 1 || !Array.isArray(body.events) || !body.events.length)) {
    note({ is: "damaged", says: damaged, path, words: text });
    return;
  }
  for (const event of pack ? (body as { events: unknown[] }).events : [body]) {
    const words = pack ? JSON.stringify(event) : text;
    if (!plain(event) || event.schema !== 1 || typeof event.id !== "string" || !event.id || typeof event.entity !== "string" ||
      typeof event.entityId !== "string" || !plain(event.patch) || !Array.isArray(event.parents)) {
      note({ is: "damaged", says: damaged, path, words });
    } else yield { id: event.id, words: canonical(event), entry: { path, text: words, event: event.entity } };
  }
}

async function scan(host: RecordHost, edition: OldSource["edition"], kinds: readonly OldKind[], note: Note, pause: (force?: boolean) => Promise<void>, personalNotes?: Map<string, string>) {
  const paths = new Set<string>(), files: Entry[] = [], seen = new Map<string, { entry: OldFile; words: string }>();
  for await (const path of host.paths()) {
    await pause();
    if (!/(^|\/)\./.test(path) && !path.startsWith("/") && !path.includes("\\") && !path.endsWith(".tmp")) paths.add(path);
  }
  const load = async (path: string) => {
    const text = await host.read(path);
    if (text === undefined) note({ is: "waiting", says: lost, path }, true);
    return text;
  };
  const add = async (entry: Entry, inStore: boolean) => {
    files.push(entry);
    if (!inStore || kinds.some(kind => kind.accepts(entry.path, entry.event))) return;
    const words = entry.text ?? await load(entry.path);
    if (words !== undefined) note({ is: "unknown", says: unknown, path: entry.path, words, ...(entry.event && { field: entry.event }) });
  };
  for (const path of paths) {
    await pause();
    const inStore = edition === "team" ? team.test(path) : personal.test(path);
    if (!inStore && (team.test(path) || path.startsWith("Orbit/") || !/\.md$/i.test(path) && !(edition === "team" && teamConfig.test(path)))) continue;
    if (personalNotes && edition === "personal" && !inStore) {
      const text = personalNotes.get(path);
      if (text !== undefined) files.push({ path, text });
      continue;
    }
    const rel = edition === "team" && inStore ? path.replace(team, "") : "";
    if (rel && admin.test(rel)) {
      const text = await load(path);
      if (text === undefined) continue;
      let body: unknown;
      try { body = JSON.parse(text); } catch { note({ is: "damaged", says: damaged, path, words: text }); continue; }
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
      if (!paths.has(body)) note({ is: "waiting", says: lost, path: body }, true);
      continue;
    }
    const text = await load(path);
    if (text === undefined) continue;
    for (const { id, words, entry } of events(path, text, !!packed[1], note)) {
      await pause();
      const had = seen.get(id);
      if (!had || words < had.words || words === had.words && path < had.entry.path) seen.set(id, { entry, words });
      if (had && words !== had.words) {
        const other = words < had.words ? had.entry : entry;
        note({ is: "version", says: conflict, id, path: other.path, words: other.text });
      }
    }
  }
  for (const { entry } of seen.values()) { await pause(); await add(entry, true); }
  seen.clear();
  const resolved = new Map<string, ReturnType<OldSource["file"]>>(), privatePaths = new Set<string>();
  const checked = new Set<string>();
  const source = (kind?: OldKind, project: OldSource["project"] = () => null): OldSource => ({
    edition, ...(personalNotes && { pair: pause }), roster: host.roster, pause: () => pause(true), isHere: path => paths.has(path),
    private(path) {
      if (host.private(path)) return true;
      if (!checked.has(path) && /\.md$/i.test(path)) {
        checked.add(path);
        const moved = host.moved(path, "");
        if (moved && host.private(moved)) privatePaths.add(path);
      }
      return privatePaths.has(path);
    },
    project, person: login => host.person(login),
    file(path, at) {
      const key = JSON.stringify([path, at]);
      if (!resolved.has(key)) {
        let id = host.file(path, at);
        if (!id) {
          const moved = host.moved(path, at);
          if (moved) {
            if (host.private(moved)) privatePaths.add(path);
            id = host.file(moved, at);
          }
        }
        resolved.set(key, id);
      }
      return resolved.get(key)!;
    },
    async *files(accepts) {
      for (const entry of files) {
        await pause();
        if (kind && !kind.accepts(entry.path, entry.event) && !kind.inspects?.(entry.path, entry.event) || accepts && !accepts(entry.path, entry.event)) continue;
        if (personalNotes && edition === "team" && personalNotes.has(entry.path)) continue;
        const text = entry.text ?? await load(entry.path);
        if (text === undefined) continue;
        if (personalNotes && edition === "team" && !team.test(entry.path) && /\.md$/i.test(entry.path) && kinds.some(one => one.personalNote?.(text))) {
          personalNotes.set(entry.path, text);
        } else yield { ...entry, text };
      }
    },
  });
  return source;
}

export async function sources(host: RecordHost, edition: OldSource["edition"] | "mixed", kinds: readonly OldKind[], note: Note, pause: (force?: boolean) => Promise<void>) {
  const projects = kinds.filter(kind => kind.projects);
  if (projects.length > 1) throw new Error("More than one old project lookup");
  const texts = new Set<string>();
  const stores: { store: OldSource["edition"]; source: Awaited<ReturnType<typeof scan>>; ready: Map<OldKind, OldKind["read"]> }[] = [];
  const notes = edition === "mixed" ? new Map<string, string>() : undefined;
  for (const store of edition === "mixed" ? ["team", "personal"] as const : [edition]) {
    const source = await scan(host, store, kinds, note, pause, notes);
    const ready = new Map<OldKind, OldKind["read"]>();
    for (const kind of kinds) if (kind.prepare) ready.set(kind, await kind.prepare(source(kind), text => texts.add(text)));
    stores.push({ store, source, ready });
  }
  notes?.clear();
  const combined: OldSource = {
    ...stores[0]!.source(),
    async *files(accepts) {
      for (const { source } of stores) yield* source().files(accepts);
    },
  };
  const project = await projects[0]?.projects?.(combined, texts);
  return stores.map(({ store, source, ready }, index) => ({
    store, kinds: index ? kinds.filter(kind => !kind.projects) : kinds,
    source(kind: OldKind) {
      const read = ready.get(kind) ?? kind.read;
      ready.delete(kind);
      return { input: source(kind, project), read };
    },
  }));
}

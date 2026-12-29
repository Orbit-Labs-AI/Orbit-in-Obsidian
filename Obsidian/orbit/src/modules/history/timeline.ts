import type { VersionsGiven, VersionsWanted } from "../../contracts/anchor.ts";
import { lruGet, lruSet } from "./recent.ts";
import type { NoteResolver, ResolvedNote } from "./resolver.ts";
import {
  getAuthors, getVersion, listVersions, looks, noteVersions, sourceSays,
  type LineAuthor, type NoteSource, type SourceId, type SourceList, type SourceState, type VersionInfo,
} from "../../contracts/history.ts";
import { Refusal, type Context, type Look, type Moment, type Of, type Speaker, type Words } from "../../kernel/index.ts";
import { TextCache, textCacheKey, textVersionOf, type ReadOutcome, type TextRequest } from "./texts.ts";

const DEFAULT_MOST = 50;
const MAX_MOST = 200;
const MAX_CURSORS = 64;
const MAX_KNOWN_VERSIONS = 10_000;
const MAX_SCAN_PAGES = 5;
const MAX_AUTHOR_LINES = 5_000;
const VERSION_BATCH_LIST = 200;

const SOURCE_ORDER: Record<SourceId, number> = {
  git: 0,
  "obsidian-sync": 1,
  recovery: 2,
  kept: 3,
};

const SOURCE_IDS: readonly SourceId[] = ["git", "obsidian-sync", "recovery", "kept"];

const AGENT_DENIED_KEPT: NoteSource = {
  id: "kept",
  async list(_path, _ask, signal) {
    if (signal.aborted) throw abortError(signal);
    return { state: "person-only", versions: [], next: null, mark: null };
  },
  async read(versions, signal) {
    if (signal.aborted) throw abortError(signal);
    return new Map(versions.map(v => [v.id, { is: "gone" as const }]));
  },
};

interface FrozenLane {
  readonly source: SourceId;
  readonly state: SourceState;
  readonly buffer: readonly VersionInfo[];
  readonly next: string | null;
  readonly started: boolean;
  readonly exhausted: boolean;
  readonly seenIds: readonly string[];
}

interface CursorSnapshot {
  readonly path: string;
  readonly fromKey: string;
  readonly sinceMarks: Readonly<Record<string, string>>;
  readonly lanes: readonly FrozenLane[];
}

interface WorkingLane {
  readonly source: NoteSource;
  state: SourceState;
  buffer: VersionInfo[];
  next: string | null;
  started: boolean;
  exhausted: boolean;
  seenIds: Set<string>;
}

export type ListInput = Of<typeof listVersions.input>;
export type ListOutput = Of<typeof listVersions.output>;
export type GetVersionInput = Of<typeof getVersion.input>;
export type GetVersionOutput = Of<typeof getVersion.output>;
export type GetAuthorsInput = Of<typeof getAuthors.input>;
export type GetAuthorsOutput = Of<typeof getAuthors.output>;

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError");
}

function saysFor(source: SourceId, state: SourceState): Words | null {
  if (state === "ready") return null;
  const map = sourceSays[source] as Partial<Record<SourceState, Words>>;
  return map[state] ?? null;
}

function timeOf(at: Moment): number {
  const ms = Date.parse(at);
  return Number.isFinite(ms) ? ms : 0;
}

function compareDesc(a: VersionInfo, b: VersionInfo): number {
  const diff = timeOf(b.at) - timeOf(a.at);
  if (diff !== 0) return diff;
  const order = SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source];
  if (order !== 0) return order;
  return b.id.localeCompare(a.id);
}

function prefixSource(id: string): SourceId | null {
  for (const source of SOURCE_IDS) {
    if (id.startsWith(source + ":")) return source;
  }
  return null;
}

function isUnavailableState(state: SourceState): boolean {
  return state === "off" || state === "not-here" || state === "person-only";
}

function filterForCaller(sources: readonly NoteSource[], eye: Look): readonly NoteSource[] {
  if (!eye.by.agent) return sources;
  return sources.map(source => (source.id === "kept" ? AGENT_DENIED_KEPT : source));
}

function thinEvenly<T>(items: readonly T[], limit: number): readonly { readonly item: T; readonly more: boolean }[] {
  const count = items.length;
  if (count === 0) return [];
  if (count === 1 || count <= limit) {
    return items.map(item => ({ item, more: false }));
  }
  const target = Math.max(2, limit);
  const indices: number[] = [];
  for (let k = 0; k < target; k++) {
    indices.push(Math.round((k * (count - 1)) / (target - 1)));
  }
  return indices.map((idx, pos) => ({
    item: items[idx]!,
    more: pos < indices.length - 1 && indices[pos + 1]! - idx > 1,
  }));
}

export interface TimelineOptions {
  readonly context: Context;
  readonly resolver: NoteResolver;
  readonly texts: TextCache;
}

export class HistoryTimeline {
  readonly #context: Context;
  readonly #resolver: NoteResolver;
  readonly #texts: TextCache;
  readonly #cursors = new Map<string, CursorSnapshot>();
  readonly #knownVersions = new Map<string, string>();
  #cursorSeq = 0;

  constructor(options: TimelineOptions) {
    this.#context = options.context;
    this.#resolver = options.resolver;
    this.#texts = options.texts;
  }

  #versionKey(note: ResolvedNote, source: SourceId, id: string): string {
    return textCacheKey(source, id, (note.key ?? "") + "\0" + note.path);
  }

  #sinceMarksFor(resolved: ResolvedNote, eye: Look): Record<string, string> {
    const candidates = this.#resolver.lookCandidates(resolved.path, resolved.key, eye);
    const out: Record<string, string> = {};
    for (const key of candidates) {
      const row = eye.get(looks, key);
      if (!row) continue;
      for (const entry of row.marks) {
        if (!(entry.source in out)) out[entry.source] = entry.mark;
      }
    }
    return out;
  }

  #sourcesFor(eye: Look, from?: readonly SourceId[], speaker?: Speaker, preloaded?: readonly NoteSource[]): readonly NoteSource[] {
    const raw = preloaded ?? (speaker ? this.#context.use(noteVersions, speaker).sources : this.#context.use(noteVersions).sources);
    const sources = filterForCaller(raw, eye);
    if (from === undefined) return sources;
    const allowed = new Set(from);
    return sources.filter(source => allowed.has(source.id));
  }

  async #fetchLane(
    lane: WorkingLane,
    note: ResolvedNote,
    most: number,
    since: string | null,
    signal: AbortSignal,
  ): Promise<void> {
    if (signal.aborted) throw abortError(signal);
    const prevNext = lane.started ? lane.next : null;
    let listed: SourceList;
    try {
      listed = await lane.source.list(note.path, { most, after: prevNext, since }, signal);
    } catch (error) {
      if (signal.aborted) throw abortError(signal);
      lane.state = "unreadable";
      lane.next = null;
      lane.started = true;
      lane.exhausted = true;
      return;
    }
    if (signal.aborted) throw abortError(signal);
    lane.state = listed.state;
    lane.started = true;
    let added = 0;
    for (const entry of listed.versions) {
      lruSet(this.#knownVersions, this.#versionKey(note, lane.source.id, entry.id), entry.path, MAX_KNOWN_VERSIONS);
      if (lane.seenIds.has(entry.id) || lane.buffer.some(existing => existing.id === entry.id)) continue;
      lane.buffer.push({ ...entry, source: lane.source.id });
      added++;
    }
    const stalled = listed.next !== null && listed.next === prevNext && added === 0;
    lane.next = stalled ? null : listed.next;
    lane.exhausted = lane.next === null || (added === 0 && listed.versions.length === 0);
  }

  async list(input: ListInput, eye: Look, signal: AbortSignal, preloaded?: readonly NoteSource[]): Promise<ListOutput> {
    if (signal.aborted) throw abortError(signal);
    const resolved = this.#resolver.resolve(input.path, eye);
    const selected = this.#sourcesFor(eye, input.from, undefined, preloaded);
    const most = Math.max(1, Math.min(MAX_MOST, input.most ?? DEFAULT_MOST));
    const fromKey = selected.map(source => source.id).join(",");

    let sinceMarks: Readonly<Record<string, string>>;
    let lanes: WorkingLane[];

    if (input.after !== undefined) {
      const saved = lruGet(this.#cursors, input.after);
      if (!saved || saved.path !== resolved.path || saved.fromKey !== fromKey) {
        return {
          path: resolved.path,
          versions: [],
          sources: selected.map(source => ({ source: source.id, state: "empty", says: saysFor(source.id, "empty") })),
          next: null,
        };
      }
      sinceMarks = saved.sinceMarks;
      const byId = new Map(selected.map(source => [source.id, source]));
      lanes = saved.lanes
        .filter(lane => byId.has(lane.source))
        .map(lane => ({
          source: byId.get(lane.source)!,
          state: lane.state,
          buffer: [...lane.buffer],
          next: lane.next,
          started: lane.started,
          exhausted: lane.exhausted,
          seenIds: new Set(lane.seenIds),
        }));
    } else {
      sinceMarks = this.#sinceMarksFor(resolved, eye);
      lanes = selected.map(source => ({
        source,
        state: "empty",
        buffer: [],
        next: null,
        started: false,
        exhausted: false,
        seenIds: new Set(),
      }));
    }

    const versions: VersionInfo[] = [];
    for (let examined = 0; examined < most; examined++) {
      const emptyActive = lanes.filter(lane => lane.buffer.length === 0 && !lane.exhausted);
      if (emptyActive.length > 0) {
        await Promise.all(emptyActive.map(lane =>
          this.#fetchLane(lane, resolved, most, sinceMarks[lane.source.id] ?? null, signal),
        ));
      }
      let bestLane: WorkingLane | null = null;
      for (const lane of lanes) {
        if (!lane.buffer.length) continue;
        if (!bestLane || compareDesc(lane.buffer[0]!, bestLane.buffer[0]!) < 0) {
          bestLane = lane;
        }
      }
      if (!bestLane) break;
      const chosen = bestLane.buffer.shift()!;
      bestLane.seenIds.add(chosen.id);
      if (this.#resolver.sees(chosen.path, eye)) versions.push(chosen);
    }

    const hasMore = lanes.some(lane => lane.buffer.length > 0 || !lane.exhausted);
    let next: string | null = null;
    if (hasMore) {
      const token = "h:" + (++this.#cursorSeq).toString(36);
      const snapshot: CursorSnapshot = {
        path: resolved.path,
        fromKey,
        sinceMarks: { ...sinceMarks },
        lanes: lanes.map(lane => ({
          source: lane.source.id,
          state: lane.state,
          buffer: [...lane.buffer],
          next: lane.next,
          started: lane.started,
          exhausted: lane.exhausted,
          seenIds: [...lane.seenIds],
        })),
      };
      lruSet(this.#cursors, token, snapshot, MAX_CURSORS);
      next = token;
    }

    return {
      path: resolved.path,
      versions,
      sources: lanes.map(lane => ({
        source: lane.source.id,
        state: lane.state,
        says: saysFor(lane.source.id, lane.state),
      })),
      next,
    };
  }

  async #scanForVersionPath(
    source: NoteSource,
    note: ResolvedNote,
    versionId: string,
    signal: AbortSignal,
  ): Promise<string | null> {
    let after: string | null = null;
    for (let page = 0; page < MAX_SCAN_PAGES; page++) {
      if (signal.aborted) throw abortError(signal);
      let listed: SourceList;
      try {
        listed = await source.list(note.path, { most: MAX_MOST, after, since: null }, signal);
      } catch (error) {
        if (signal.aborted) throw abortError(signal);
        return null;
      }
      for (const entry of listed.versions) {
        lruSet(this.#knownVersions, this.#versionKey(note, source.id, entry.id), entry.path, MAX_KNOWN_VERSIONS);
        if (entry.id === versionId) return entry.path;
      }
      if (!listed.next || listed.next === after) break;
      after = listed.next;
    }
    return null;
  }

  async readVersionById(
    note: ResolvedNote,
    versionId: string,
    eye: Look,
    signal: AbortSignal,
    speaker?: Speaker,
    preloaded?: readonly NoteSource[],
  ): Promise<GetVersionOutput> {
    if (signal.aborted) throw abortError(signal);
    const sources = this.#sourcesFor(eye, undefined, speaker, preloaded);
    const hintedSource = prefixSource(versionId);
    const candidates = sources.filter(source => (!hintedSource || source.id === hintedSource) && source !== AGENT_DENIED_KEPT);
    const requests: TextRequest[] = [];
    for (const source of candidates) {
      const path = lruGet(this.#knownVersions, this.#versionKey(note, source.id, versionId))
        ?? await this.#scanForVersionPath(source, note, versionId, signal);
      if (path && this.#resolver.sees(path, eye)) requests.push({ source: source.id, id: versionId, path });
    }
    const batch = await this.#texts.readBatch(candidates, requests, signal);
    let lastFailure: ReadOutcome = { is: "gone" };
    for (const req of requests) {
      const outcome = batch.get(textCacheKey(req.source, req.id, req.path));
      if (outcome?.is === "text") return { text: outcome.text, version: outcome.version };
      if (outcome && outcome.is !== "gone") lastFailure = outcome;
    }
    if (lastFailure.is === "too-large") throw new Refusal("too-large", getVersion.refuses["too-large"]);
    if (lastFailure.is === "unreadable") throw new Refusal("unreadable", getVersion.refuses.unreadable);
    throw new Refusal("gone", getVersion.refuses.gone);
  }

  async getVersion(input: GetVersionInput, eye: Look, signal: AbortSignal, preloaded?: readonly NoteSource[]): Promise<GetVersionOutput> {
    const resolved = this.#resolver.resolve(input.path, eye);
    return this.readVersionById(resolved, input.version, eye, signal, undefined, preloaded);
  }

  async getVersions(
    requests: readonly { readonly file: string; readonly from: string; readonly to: string; readonly most: number }[],
    eye: Look,
    signal: AbortSignal,
    preloaded?: readonly NoteSource[],
  ): Promise<VersionsGiven[]> {
    if (signal.aborted) throw abortError(signal);
    if (!requests.length) return [];

    const raw = preloaded ?? (this.#context.has(noteVersions) ? this.#context.use(noteVersions).sources : []);
    const available = filterForCaller(raw, eye);
    if (!available.length) return requests.map(() => ({ is: "no-source" }));

    const resolvedByFile = new Map<string, ResolvedNote | null>();
    const uniquePaths = new Set<string>();
    for (const req of requests) {
      if (!resolvedByFile.has(req.file)) {
        const found = this.#resolver.tryResolve(req.file, eye);
        resolvedByFile.set(req.file, found);
        if (found) uniquePaths.add(found.path);
      }
    }

    interface ListedEntry {
      readonly source: SourceId;
      readonly id: string;
      readonly path: string;
      readonly at: Moment;
      readonly order: number;
    }

    interface PathListing {
      readonly entries: ListedEntry[];
      readonly allUnavailable: boolean;
      readonly hadUnreadable: boolean;
    }

    const listings = new Map<string, PathListing>();
    const currentTexts = new Map<string, { readonly text: string; readonly version: string } | null>();
    const allTextReqs: TextRequest[] = [];

    await Promise.all([...uniquePaths].map(async path => {
      const [sourceResults, liveText] = await Promise.all([
        Promise.all(available.map(async source => {
          try {
            const listed = await source.list(path, { most: VERSION_BATCH_LIST, after: null, since: null }, signal);
            return { source: source.id, listed };
          } catch (error) {
            if (signal.aborted) throw abortError(signal);
            return {
              source: source.id,
              listed: { state: "unreadable" as SourceState, versions: [], next: null, mark: null },
            };
          }
        })),
        this.#readLiveText(path, eye),
      ]);

      currentTexts.set(path, liveText);
      const entries: ListedEntry[] = [];
      let allUnavailable = true;
      let hadUnreadable = false;
      for (const { source, listed } of sourceResults) {
        if (!isUnavailableState(listed.state)) allUnavailable = false;
        if (listed.state === "unreadable") hadUnreadable = true;
        for (const entry of listed.versions) {
          if (!this.#resolver.sees(entry.path, eye)) continue;
          entries.push({
            source,
            id: entry.id,
            path: entry.path,
            at: entry.at,
            order: SOURCE_ORDER[source],
          });
          allTextReqs.push({ source, id: entry.id, path: entry.path });
        }
      }
      listings.set(path, { entries, allUnavailable, hadUnreadable });
    }));

    const batchOutcomes = await this.#texts.readBatch(available, allTextReqs, signal);

    return requests.map(req => {
      const resolved = resolvedByFile.get(req.file);
      if (!resolved) return { is: "not-here-yet" };
      const listing = listings.get(resolved.path)!;

      const sorted = [...listing.entries].sort((a, b) => {
        const diff = timeOf(a.at) - timeOf(b.at);
        if (diff !== 0) return diff;
        if (a.order !== b.order) return a.order - b.order;
        return a.id.localeCompare(b.id);
      });

      const chain: { readonly version: string; readonly at: Moment | null; readonly text: string }[] = [];
      let readUnreadable = false;
      for (const entry of sorted) {
        const outcome = batchOutcomes.get(textCacheKey(entry.source, entry.id, entry.path));
        if (!outcome) continue;
        if (outcome.is === "unreadable") {
          readUnreadable = true;
          continue;
        }
        if (outcome.is !== "text") continue;
        const last = chain.at(-1);
        if (last && last.version === outcome.version) continue;
        chain.push({ version: outcome.version, at: entry.at, text: outcome.text });
      }

      const current = currentTexts.get(resolved.path);
      if (current) {
        const last = chain.at(-1);
        if (!last || last.version !== current.version) {
          chain.push({ version: current.version, at: null, text: current.text });
        }
      }

      let endIdx = -1;
      for (let i = chain.length - 1; i >= 0; i--) {
        if (chain[i]!.version === req.to) {
          endIdx = i;
          break;
        }
      }
      let startIdx = -1;
      if (endIdx >= 0) {
        for (let i = endIdx; i >= 0; i--) {
          if (chain[i]!.version === req.from) {
            startIdx = i;
            break;
          }
        }
      }

      if (startIdx >= 0 && endIdx >= startIdx) {
        const slice = chain.slice(startIdx, endIdx + 1);
        const picked = thinEvenly(slice, req.most);
        return {
          is: "versions" as const,
          texts: picked.map(({ item, more }) => ({
            version: item.version,
            at: item.at,
            text: item.text,
            more,
          })),
        };
      }

      if (listing.allUnavailable) return { is: "no-source" as const };
      if (listing.hadUnreadable || readUnreadable) return { is: "unreadable" as const };
      return { is: "not-here-yet" as const };
    });
  }

  async #readLiveText(path: string, eye: Look): Promise<{ readonly text: string; readonly version: string } | null> {
    const read = await this.#resolver.readCheckedDisk(path, eye);
    if (read.is !== "ok" || read.raw.length > 1_048_576) return null;
    const version = textVersionOf(read.raw);
    return { text: read.raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"), version };
  }

  async getAuthors(input: GetAuthorsInput, eye: Look, signal: AbortSignal, preloaded?: readonly NoteSource[]): Promise<GetAuthorsOutput> {
    if (signal.aborted) throw abortError(signal);
    const { requests } = input;
    if (!requests.length) return { answers: [] };

    const available = this.#sourcesFor(eye, undefined, undefined, preloaded);
    const authorSource = available.find(source => typeof source.authors === "function");
    if (!authorSource || !authorSource.authors) {
      return { answers: requests.map(() => ({ is: "no-source" as const })) };
    }

    const resolvedByFile = new Map<string, ResolvedNote | null>();
    const uniquePaths = new Set<string>();
    for (const req of requests) {
      if (!resolvedByFile.has(req.file)) {
        const found = this.#resolver.tryResolve(req.file, eye);
        resolvedByFile.set(req.file, found);
        if (found) uniquePaths.add(found.path);
      }
    }

    interface TopState {
      readonly state: SourceState;
      readonly newest: { readonly id: string; readonly path: string } | null;
    }

    const tops = new Map<string, TopState>();
    const readReqs: TextRequest[] = [];

    await Promise.all([...uniquePaths].map(async path => {
      try {
        const listed = await authorSource.list(path, { most: 1, after: null, since: null }, signal);
        const top = listed.versions[0];
        if (top && this.#resolver.sees(top.path, eye)) {
          tops.set(path, { state: listed.state, newest: { id: top.id, path: top.path } });
          readReqs.push({ source: authorSource.id, id: top.id, path: top.path });
        } else {
          tops.set(path, { state: listed.state, newest: null });
        }
      } catch (error) {
        if (signal.aborted) throw abortError(signal);
        tops.set(path, { state: "unreadable", newest: null });
      }
    }));

    const topTexts = await this.#texts.readBatch([authorSource], readReqs, signal);
    const wantedLines = new Map<string, Set<number>>();
    const matching = new Array<boolean>(requests.length).fill(false);

    requests.forEach((req, idx) => {
      const resolved = resolvedByFile.get(req.file);
      if (!resolved) return;
      const top = tops.get(resolved.path);
      if (!top?.newest) return;
      const outcome = topTexts.get(textCacheKey(authorSource.id, top.newest.id, top.newest.path));
      if (outcome?.is !== "text" || outcome.version !== req.version) return;
      matching[idx] = true;
      if (req.from > req.to) return;
      const end = Math.min(req.to, req.from + MAX_AUTHOR_LINES - 1);
      let set = wantedLines.get(resolved.path);
      if (!set) {
        set = new Set<number>();
        wantedLines.set(resolved.path, set);
      }
      for (let line = req.from; line <= end; line++) set.add(line);
    });

    let credited: ReadonlyMap<string, readonly LineAuthor[]> | null = null;
    if (wantedLines.size > 0) {
      try {
        const lineArgs = new Map<string, readonly number[]>();
        for (const [path, set] of wantedLines) lineArgs.set(path, [...set].sort((a, b) => a - b));
        credited = await authorSource.authors(lineArgs, signal);
      } catch (error) {
        if (signal.aborted) throw abortError(signal);
        credited = null;
      }
    }

    const answers = requests.map((req, idx) => {
      const resolved = resolvedByFile.get(req.file);
      if (!resolved) return { is: "not-here-yet" as const };
      const top = tops.get(resolved.path);
      if (!top) return { is: "not-here-yet" as const };
      if (!top.newest) {
        if (isUnavailableState(top.state)) return { is: "no-source" as const };
        if (top.state === "unreadable") return { is: "unreadable" as const };
        return { is: "not-here-yet" as const };
      }
      const outcome = topTexts.get(textCacheKey(authorSource.id, top.newest.id, top.newest.path));
      if (outcome?.is === "unreadable") return { is: "unreadable" as const };
      if (!matching[idx]) return { is: "not-here-yet" as const };
      if (req.from > req.to) return { is: "authors" as const, lines: [] };
      if (credited === null) return { is: "unreadable" as const };

      const byLine = new Map<number, LineAuthor>();
      for (const entry of credited.get(resolved.path) ?? []) byLine.set(entry.line, entry);
      const end = Math.min(req.to, req.from + MAX_AUTHOR_LINES - 1);
      const lines: LineAuthor[] = [];
      for (let line = req.from; line <= end; line++) {
        lines.push(byLine.get(line) ?? { line, by: null, at: null });
      }
      return { is: "authors" as const, lines };
    });

    return { answers };
  }

  getVersionsForAnchor(wanted: readonly VersionsWanted[], signal: AbortSignal): Promise<VersionsGiven[]> {
    return this.getVersions(wanted, this.#context, signal);
  }
}

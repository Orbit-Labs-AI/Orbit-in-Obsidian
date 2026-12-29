import type { Guard } from "../../../contracts/guard.ts";
import type { HeldWhy } from "../../../contracts/sync.ts";
import { moveGroups, type MoveStep } from "../../pages/carried-moves.ts";
import type { GitRepository, Page } from "../git/index.ts";
import { most, neverMoves } from "./left-out.ts";
import { shareIssue, type Conversions } from "./outgoing.ts";

export type KnownMove = MoveStep & { readonly seen: string };

export class LocalMoves {
  readonly #pairs = new Map<string, KnownMove>();
  dirty = false;

  entries() { return [...this.#pairs.values()]; }
  restore(pairs: readonly KnownMove[]) {
    for (const pair of pairs) this.#pairs.set(pair.from, pair);
  }

  note(from: string, to: string, there: ReadonlyMap<string, string>) {
    if (from === to) return;
    const previous = this.entries().find(pair => pair.to === from);
    const origin = previous?.from ?? from;
    const seen = previous?.seen ?? there.get(origin);
    if (!seen) return;
    if (origin === to) this.#pairs.delete(origin);
    else this.#pairs.set(origin, { from: origin, to, seen });
    this.dirty = true;
  }

  complete(done: readonly KnownMove[]) {
    for (const { from, to, seen } of done) {
      const current = this.#pairs.get(from);
      if (current?.seen !== seen) continue;
      this.#pairs.delete(from);
      if (current.to !== to) this.#pairs.set(to, { from: to, to: current.to, seen });
      this.dirty = true;
    }
  }

  async plan(
    repo: GitRepository, guard: Guard, there: ReadonlyMap<string, string>, files: ReadonlyMap<string, unknown>,
    outgoing: ReadonlySet<string>, open: ReadonlySet<string>, held: Map<string, HeldWhy>, ignored: (path: string) => boolean | null,
    conversions: Conversions, executable: ReadonlySet<string>, signal: AbortSignal,
  ) {
    const selected: KnownMove[] = [], pages: Page[] = [];
    let size = 0;
    for (const group of moveGroups(this.entries())) {
      const sources = new Set(group.map(pair => pair.from));
      const names = new Set(group.flatMap(({ from, to }) => [from, to]));
      const hold = (why: HeldWhy) => {
        for (const name of names) if (open.has(name) && !held.has(name)) held.set(name, why);
      };
      if (group.every(({ from, to, seen }) => there.get(to) === seen && (sources.has(to) || !there.has(from)))) {
        this.complete(group);
        continue;
      }
      if (group.some(({ from, to, seen }) => there.get(from) !== seen || !files.has(to) || there.has(to) && !sources.has(to)
        || !outgoing.has(from) || !outgoing.has(to) || neverMoves(to) || shareIssue(to, ignored(to), guard))) {
        hold("move-blocked");
        continue;
      }
      const check = group.map(({ to: path, seen: version }) => ({ path, version, gone: false, tracked: there.has(path), ignored: ignored(path) }));
      const refused = await guard.going(check, signal, undefined, "history");
      if (refused.size) { hold("move-blocked"); continue; }
      const specs = group.map(({ seen: oid }) => ({ oid }));
      let length = 0;
      for await (const blob of repo.objects(specs, { signal, check: true })) {
        if (blob?.type !== "blob" || blob.size > most) { length = Infinity; break; }
        length += blob.size;
      }
      if (length > 64 * 1024 * 1024) { hold("too-large"); continue; }
      if (size + length > 64 * 1024 * 1024) break;
      const moves = new Map<string, Page>(group.map(({ from }) => [from, { path: from, bytes: null }]));
      let i = 0;
      for await (const blob of repo.objects(specs, { signal })) {
        const { from, to } = group[i++]!;
        if (!blob || await conversions.changes(repo, to, blob.bytes, signal)) { moves.clear(); break; }
        moves.set(to, { path: to, mode: executable.has(from) ? "100755" : "100644", bytes: blob.bytes });
      }
      if (!moves.size) { hold("type-off"); continue; }
      selected.push(...group);
      pages.push(...moves.values());
      size += length;
    }
    return { selected, pages };
  }
}

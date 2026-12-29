import { noteMoments, type NoteMoments } from "../../../../contracts/docmodel.ts";
import { GITHUB_LOGIN, idOfName, idOfUsername, rosterNote } from "../../../../contracts/identity.ts";
import { filesChanged, type Context, type Item, type Speaker } from "../../../../kernel/index.ts";
import { parse } from "../../../../shared/markdown/parser.ts";
import { fits, folded } from "./naming.ts";
import type { Noted } from "./names.ts";

const MOST = 1_048_576;
export interface FromNote {
  readonly path: string;
  readonly people: readonly Noted[];
  /** Why no names came from it; null while it is read and once it was. */
  readonly trouble: "missing" | "nobody" | null;
}

/** The first column of each table: GitHub usernames in backticks, as dev.23 read them. A note without one gives the names in its first table. */
export function namesIn(text: string): readonly Noted[] {
  const tree = parse(text.slice(0, MOST)), firsts: { source: string; shown: string; table: number }[] = [];
  let table = 0;
  for (const block of tree.blocks()) {
    if (block.kind === "table") table += 1;
    const cell = block.kind === "row" && !block.header ? block.children[0] : undefined;
    if (cell) firsts.push({ source: tree.source(cell).trim(), shown: tree.plainText(cell).trim().normalize("NFC"), table });
  }
  const found = new Map<string, Noted>(), add = (one: Noted) => { if (!found.has(one.key)) found.set(one.key, one); };
  for (const { source } of firsts) {
    const username = /^`([^`]+)`$/.exec(source)?.[1]?.trim();
    if (username && GITHUB_LOGIN.test(username.toLowerCase())) add({ key: idOfUsername(username), name: username });
  }
  if (!found.size) for (const { shown, table } of firsts) if (table === 1 && fits(shown)) add({ key: idOfName(shown), name: shown });
  return [...found.values()];
}

export const noteAt = (written: string) => { const path = written.trim(); return !path || /\.md$/i.test(path) ? path : `${path}.md`; };

/** Reads the note that the team has named, and again when it has changed. Its names are kept only here, while Orbit runs. */
export function fromNote(context: Context, changed: (caller: Speaker) => void): () => FromNote | null {
  let now: FromNote | null = null, reader: Item<Record<never, never>, NoteMoments> | undefined;
  const tell = (next: FromNote | null, caller: Speaker) => {
    if (JSON.stringify(next) === JSON.stringify(now)) return;
    now = next;
    changed(caller);
  };
  const again = () => context.work.once("names-from-note", "soon", async turn => {
    const path = noteAt(context.setting(rosterNote));
    if (!path) return tell(null, turn);
    if (!reader) return;
    try {
      const { text } = await (reader.code ?? await reader.load()).read({ file: path }, turn), people = namesIn(text);
      tell({ path, people, trouble: people.length ? null : "nobody" }, turn);
    } catch (error) {
      turn.signal.throwIfAborted();
      tell({ path, people: [], trouble: "missing" }, turn);
    }
  });
  context.defer(context.settings([rosterNote], again));
  context.defer(context.items(noteMoments, ([item]) => { reader = item; if (item && noteAt(context.setting(rosterNote))) again(); }));
  context.hear(filesChanged, ({ files, moved }) => {
    const path = noteAt(context.setting(rosterNote)), same = (one: string) => folded(one) === folded(path);
    if (path && (files.some(one => same(one.path)) || moved.some(({ from, to }) => same(from) || same(to)))) again();
  });
  return () => now;
}

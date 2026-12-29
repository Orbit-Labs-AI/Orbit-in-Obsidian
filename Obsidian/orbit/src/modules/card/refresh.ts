import { githubSources, namedLinks, pathExclusions, showInArchive, type CardRef, type CardResult } from "../../contracts/card.ts";
import { noteMoments } from "../../contracts/docmodel.ts";
import { fileRegister, pagePrivacy } from "../../contracts/document.ts";
import { Refusal, type Context, type Point, type Speaker } from "../../kernel/index.ts";
import { findCardLinks, shouldSkipPath } from "./links.ts";
import { resolveCard } from "./sources.ts";
import { MAX_PARALLEL } from "./store.ts";

export function contributions<C>(context: Context, point: Point<Record<never, never>, C>, changed: () => void) {
  let current: C[] = [];
  let pending: Promise<void> | undefined;
  let failed: unknown;
  const stop = context.items(point, items => {
    current = [];
    failed = undefined;
    const loading = Promise.all(items.map(item => item.code ?? item.load())).then(values => {
      if (pending !== loading) return;
      current = values;
      pending = undefined;
      changed();
    }, error => {
      if (pending !== loading) return;
      failed = error;
      pending = undefined;
      changed();
    });
    pending = loading;
  });
  context.defer(stop);
  return {
    get items() { return current; },
    get ready() { return !pending && !failed; },
    async wait() {
      while (pending) await pending;
      if (failed) throw failed;
      return current;
    },
  };
}

export function cardPolicy(context: Context, changed: () => void) {
  const github = contributions(context, githubSources, changed);
  const exclusions = contributions(context, pathExclusions, changed);
  const register = contributions(context, fileRegister, changed);
  const moments = contributions(context, noteMoments, changed);
  const ready = () => github.ready && exclusions.ready && register.ready;
  const skipped = (path?: string): boolean => !ready() || Boolean(path && (
    (register.items[0]?.privacy(path, context) ?? pagePrivacy(context.workspace, path)) !== "shared" ||
    shouldSkipPath(path, { skipArchive: !context.setting(showInArchive), isIgnored: p => exclusions.items.some(check => check(p)) })
  ));
  async function wait() {
    await Promise.all([github.wait(), exclusions.wait(), register.wait()]);
  }
  async function read(file: string | undefined, turn: Speaker, code: "not-in-note" | "no-note") {
    const refused = () => new Refusal(code, code === "not-in-note"
      ? { en: "An agent can load only a link that stands in the note it names.", zh: "Agent 只能加载所指笔记里已有的链接。" }
      : { en: "There is no such note.", zh: "没有这篇笔记。" });
    const notes = (await moments.wait())[0];
    if (!file || !notes || (!file.startsWith("file:") && skipped(file))) throw refused();
    const before = notes.of(file);
    const note = await notes.read({ file }, turn).catch(error => {
      if (error instanceof Refusal) throw refused();
      throw error;
    });
    const snapshot = notes.of(note.path);
    if (skipped(note.path) || (file === note.path && before !== snapshot)) throw refused();
    const links = findCardLinks(note.text, { named: context.setting(namedLinks) });
    return { path: note.path, links, refused, current: () => notes.of(note.path) === snapshot && !skipped(note.path) };
  }
  async function readForCheck(file: string, turn: Speaker) {
    const notes = (await moments.wait())[0];
    if (!notes) throw new Refusal("no-note", { en: "There is no such note.", zh: "没有这篇笔记。" });
    const note = await notes.read({ file }, turn);
    await exclusions.wait();
    return note;
  }
  return { wait, read, readForCheck, skipped, exclusions: () => exclusions.items, source: () => github.items[0] ?? null };
}

export async function refresh(
  links: ReturnType<typeof findCardLinks>,
  load: (ref: CardRef) => Promise<CardResult>,
) {
  const counts = { cards: 0, renewed: 0, kept: 0, waiting: 0 };
  const unique = new Map<string, { ref: CardRef; lines: number }>();
  for (const { link } of links) {
    const ref = resolveCard(link.url, link.title === "card");
    if (!ref) continue;
    const entry = unique.get(ref.id);
    if (entry) entry.lines++;
    else unique.set(ref.id, { ref, lines: 1 });
    counts.cards++;
  }
  const jobs = unique.values();
  const work = async () => {
    for (const { ref, lines } of jobs) {
      const answer = await load(ref);
      if (answer.state === "press") counts.waiting += lines;
      else if (answer.state === "ok" && !answer.stale) counts.renewed += lines;
      else counts.kept += lines;
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, unique.size) }, work));
  return counts;
}

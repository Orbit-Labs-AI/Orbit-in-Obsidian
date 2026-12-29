import type { FileKey } from "../../contracts/document.ts";
import { entries, lookOf, looks, memoryLimits, plainWords, setLook, type Memory, type Source, type Standing } from "../../contracts/memory.ts";
import { digest, filesChanged, Refusal, type Context, type Eye, type Of, type Speaker, type Tx } from "../../kernel/index.ts";
import { fileOfPlace, sliceSafe } from "../../shared/passage/rules.ts";
import { createPlaces, noteState, readNote, wordsStand, type NoteTools, type PlaceFound } from "./places.ts";

type Saved = Of<typeof setLook.input>["looks"][number];
type Latest = { readonly is: Standing; readonly replacement?: Source };
export type Checked = (one: Source) => Latest;
export const needsLook = (row: Memory, checked: Checked) => row.sources.some(one => {
  const { is } = checked(one);
  return is === "changed" || is === "gone" && !one.gone;
});

function compare(one: Source, now: PlaceFound, confirm: boolean): Latest {
  if (now === "gone") return confirm && !one.gone ? { is: now, replacement: { ...one, gone: true } } : { is: now };
  if (now === "not-here") return { is: now };
  const same = wordsStand(now.words, one.words), is = same ? "same" : "changed";
  if (!confirm || same && !one.gone) return { is };
  const words = same ? one.words : sliceSafe(plainWords(now.words), 0, memoryLimits.quote).trimEnd();
  const title = sliceSafe(now.title, 0, memoryLimits.title);
  return { is, replacement: { at: one.at, title, ...(words && { words }) } };
}

async function together(jobs: (() => Promise<void>)[], signal: AbortSignal) {
  let next = 0;
  async function work() {
    while (next < jobs.length) {
      signal.throwIfAborted();
      try { await jobs[next++]!(); }
      catch (error) {
        if (!(error instanceof Refusal) || !["busy", "off", "unknown", "stale"].includes(error.code)) throw error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(jobs.length, 20) }, work));
}

export function sourceLooks(context: Context) {
  const places = createPlaces(context);
  const changed = new Map<string, number>();
  const seen = new Map<Saved["look"], { path: string; moment: unknown; change: number; is: Standing }>();
  let initial = 0, event = 0;
  context.hear(filesChanged, ({ files, moved }) => {
    const mark = (path: string) => {
      if (changed.size >= looks.most!) { changed.clear(); initial = ++event; }
      changed.set(path, ++event);
    };
    for (const { path } of files) mark(path);
    for (const { from, to } of moved) { mark(from); mark(to); }
  });

  async function check(eye: Eye, rows: readonly Memory[], mode: "all" | "page" | "confirm" = "all"): Promise<Checked> {
    const confirm = mode === "confirm";
    const answer = new Map<Source, Latest>(), files = new Map<FileKey, Source[]>(), records = new Map<string, Source[]>();
    const checked: Checked = one => answer.get(one) ?? { is: one.gone ? "gone" : "unchecked" };
    const owner = !eye.by.agent && eye.by.person === context.me;
    for (const row of rows) for (const one of row.sources) {
      if (/^https?:\/\//i.test(one.at)) answer.set(one, { is: "same" });
      else if (places.available(one.at, eye)) {
        if (one.at.startsWith("file:")) {
          const file = fileOfPlace(one.at);
          if (!files.has(file)) files.set(file, []);
          files.get(file)!.push(one);
        } else {
          if (!records.has(one.at)) records.set(one.at, []);
          records.get(one.at)!.push(one);
        }
      }
    }
    if (!files.size && !records.size) return checked;
    if (mode === "page" && owner && files.size) {
      const selected = new Set(rows.map(row => row.key));
      for (const row of eye.all(entries)) if (!selected.has(row.key)) {
        for (const one of row.sources) if (one.at.startsWith("file:")) files.get(fileOfPlace(one.at))?.push(one);
      }
    }
    const save: Saved[] = [];
    async function inspect(as: Speaker, tools: NoteTools, file: FileKey, group: Source[]) {
      const state = noteState(tools, file, eye);
      if (typeof state === "string") {
        for (const one of group) answer.set(one, compare(one, state, confirm));
        return;
      }
      const { path } = state, moment = tools.moments.of(path), change = changed.get(path) ?? initial;
      const read = Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(state.file.changed)));
      const disk = moment === digest(JSON.stringify(state.file));
      const pending = new Map<Source, Saved["look"]>();
      for (const one of group) {
        const key = lookOf(one), known = seen.get(key);
        const same = known && known.path === path && known.moment === moment && known.change === change;
        const saved = disk && !change && !known ? eye.get(looks, key) : undefined;
        const is = same ? known.is : saved?.read === read ? saved.is : undefined;
        if (is && !confirm) answer.set(one, { is });
        else pending.set(one, key);
      }
      if (!pending.size) return;
      const at = await readNote(tools, file, as, eye);
      if (moment !== tools.moments.of(path) || change !== (changed.get(path) ?? initial)) return;
      for (const [one, look] of pending) {
        const result = compare(one, at(one.at), confirm);
        answer.set(one, result);
        if (!owner || confirm || result.is === "not-here") continue;
        if (seen.size >= looks.most!) seen.delete(seen.keys().next().value!);
        seen.set(look, { path, moment, change, is: result.is });
        if (disk) save.push({ look, is: result.is, read });
      }
    }
    await context.work.run({ lane: "now", signal: eye.signal, ...(owner && files.size && { keys: ["memory.sources"] }) }, async as => {
      const jobs: (() => Promise<void>)[] = [];
      if (files.size) {
        const tools = await places.notes();
        if (tools) for (const [file, group] of files) jobs.push(() => inspect(as, tools, file, group));
      }
      for (const [at, group] of records) jobs.push(async () => {
        const now = await places.placeNow(as, at, eye);
        for (const one of group) answer.set(one, compare(one, now, confirm));
      });
      await together(jobs, eye.signal);
    });
    if (save.length) await context.work.run({ lane: "now", from: context.own }, async as => {
      const changes = [...new Map(save.map(one => [one.look, one])).values()];
      for (let i = 0; i < changes.length; i += memoryLimits.atOnce) await as.call(setLook, { looks: changes.slice(i, i + memoryLimits.atOnce) });
    });
    return checked;
  }

  function set(tx: Tx, input: Of<typeof setLook.input>) {
    if (tx.by.agent || tx.by.person !== context.me) throw new Refusal("not-allowed", setLook.refuses["not-allowed"]);
    for (const { look, ...value } of input.looks) {
      const old = tx.get(looks, look);
      if (!old) tx.create(looks, value, { key: look });
      else if (old.read !== value.read || old.is !== value.is) tx.change(looks, look, value);
    }
  }
  return { check, setLook: set, placeNow: places.placeNow };
}

export type CheckSources = ReturnType<typeof sourceLooks>["check"];

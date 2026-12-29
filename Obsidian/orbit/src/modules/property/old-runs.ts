import { HEAD, MOST, PATH, RUNS, runs, type RunKey, type Step } from "../../contracts/property.ts";
import { oldDevice, type Taken } from "../../contracts/transfer.ts";
import type { MayRead } from "./look.ts";
import { digest, files, type Caller, type Values, type Words } from "../../kernel/index.ts";
import { FileText } from "../../shared/markdown/text.ts";
import type { Desk, TidyPart } from "./parts.ts";

const FILE = "properties/last-run.json";
interface OldRun { readonly at: string; readonly notes: readonly { readonly path: string; readonly before: string; readonly after: string }[] }
const since: Words = { zh: "之后又有修改，或笔记已不在原处", en: "It was changed since, or is no longer there" };
const unread: Words = { zh: "这个文件读不懂", en: "The file can't be read" };
const tooLong: Words = { zh: "路径或属性太长，无法保留撤销记录", en: "The path or properties are too long to keep for undo" };
const full: Words = { zh: "整理记录已满，无法再保留这次整理", en: "There is no room for this run in the tidying history" };
const texts = (one: unknown): one is OldRun["notes"][number] => !!one && (["path", "before", "after"] as const).every(name => typeof (one as Readonly<Record<string, unknown>>)[name] === "string");

/** The last run and those before it, the newest first, as Personal 0.0.12 wrote them. Null: it is no such file. */
function readRuns(raw: string): readonly OldRun[] | null {
  let found: { readonly schema?: unknown; readonly earlier?: unknown };
  try { found = JSON.parse(raw); } catch { return null; }
  if (found?.schema !== 1) return null;
  return [found, ...Array.isArray(found.earlier) ? found.earlier : []].flatMap((one: Partial<OldRun> | null) =>
    typeof one?.at === "string" && Number.isFinite(Date.parse(one.at)) && Array.isArray(one.notes) ? [{ at: one.at, notes: one.notes.filter(texts) }] : []);
}

export function oldRuns(desk: Desk, nameOf: (place: string | undefined, at: number) => string, keep: (run: RunKey, values: Values<typeof runs>) => Promise<void>, forCaller: (turn: Caller) => Promise<MayRead>): Pick<ReturnType<TidyPart>, "takeOver"> {
  const { context } = desk;
  return { takeOver: { async run(_, turn): Promise<Taken> {
    if (turn.by.agent && !context.look(turn).readPrivate()) return { taken: 0, left: [] };
    const mayRead = await forCaller(turn);
    const raw = await context.use(oldDevice, turn).file("orbit-personal", FILE), left: { what: string; why: Words }[] = [];
    if (raw === null) return { taken: 0, left };
    const old = readRuns(raw);
    if (!old) return { taken: 0, left: [{ what: FILE, why: unread }] };
    const vault = context.use(files, turn), stands = new Map<string, string | null>(), taken: { run: RunKey; name: string; original: string; steps: Step[] }[] = [];
    const leave = (what: string, why: Words) => { if (left.length < MOST) left.push({ what: what.slice(0, 300), why }); };
    /** What a note reads now, and below which head once the newer runs are taken back. */
    const standing = async (path: string) => {
      if (!stands.has(path)) stands.set(path, vault.get(path) ? await vault.read(path).then(now => new FileText(now).text, () => null) : null);
      return stands.get(path)!;
    };
    for (const { at, notes } of old) {
      if (notes.some(({ path }) => !mayRead(path))) continue;
      const name = nameOf(undefined, Date.parse(at)), run: RunKey = `run:${digest(JSON.stringify([at, notes]))}`, steps: Step[] = [];
      for (const { path, ...note } of notes) {
        await context.work.breathe();
        const before = new FileText(note.before).text, after = new FileText(note.after).text;
        if (path.length > PATH || before.length > HEAD || after.length > HEAD) { leave(`${name} · ${path}`, tooLong); continue; }
        const text = await standing(path);
        if (text !== null && after && text.startsWith(after)) { const below = text.slice(after.length); steps.push({ path, before, after, below: digest(below) }); stands.set(path, before + below); }
        else leave(`${name} · ${path}`, since);
      }
      if (steps.length && !context.own.get(runs, run)) taken.push({ run, name, original: new Date(at).toISOString(), steps });
    }
    const room = Math.max(0, RUNS - [...context.own.all(runs)].length), now = taken.slice(0, room).reverse();
    for (const { name } of taken.slice(room)) leave(name, full);
    for (const { run, name, original, steps } of now) await keep(run, { name, original, state: "done", steps, stopped: false });
    return { taken: now.length, left };
  } } };
}

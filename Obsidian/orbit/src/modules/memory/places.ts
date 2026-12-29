import { alphainoModule, chats, getChat, limits, turns, type TurnKey } from "../../contracts/alphaino.ts";
import { commentModule, getThread, visibleComment, type CommentKey } from "../../contracts/comment.ts";
import { decisionModule, getDecision, type DecisionKey } from "../../contracts/decision.ts";
import { docmodelModule, getBlocks, noteMoments, type NoteMoments, type NoteText } from "../../contracts/docmodel.ts";
import { documentModule, fileRegister, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { entries, getEntry, plainWords, type Memory, type MemoryKey } from "../../contracts/memory.ts";
import { getDescription, getTask, taskModule, type TaskKey } from "../../contracts/task.ts";
import { Refusal, type Context, type Eye, type Item, type Look, type Point, type Speaker } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { find, spanOf, type Place } from "../../shared/markdown/place.ts";
import { fileOfPlace as fileOf } from "../../shared/passage/rules.ts";
import { noteTitle } from "../../shared/path.ts";

export type PlaceFound = { readonly title: string; readonly words: string } | "gone" | "not-here";
export const wordsStand = (now: string, quoted?: string | null) => !quoted || plainWords(now).includes(plainWords(quoted));
const together = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join("\n\n");

function within(note: NoteText) {
  const title = noteTitle(note.path);
  let tree: ReturnType<typeof parse> | undefined;
  return (at: string): PlaceFound => {
    if (!at.includes("/") || at === fileOf(at) + "/") return { title, words: note.text };
    tree ??= parse(note.text);
    const there = find(tree, at as Place, true);
    if (there.state === "gone" || there.state === "unsure") return "gone";
    const { from, to } = spanOf(tree, there.at);
    return { title, words: note.text.slice(from, to) };
  };
}

export type NoteTools = { readonly register: FileRegister; readonly moments: NoteMoments };

export function noteState({ register }: NoteTools, key: FileKey, eye: Look) {
  const state = register.about(key, eye);
  if (state.is === "on-its-way") return "not-here";
  if (state.is !== "here" || register.privacy(state.path, eye) !== "shared" && !eye.readPrivate()) return "gone";
  return state;
}

export async function readNote(tools: NoteTools, file: FileKey, as: Speaker, eye: Look) {
  try {
    return within(await tools.moments.read({ file }, as));
  } catch (error) {
    if (!(error instanceof Refusal) || error.code !== "no-note") throw error;
    const why = noteState(tools, file, eye);
    return () => why === "not-here" ? "not-here" as const : "gone" as const;
  }
}

function supplied<Data, T>(context: Context, point: Point<Data, T>) {
  let current: Item<Data, T> | undefined;
  const ready = new Promise<void>(resolve => {
    context.defer(context.items(point, ([first]) => { current = first; resolve(); }));
  });
  return async () => { await ready; return current?.code ?? current?.load(); };
}

async function commentAt(as: Speaker, eye: Look, id: CommentKey): Promise<PlaceFound> {
  const row = visibleComment(eye, id);
  if (!row) return "gone";
  if (!row.thread) return { title: eye.nameOf(id), words: row.said.text };
  let after: string | undefined;
  do {
    const { out } = await as.call(getThread, { thread: row.thread, most: 200, ...(after && { after }) });
    const one = out.comments.find(one => one.comment === id);
    if (one?.is === "on-its-way") return "not-here";
    if (one) return one.is === "here" && one.text !== null ? { title: out.title, words: one.text } : "gone";
    after = out.more ?? undefined;
  } while (after);
  return "gone";
}

async function turnAt(as: Speaker, eye: Look, id: TurnKey): Promise<PlaceFound> {
  const chat = eye.get(turns, id)?.chat;
  const row = chat && eye.get(chats, chat);
  if (!chat || !row) return "gone";
  let before: TurnKey | undefined;
  do {
    const { out } = await as.call(getChat, { chat, budget: limits.words, ...(before && { before }) });
    const turn = out.turns.find(one => one.turn === id);
    if (turn) return { title: row.title, words: turn.words };
    before = out.left ? out.turns[0]?.turn : undefined;
  } while (before);
  return "gone";
}

export function createPlaces(context: Context) {
  const register = supplied(context, fileRegister), moments = supplied(context, noteMoments);
  async function notes(): Promise<NoteTools | undefined> {
    const [index, reader] = await Promise.all([register(), moments()]);
    return index && reader ? { register: index, moments: reader } : undefined;
  }
  function available(at: string, as: Pick<Speaker, "may"> | Eye): boolean {
    if (at.startsWith("file:")) return context.isOn(documentModule) && context.isOn(docmodelModule) && as.may(getBlocks).yes;
    if (at.startsWith("comment:")) return context.isOn(commentModule) && as.may(getThread).yes;
    if (at.startsWith("task:")) return context.isOn(taskModule) && as.may(getTask).yes;
    if (at.startsWith("decision:")) return context.isOn(decisionModule) && as.may(getDecision).yes;
    if (at.startsWith("turn:")) return context.isOn(alphainoModule) && as.may(getChat).yes;
    return at.startsWith("memory:") && as.may(getEntry).yes;
  }
  async function placeNow(as: Speaker, at: string, reading?: Eye): Promise<PlaceFound> {
    if (!available(at, as)) return "gone";
    const eye = reading ?? context.look(as);
    try {
      if (at.startsWith("file:")) {
        const tools = await notes(), file = fileOf(at);
        if (!tools) return "gone";
        const state = noteState(tools, file, eye);
        if (typeof state === "string") return state;
        return (await readNote(tools, file, as, eye))(at);
      }
      if (at.startsWith("comment:")) return await commentAt(as, eye, at as CommentKey);
      if (at.startsWith("turn:")) return await turnAt(as, eye, at as TurnKey);
      if (at.startsWith("task:")) {
        const task = at as TaskKey, { out: { fields } } = await as.call(getTask, { task });
        if (!fields) return "gone";
        const description = fields.description ?? (await as.call(getDescription, { task })).out.text;
        return { title: fields.title, words: together(fields.title, description) };
      }
      if (at.startsWith("decision:")) {
        const { out } = await as.call(getDecision, { decision: at as DecisionKey });
        const choices = out.options.flatMap(one => [one.words, ...[...one.for, ...one.against].map(point => point.words)]);
        return { title: out.question, words: together(out.question, out.background, ...choices, out.outcome?.words, out.reason) };
      }
      const full = (row: Memory) => !row.$.private || eye.readPrivate();
      const key = at as MemoryKey, row = eye.get(entries, key) ?? [...eye.all(entries)].find(one => full(one) && one.merged.includes(key));
      if (!row) return "gone";
      const details = !row.details.length || !full(row) ? "" : reading ? (await reading.text(entries, row.key, "details")).text : (await as.call(getEntry, { entry: row.key })).out.details;
      return { title: row.text, words: together(row.text, details) };
    } catch (error) {
      if (error instanceof Refusal) {
        if (error.code === "on-its-way") return "not-here";
        if (["gone", "missing", "deleted", "private", "not-allowed", "forbidden"].includes(error.code)) return "gone";
      }
      throw error;
    }
  }
  return { available, notes, placeNow };
}

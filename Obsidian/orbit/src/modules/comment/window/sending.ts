import { refusals as agentRefusals } from "../../../contracts/agent.ts";
import { commentOf, createComment, draftOf, replyTo, threads, type CommentKey, type ThreadKey } from "../../../contracts/comment.ts";
import { drafts, type ComposerOptions, type PickedItem } from "../../../contracts/editor.ts";
import { choiceOf, recipients, stops, type Asker, type Handle, type Name, type Stopped, type Target, type TermsShown } from "../../../contracts/mention.ts";
import type { Gesture, Json, Key, Name as Words, Stay } from "../../../kernel/index.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { reasonOf } from "./words.ts";

type Said = { readonly text: string; readonly names: readonly { readonly from: number; readonly to: number; readonly target: Json }[]; readonly comment: CommentKey };
export type Writes = Pick<ComposerOptions, "draft" | "send">;

export interface Pressed { readonly press: Gesture | undefined; readonly terms: TermsShown }
export interface Asks {
  readonly asker: Asker | null;
  fileOf(path: string): Promise<Key<"file">>;
  press(): Pressed;
  now(): number;
}
const NOBODY: Asks = { asker: null, fileOf: async () => { throw new Error("no notes here"); }, press: () => ({ press: undefined, terms: new Map() }), now: () => 0 };

const other = { no: { zh: "你选择了返回，没有发送", en: "You went back; nothing was sent" }, closed: { zh: "窗口已关闭，没有发送", en: "The window was closed; nothing was sent" } };
export function whyNot(why: string, dropped: readonly { readonly text: string }[] = []): Words {
  const said = { ...stops, ...agentRefusals, ...other }[why as Stopped["stopped"] & keyof typeof stops] ?? stops.unusable, names = [...new Set(dropped.map(({ text }) => text))];
  return { zh: said.zh.replace("{names}", names.join("、")), en: said.en.replace("{names}", names.join(", ")) };
}

async function namesOf(picks: readonly PickedItem[], fileOf: Asks["fileOf"]): Promise<readonly Name[]> {
  const found: Name[] = [];
  for (const { from, to, value } of picks) {
    const target = choiceOf(value)?.target;
    if (target) found.push({ from, to, target: "path" in target ? { to: "file", file: await fileOf(target.path) } : target });
  }
  return found;
}

const thingOf = (key: Key): Handle["on"] => key.startsWith("file:") ? { to: "file", file: key as Key<"file"> } : { to: "item", item: key };
const isThing = (target: Target): target is Handle["on"] => target.to === "file" || target.to === "place" || target.to === "item" || target.to === "tool";
export function aboutOf(comment: CommentKey, on: Key | null, names: readonly Name[]): readonly [Handle, ...Handle[]] {
  const handle = (thing: Handle["on"], why: Handle["why"]): Handle => ({ on: thing, seen: null, words: null, why }), known = new Set([JSON.stringify(on && thingOf(on))]);
  const chosen = names.flatMap(({ target }) => {
    const key = JSON.stringify(target);
    if (!isThing(target) || known.has(key)) return [];
    known.add(key);
    return [handle(target, "chosen")];
  });
  return [handle({ to: "item", item: comment }, "here"), ...on ? [handle(thingOf(on), "here")] : [], ...chosen];
}

const carry = (stay: Stay, on: () => Key | null, asks: Asks, write: (said: Said, key: string) => Promise<unknown>): Writes["send"] => async (text, { key, picks, lapsed }) => {
  const { asker, fileOf } = asks, comment = commentOf(key), { press, terms } = asks.press(), at = new Date(asks.now()).toISOString();
  let left = false;
  const go = async (): Promise<Words | null> => {
    const names = await namesOf(picks, fileOf), leave = async (): Promise<void> => { left = true; await write({ text, names: names as unknown as Said["names"], comment }, key); };
    if (asker) {
      const { to, dropped } = recipients(picks, parse(text), null, lapsed);
      const out = await asker.send({ key, asker: stay.me, words: text, names, to, dropped, about: aboutOf(comment, on(), names), answer: "reply", source: comment, at, signal: stay.signal, press, terms, leave });
      if ("stopped" in out && out.stopped !== "sent") return whyNot(out.stopped, out.dropped);
    }
    if (!left) await leave();
    return null;
  };
  const writing = go().catch(reasonOf);
  stay.leaving(async () => { if (left) await writing; });
  const refused = await writing;
  return refused ? { failed: stay.say(refused) } : { done: true, made: comment };
};

export function draftedOn(stay: Pick<Stay, "all" | "me">, on: Key, same: (one: Key, other: Key) => boolean): Key {
  const keys = [...stay.all(drafts)].flatMap(({ parts: [module, person, kind, id] }) =>
    module === "comment" && person === stay.me && kind === "on" && same(id as Key, on) ? [id as Key] : []);
  return keys.includes(on) ? on : keys[0] ?? on;
}

export const startOn = (stay: Stay, on: Key, started: (thread: ThreadKey) => void, asks: Asks = NOBODY): Writes => ({
  draft: draftOf(stay.me, { on }),
  send: carry(stay, () => on, asks, async (said, key) => { started((await stay.call(createComment, { on: { item: on }, ...said }, { key })).out.thread); }),
});

export const replyIn = (stay: Stay, thread: ThreadKey, asks: Asks = NOBODY): Writes => ({
  draft: draftOf(stay.me, { reply: thread }),
  send: carry(stay, () => stay.get(threads, thread)?.on ?? null, asks, async (said, key) => { await stay.call(replyTo, { thread, ...said }, { key }); }),
});

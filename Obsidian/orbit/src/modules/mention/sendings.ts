import {
  mentionModule, sendings, settleSending, storeSending, type Handle, type Known, type RequestKey, type Sending,
} from "../../contracts/mention.ts";
import type { Key, Look, Rec, Speaker } from "../../kernel/index.ts";

export interface Evidence {
  me(): string | null;
  known(request: RequestKey): Known;
  made(source: Key): Known | "hidden";
}

export type Standing = "draft" | "committed" | "finished" | "unsure" | "hidden";
type Exact = Pick<Sending, "source"> & { readonly asks: readonly { readonly request: RequestKey; readonly about?: readonly Handle[] }[] };

export function sourceOf({ source, asks }: Exact): Key | null {
  const on = asks[0]?.about?.[0]?.on;
  return source ?? (on?.to === "item" && on.item.startsWith("turn:") ? on.item : null);
}

export function standing(sending: Exact, evidence: Evidence): Standing {
  const { asks } = sending, source = sourceOf(sending);
  const known = asks.map(({ request }) => evidence.known(request)), made = source === null ? "here" : evidence.made(source);
  if (asks.length && known.every(one => one === "here")) return "finished";
  if (made === "hidden") return "hidden";
  if (made === "unsure" || known.includes("unsure")) return "unsure";
  return made === "here" || known.includes("here") ? "committed" : "draft";
}

export function gone({ asks, source }: Exact, evidence: Evidence): "sent" | "unsure" | null {
  const all = [...asks.map(({ request }) => evidence.known(request)), ...(source === null ? [] : [evidence.made(source)])];
  return all.includes("here") ? "sent" : all.includes("unsure") || all.includes("hidden") ? "unsure" : null;
}

export const sendingOf = ({ key, asks, source, at, until }: Rec<typeof sendings>): Sending =>
  ({ key, asks: asks as Sending["asks"], source: source ?? null, at, until });

export interface Kept {
  sendings(): readonly Sending[];
  store(sending: Sending): Promise<void>;
  settle(key: string): Promise<void>;
}

export type Job = <T>(work: (by: Pick<Speaker, "call">) => Promise<T>) => Promise<T>;

export const keptBy = (job: Job, look: Pick<Look, "all" | "get">): Kept => ({
  sendings: () => [...look.all(sendings)].map(sendingOf),
  async store(sending) { await job(async by => { await by.call(storeSending, sending); }); },
  async settle(key) {
    const there = look.get(sendings, key);
    if (there) await job(async by => { await by.call(settleSending, { key }, { expect: there.$.revision }); });
  },
});

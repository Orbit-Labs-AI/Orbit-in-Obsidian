import { key, point, Refusal, shape, whole, type Operation, type Look, type Speaker, type Tx } from "../kernel/index.ts";
import type { MoveKey, Route } from "./compose.ts";
import type { FileKey } from "./document.ts";

export interface Transit {
  readonly move: MoveKey;
  readonly from: FileKey;
  readonly to: FileKey;
  readonly version: string;
  readonly blocks: Route["blocks"];
  readonly text: string;
  readonly back: boolean;
  readonly prior?: string;
  allowed(eye: Look): boolean;
}

export interface Follower {
  readonly prior: string;
  readonly count: number;
  apply(speaker: Speaker): Promise<number>;
}

export type Follow = (route: Transit, eye: Look) => Promise<Follower | null>;
export const followers = point<{ readonly kind: "comments" | "tasks" }, Follow>({
  id: "compose.followers", feature: "compose.follow", name: { zh: "随原文移动的记录", en: "Records that follow a passage" },
});

export const moving = shape({ move: key("move") });
export const followed = shape({ count: whole(0, 100_000) });
export const followWords = {
  does: "write", agent: "may", input: moving, output: followed,
  what: { zh: "仅在整理笔记时按已核实的移动记录更新位置，不发送通知。", en: "Uses a verified note move to update positions only, without a notification." },
  says: (_: { move: MoveKey }, language: string) => language === "zh" ? "更新原文位置" : "Update passage locations",
  refuses: { "not-prepared": { zh: "没有可核实的移动记录。", en: "No verified move is available." } },
} as const;

export function preparedFollow(op: Operation<{ move: MoveKey }, { count: number }>) {
  const pending = new Map<MoveKey, (tx: Tx) => number>();
  return {
    write(tx: Tx, { move }: { move: MoveKey }) {
      const update = pending.get(move);
      if (!update) throw new Refusal("not-prepared", followWords.refuses["not-prepared"]);
      return { count: update(tx) };
    },
    plan(move: MoveKey, data: readonly unknown[], update: (tx: Tx) => number): Follower {
      return {
        prior: JSON.stringify(data), count: data.length,
        async apply(speaker) {
          pending.set(move, tx => {
            if (tx.by.person !== speaker.by.person || tx.by.agent?.id !== speaker.by.agent?.id) throw new Refusal("not-prepared", followWords.refuses["not-prepared"]);
            return update(tx);
          });
          try { return (await speaker.call(op, { move })).out.count; }
          finally { pending.delete(move); }
        },
      };
    },
  };
}

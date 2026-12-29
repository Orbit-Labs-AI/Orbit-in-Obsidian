import { continueMove, moves } from "../../contracts/split-moves.ts";
import { Refusal, type Rec, type Stay } from "../../kernel/index.ts";
import { AlertBar, component, h, s, state, toast, type Exit, type Screens, type Words } from "../../ui/index.ts";

type MoveRow = Rec<typeof moves>;

const W = {
  name: ["中断的文件移动", "Interrupted file move"],
  notStarted: ["移动尚未开始，所有文件都在原处。", "The move hadn't begun. All files are where they were."],
  rest: ["移动其余文件", "Move the rest"],
  back: ["移回", "Move back"],
  dismiss: ["知道了", "Dismiss"],
  busy: ["正在处理…", "Working…"],
} as const satisfies Record<string, Words>;

export function stoppedMoveBanner(row: Pick<MoveRow, "move" | "steps" | "rest">): {
  readonly move: MoveRow["move"];
  readonly done: number;
  readonly total: number;
  readonly text: Words;
} {
  const movedDone = row.steps.filter(step => step.does === "move").length;
  const movedRest = row.rest.filter(step => step.does === "move").length;
  const done = movedDone || row.steps.length;
  const rest = movedRest || row.rest.length;
  const total = done + rest;
  const text: Words = done === 0
    ? W.notStarted
    : [
        `已移动 ${done} / ${total} 个文件。`,
        `${done} of ${total} ${total === 1 ? "file was" : "files were"} moved.`,
      ];
  return { move: row.move, done, total, text };
}

export const WaitingMoves = component({
  id: "split-waiting-moves",
  name: W.name,
  purpose: W.name,
  props: {
    watch: s.own<Pick<Stay, "live">>(),
    actor: s.own<() => Stay>(),
    screens: s.own<Screens>(),
  },
  words: W,
  role: "none",
  keys: [],
  states: { rest: ["等待选择", "Waiting for a choice"] },
}, ui => {
  const { watch, actor, screens } = ui.props.peek();
  const stopped = state<MoveRow | null>(null);
  const busy = state(false);

  ui.life.own(watch.live(moves, {}, rows => {
    const waiting = [...rows]
      .filter(row => row.state === "stopped")
      .sort((a, b) => b.$.made.n - a.$.made.n);
    stopped.value = waiting[0] ?? null;
  }));

  return () => {
    const row = stopped.value;
    if (!row) return null;
    const info = stoppedMoveBanner(row);
    const blocked = busy.value ? W.busy : undefined;
    const run = async (how: "rest" | "back" | "leave") => {
      if (busy.peek()) return;
      busy.value = true;
      try {
        await actor().call(continueMove, { move: info.move, how });
      } catch (error) {
        if (error instanceof Refusal) {
          toast(screens.here, { key: "split-move", tone: "warn", text: [error.says.zh, error.says.en] });
        } else {
          screens.host.report(error, screens.here);
        }
      } finally {
        busy.value = false;
      }
    };
    const exits: readonly [Exit, Exit] = info.done > 0
      ? [
          { label: W.rest, blocked, onPress: () => run("rest") },
          { label: W.back, blocked, onPress: () => run("back") },
        ]
      : [
          { label: W.rest, blocked, onPress: () => run("rest") },
          { label: W.dismiss, blocked, onPress: () => run("leave") },
        ];
    return h(AlertBar, { tone: "warn", text: info.text, exits });
  };
});

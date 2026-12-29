import type { BelowComment } from "../../contracts/comment.ts";
import { allow, choices, evidence, refusals, stop, type Letter } from "../../contracts/delivery.ts";
import { identityChanged, type IdentityReads } from "../../contracts/identity.ts";
import { Refusal, type Draw, type Gesture, type Rec } from "../../kernel/index.ts";
import { ActionRow, Button, StateMark, Time, asWritten, h, mount, sentence, state, type From, type Words } from "../../ui/index.ts";
import { choiceOf, decided, eventsOf } from "./proof.ts";

const progress = {
  sent: ["已发出，暂无回音", "Sent. Nothing heard yet"],
  arrived: ["对方设备已收到", "Received on the other device"],
  "stop-requested": ["已请求撤回，等待回音", "Withdrawal sent. Waiting for a reply"],
  started: ["正在处理", "Working"],
  answered: ["已回答", "Answered"],
  refused: ["未能回答", "Couldn’t answer"],
} as const satisfies Record<Letter["state"], Words>;
const mark = { sent: "waiting", arrived: "waiting", "stop-requested": "waiting", started: "running", answered: "done", refused: "failed" } as const;

export const underComment = (who: () => IdentityReads | undefined): Draw => (screen, stay) => {
  if (!screen.host) return;
  const { on } = screen.input as BelowComment;
  mount(screen.host, screen, stay, ({ live }) => {
    const records = live<Rec<typeof evidence>>(evidence, { where: ({ letter }: Rec<typeof evidence>) => letter.route.comment === on });
    const rules = live(choices), changed = state(0), trouble = state<Words | null>(null);
    stay.on(identityChanged, () => { changed.value++; });
    const act = (work: (press: Gesture | undefined) => PromiseLike<unknown>) => async ({ event }: From) => {
      trouble.value = null;
      try { await work(screen.pressed(event)); } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        trouble.value = [error.says.zh, error.says.en];
      }
    };
    return () => {
      const identity = who();
      if (!identity || !records.value.length) return [];
      void changed.value;
      void rules.value;
      const device = identity.here().device;
      return records.value.flatMap(({ letter }) => {
        if (letter.state !== "sent") return [];
        const { route } = letter, { from, to, request } = route;
        const latest = eventsOf(records.value, request, device).at(-1);
        if (!latest) return [];
        const { state: stage, why, at } = latest;
        const here = identity.isHere(to), peer = identity.owner(here ? from.key : to.key);
        const before = stage === "arrived" || stage === "sent";
        const trusted = here && peer?.standing === "alive";
        const ready = trusted && stage === "arrived";
        const waiting = ready && decided(stay, route) === undefined;
        const canStop = !here && before && identity.owner(from.key)?.mine;
        const rule = trusted ? stay.get(choices, choiceOf(route))?.allow : undefined;
        if (here && !ready && rule === undefined && stage !== "refused") return [];
        const decide = (yes: boolean, once: boolean) => act(press => stay.call(allow, {
          key: from.key, agent: to.agent, allow: yes, ...once && { request },
        }, { press }));
        const label: Words = waiting ? ["等你同意", "Your approval is needed"] : ready ? ["请求已收到", "Request received"] : progress[stage];
        return [
          h(ActionRow, { key: request, label },
            h(StateMark, { state: mark[stage], label }),
            peer && sentence(["{name}", "{name}"], { name: asWritten(peer.name) }, "side"),
            h(Time, { at }),
            why && sentence([refusals[why].zh, refusals[why].en], {}, "side"),
            canStop && h(Button, { label: ["撤回", "Withdraw"], onPress: act(press => stay.call(stop, { request, to: { key: to.key, device: to.device } }, { press })) }),
            ready && !waiting && rule === undefined && h(Button, { label: ["撤销许可", "Withdraw approval"], onPress: decide(false, true) }),
            rule !== undefined && h(Button, { label: rule ? ["不再允许此设备", "Stop allowing this device"] : ["重新允许此设备", "Allow this device again"], onPress: decide(!rule, false) })),
          waiting && sentence(["用你的模型账号读取共享讨论和相关内容，并在这里回答。", "Use your model account to read the shared discussion and related material and reply here."], {}),
          waiting && h(ActionRow, { key: "allow:" + request, label },
            h(Button, { tone: "main", label: ["仅允许这一次", "Allow once"], onPress: decide(true, true) }),
            h(Button, { label: ["总是允许此设备", "Always allow this device"], onPress: decide(true, false) }),
            h(Button, { label: ["拒绝", "Decline"], onPress: decide(false, true) })),
          trouble.value && sentence(trouble.value, {}),
        ];
      });
    };
  });
};

import { requests } from "../../contracts/agent.ts";
import type { BelowComment } from "../../contracts/comment.ts";
import { allow, choices, evidence, refusals, setAside, stop, type Letter } from "../../contracts/delivery.ts";
import { dailyRemote } from "../../contracts/crew.ts";
import { identityChanged, openIdentity, type IdentityReads } from "../../contracts/identity.ts";
import { Refusal, type Draw, type Gesture, type Key, type Lines, type Rec } from "../../kernel/index.ts";
import { overDayLimit } from "../../shared/agent/day-limit.ts";
import { localDay } from "../../shared/day.ts";
import { ActionRow, Button, StateMark, Time, asWritten, h, mount, sentence, state, type From, type Words } from "../../ui/index.ts";
import { choiceOf, decided, eventsOf, idOf } from "./proof.ts";

export const showProblems: Lines = (stay, show) => stay.live(setAside, { where: row => !!row.aside }, rows => {
  const broken = rows.filter(row => row.aside?.why === "broken").length, waiting = rows.length - broken;
  show([
    ...broken ? [{ kind: "todo" as const, id: "delivery.broken", says: {
      zh: `有 ${broken} 条消息格式或签名不符，未接受。`, en: `Messages rejected because the format or signature did not match: ${broken}.`,
    } }] : [],
    ...waiting ? [{ kind: "todo" as const, id: "delivery.waiting", says: {
      zh: `有 ${waiting} 条请求来自未确认或停用的设备。`, en: `Requests from unconfirmed or disabled devices: ${waiting}.`,
    }, act: { by: openIdentity } }] : [],
  ]);
});

const progress = {
  sent: ["已发出，暂无回音", "Sent. Nothing heard yet"],
  arrived: ["对方设备已收到", "Received on the other device"],
  "stop-requested": ["已请求撤回，等待回音", "Withdrawal sent. Waiting for a reply"],
  started: ["正在处理", "Working"],
  answered: ["已回答", "Answered"],
  refused: ["未能回答", "Couldn’t answer"],
} as const satisfies Record<Letter["state"], Words>;
const mark = { sent: "waiting", arrived: "waiting", "stop-requested": "waiting", started: "running", answered: "done", refused: "failed" } as const;

const underTarget = (who: () => IdentityReads | undefined, kind: "comment" | "message"): Draw => (screen, stay) => {
  if (!screen.host) return;
  const on = kind === "comment" ? (screen.input as BelowComment).on : (screen.input as { readonly item: Key }).item;
  mount(screen.host, screen, stay, ({ live }) => {
    const records = live<Rec<typeof evidence>>(evidence, {
      where: ({ letter }: Rec<typeof evidence>) => (kind === "comment" ? letter.route.comment : letter.route.message) === on,
    });
    const held = live<Rec<typeof setAside>>(setAside, {
      where: ({ aside }: Rec<typeof setAside>) => (kind === "comment" ? aside?.comment : aside?.message) === on,
    });
    const rules = live(choices), requestRows = live<Rec<typeof requests>>(requests), changed = state(0), trouble = state<Words | null>(null);
    stay.on(identityChanged, () => { changed.value++; });
    stay.leaving(stay.settings([dailyRemote], () => { changed.value++; }));
    const act = (work: (press: Gesture | undefined) => PromiseLike<unknown>) => async ({ event }: From) => {
      trouble.value = null;
      try { await work(screen.pressed(event)); } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        trouble.value = [error.says.zh, error.says.en];
      }
    };
    return () => {
      const identity = who();
      if (!identity) return [];
      if (!records.value.length) {
        const aside = held.value[0]?.aside;
        if (!aside) return [];
        const label: Words = aside.why === "waiting"
          ? ["请求来自未确认的设备，尚未开始处理。", "A request from an unconfirmed device is waiting."]
          : ["请求来自未受信任的设备，未接受。", "The request came from a device that isn’t trusted."];
        return h(ActionRow, { label }, sentence(label, {}), h(Button, {
          label: aside.why === "waiting" ? ["确认设备", "Confirm device"] : ["查看设备", "Check device"],
          onPress: act(press => stay.call(openIdentity, aside.source ? { source: aside.source } : {}, { press })),
        }), trouble.value && sentence(trouble.value, {}));
      }
      void changed.value;
      void rules.value;
      void requestRows.value;
      const device = identity.here().device;
      return records.value.flatMap(({ letter }) => {
        if (letter.state !== "sent") return [];
        const { route } = letter, { from, to, request } = route;
        const latest = eventsOf(records.value, request, device).at(-1);
        if (!latest) return [];
        const { state: stage, why, at } = latest;
        const here = identity.isHere(to), peer = identity.owner(here ? from.key : to.key);
        const own = peer?.mine;
        const name = here && !own ? identity.byline({ by: { person: from.person }, device: from.device }).name : "";
        const before = stage === "arrived" || stage === "sent";
        const trusted = here && peer?.standing === "alive";
        const ready = trusted && stage === "arrived";
        const canStop = !here && before && identity.owner(from.key)?.mine;
        const ruleChoice = trusted ? stay.get(choices, choiceOf(route)) : undefined;
        const rule = ruleChoice?.allow ?? undefined;
        const onceChoice = trusted ? stay.get(choices, choiceOf(route, idOf(letter))) : undefined;
        const once = onceChoice && (!ruleChoice || ruleChoice.$.last.n < onceChoice.$.last.n) ? onceChoice : undefined;
        const decision = ready ? decided(stay, route) : undefined;
        const limit = ready ? stay.setting(dailyRemote) : 0;
        const capped = ready && overDayLimit(requestRows.value, stay.me, route.from.person, localDay(stay.now()), limit);
        const waiting = ready && decision !== false && (decision === undefined || capped && !once);
        if (here && !ready && rule === undefined && stage !== "refused") return [];
        const decide = (yes: boolean | null, once: boolean) => act(press => stay.call(allow, {
          key: from.key, agent: to.agent, allow: yes, ...once && { request },
        }, { press }));
        const label: Words = waiting ? ["等你同意", "Your approval is needed"] : ready ? ["请求已收到", "Request received"]
          : own && stage === "arrived" ? ["你的另一台设备已收到", "Received on your other device"] : progress[stage];
        const reason: Words | null = !why ? null : (own || here) && why === "declined" ? ["你拒绝了这次请求", "You declined this request"]
          : (own || here) && why === "owner-stop" ? ["你停止了这次请求", "You stopped this request"] : [refusals[why].zh, refusals[why].en];
        return [
          h(ActionRow, { key: request, label },
            h(StateMark, { state: mark[stage], label }),
            peer && sentence(name ? ["{person}（{device}）", "{person} ({device})"] : ["{device}", "{device}"], { person: asWritten(name), device: asWritten(peer.name) }, "side"),
            h(Time, { at }),
            reason && sentence(reason, why === "day-limit" ? { person: asWritten(identity.byline({ by: { person: to.person }, device: to.device }).name) } : {}, "side"),
            canStop && h(Button, { label: ["撤回", "Withdraw"], onPress: act(press => stay.call(stop, { request, to: { key: to.key, device: to.device } }, { press })) }),
            ready && !waiting && rule === undefined && h(Button, { label: ["撤销许可", "Withdraw approval"], onPress: decide(false, true) }),
            rule !== undefined && h(Button, { label: rule ? ["不再允许这台设备", "Stop allowing this device"] : ["以后重新问我", "Ask me again"], onPress: decide(null, false) })),
          waiting && !capped && sentence(kind === "message"
            ? ["用你的模型账号读取这条共享消息和相关内容，并在这里回答。", "Use your model account to read this shared message and related material and reply here."]
            : ["用你的模型账号读取共享讨论和相关内容，并在这里回答。", "Use your model account to read the shared thread and related material and reply here."], {}),
          waiting && capped && sentence(["这台设备今天已达到每日异地请求上限（{limit} 个）。只允许这一次吗？", "This device has reached its daily remote request limit ({limit}) for today. Allow just this one request?"], { limit: asWritten(String(limit)) }),
          waiting && !capped && h(ActionRow, { key: "allow:" + request, label },
            h(Button, { tone: "main", label: ["总是允许这台设备", "Always allow this device"], onPress: decide(true, false) }),
            h(Button, { label: ["仅允许这一次", "Allow once"], onPress: decide(true, true) }),
            h(Button, { label: ["拒绝", "Decline"], onPress: decide(false, true) }),
            h(Button, { label: ["总是拒绝这台设备", "Always decline this device"], onPress: decide(false, false) })),
          waiting && capped && h(ActionRow, { key: "allow:" + request, label },
            h(Button, { tone: "main", label: ["仅允许这一次", "Allow once"], onPress: decide(true, true) }),
            h(Button, { label: ["拒绝", "Decline"], onPress: decide(false, true) })),
          trouble.value && sentence(trouble.value, {}),
        ];
      });
    };
  });
};

export const underComment = (who: () => IdentityReads | undefined): Draw => underTarget(who, "comment");
export const underMessage = (who: () => IdentityReads | undefined): Draw => underTarget(who, "message");

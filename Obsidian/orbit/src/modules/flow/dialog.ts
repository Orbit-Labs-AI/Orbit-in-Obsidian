import { piModelOf } from "../../contracts/crew.ts";
import { automations, createAutomation, deleteAutomation, example, isOn, PER_DAY, starts, startOf, turnOff, turnOn, type Automation } from "../../contracts/flow.ts";
import { fields, type FieldHandle, type FieldsService } from "../../contracts/editor.ts";
import { status } from "../../contracts/model.ts";
import { Refusal, type Context, type Draw, type Key, type Of, type Screen, type Stay, type Words } from "../../kernel/index.ts";
import { AlertBar, Button, component, h, LoadingState, mount, Native, pair, s, SettingIntro, SettingSheet, state, toast, type Life } from "../../ui/index.ts";
import { screens } from "../../ui/host.ts";
import { stateOf } from "./page.ts";

const failed: Words = { zh: "没有完成，可以再试一次。", en: "That did not work. You can try again." };
const piRefused: Words = {
  zh: "自动化不能使用 Pi 中的订阅，请先在设置 → Agent 中改选 API 模型账号或自己的模型服务。",
  en: "Automations can’t use a subscription in Pi. Choose an API model account or a model server of your own in Settings → Agents first.",
};

const EditAutomation = component({
  id: "flow-automation", name: ["自动化", "Automation"], purpose: ["写一句话：发生某件事时，请 Agent 做什么；开启前说明由谁回答、谁付费。", "One sentence: when something happens, what the agent is asked. Who answers and who pays is said before it is turned on."],
  props: { screen: s.own<Screen>(), stay: s.own<Stay>(), deleted: s.own<(one: Automation) => void>(), fieldsFor: s.own<FieldsService>() }, words: {}, role: "group", keys: [], states: { rest: ["平时", "At rest"] },
}, ui => {
  const { screen, stay, deleted, fieldsFor } = ui.props.peek(), { automation } = (screen.input ?? {}) as { readonly automation?: Key<"automation"> | null };
  const had = state<Automation | null | undefined>(automation ? undefined : null), ask = state(automation ? "" : stay.say(example));
  const now = state<Of<typeof status.output> | null>(null), trouble = state<Words | null>(null);
  if (automation) ui.life.own(stay.live(automations, { where: one => one.automation === automation }, ([one]) => {
    if (one && had.peek() === undefined) ask.value = one.ask;
    had.value = one ?? null;
  }));
  ui.life.own(stay.answer(status, {}, answer => { now.value = answer; }, () => { trouble.value = failed; }));
  const isTeam = stay.workspace.kind === "team";
  const act = async (work: () => PromiseLike<unknown>) => {
    trouble.value = null;
    try { await work(); screen.close(); } catch (error) {
      const says = error instanceof Refusal ? error.says as Words | undefined : undefined;
      if (!says) ui.ground.report(error);
      trouble.value = says ?? failed;
    }
  };
  return () => {
    const one = had.value, { choice, terms, blocked, signIn } = now.value ?? {}, start = startOf(one?.when ?? starts[0]!.id)!;
    if (one === undefined || !now.value) return trouble.value ? h(AlertBar, { tone: "crit", text: pair(trouble.value) }) : h(LoadingState, { kind: "line" });
    const reason = signIn || piModelOf(choice?.model) ? piRefused : blocked?.says ?? null;
    const isRunning = !!one && isOn(one, stay.me) && ask.value === one.ask, options = one ? { expect: one.$.revision } : {};
    const agreed = terms && { model: terms.model, thinking: terms.level, account: terms.account, destination: terms.destination };
    return h(SettingSheet, { act: isRunning
      ? h(Button, { label: pair(turnOff.name), onPress: () => act(() => stay.call(turnOff, { automation: one.automation }, options)) })
      : h(Button, { label: pair(turnOn.name), tone: "main", blocked: reason ? pair(reason) : !ask.value.trim() ? pair(turnOn.refuses.empty) : undefined,
          onPress: ({ event }) => agreed && act(() => stay.call(turnOn, { automation: one?.automation ?? null, when: start.id, ask: ask.value, agreed }, { ...options, press: screen.pressed(event) })) }) },
    h(SettingIntro, { text: [`${start.name.zh}时，请 AlphainO：`, `${start.name.en}: ask AlphainO to`] }),
    h(Native, { key: "words", mount: (element: HTMLElement, life: Life) => {
      const field: FieldHandle = fieldsFor(life).field(element, { text: ask.peek(), label: stay.say({ zh: "请 Agent 做什么", en: "What the agent is asked" }), shape: "short", onInput: () => { ask.value = field.text; } });
    } }),
    reason ? h(AlertBar, { tone: "warn", text: pair(reason) }) : terms && h(SettingIntro, { text: [
      `由 ${terms.name} 回答，费用记在“${terms.accountLabel}”上，每天最多 ${PER_DAY} 次。它只阅读和回答，回答写在任务的评论里${isTeam ? "，能看到任务的同事都能读到" : ""}。只在这台设备上运行。`,
      `${terms.name} answers, paid by “${terms.accountLabel}”, at most ${PER_DAY} times a day. It only reads and answers, in a comment on the task${isTeam ? ", which colleagues who see the task can read" : ""}. Runs on this device only.`,
    ] }),
    one && h(SettingIntro, { text: pair(stateOf(one, stay.me)) }),
    one && h(Button, { label: pair(deleteAutomation.name), tone: "quiet", onPress: () => act(async () => { await stay.call(deleteAutomation, { automation: one.automation }, options); deleted(one); }) }),
    trouble.value && h(AlertBar, { tone: "crit", text: pair(trouble.value) }));
  };
});

/** The line with Undo outlives the dialog, so it speaks for the module. */
export function drawAutomation({ use, work }: Context): Draw {
  const deleted = ({ when, ask }: Automation) => {
    toast(use(screens).host.home, { key: "flow.deleted", text: ["已删除自动化", "Automation deleted"], action: { label: ["撤销", "Undo"], onPress: () => work.run({ lane: "now" }, async caller => { await caller.call(createAutomation, { when, ask }); }) } });
  };
  return (screen, stay) => { mount(screen, stay, () => h(EditAutomation, { screen, stay, deleted, fieldsFor: use(fields) })); };
}

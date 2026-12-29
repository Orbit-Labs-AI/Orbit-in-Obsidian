import { automations, deleteAutomation, example, PER_DAY, starts, startOf, turnOff, turnOn, type Automation } from "../../contracts/flow.ts";
import { status } from "../../contracts/model.ts";
import { Refusal, type Draw, type Key, type Of, type Screen, type Stay, type Words } from "../../kernel/index.ts";
import { AlertBar, Button, component, h, LoadingState, mount, pair, PlainField, s, SettingIntro, SettingSheet, state } from "../../ui/index.ts";
import { stateOf } from "./page.ts";

const failed: Words = { zh: "没有完成，可以再试一次。", en: "That did not work. You can try again." };

const EditAutomation = component({
  id: "flow-automation", name: ["自动化", "Automation"], purpose: ["写一句话：发生某件事时，请 Agent 做什么；开启前说明由谁回答、谁付费。", "One sentence: when something happens, what the agent is asked. Who answers and who pays is said before it is turned on."],
  props: { screen: s.own<Screen>(), stay: s.own<Stay>() }, words: {}, role: "group", keys: [], states: { rest: ["平时", "At rest"] },
}, ui => {
  const { screen, stay } = ui.props.peek(), { automation } = (screen.input ?? {}) as { readonly automation?: Key<"automation"> | null };
  const had = state<Automation | null | undefined>(automation ? undefined : null), ask = state(automation ? "" : stay.say(example)), typed = state(!automation);
  const now = state<Of<typeof status.output> | null>(null), trouble = state<Words | null>(null);
  if (automation) ui.life.own(stay.live(automations, { where: one => one.automation === automation }, ([one]) => {
    if (one && !typed.peek()) ask.value = one.ask;
    had.value = one ?? null;
  }));
  ui.life.own(stay.answer(status, {}, answer => { now.value = answer; }, () => { trouble.value = failed; }));
  const act = async (work: () => PromiseLike<unknown>) => {
    trouble.value = null;
    try { await work(); screen.close(); } catch (error) {
      const says = error instanceof Refusal ? error.says as Words | undefined : undefined;
      if (!says) ui.ground.report(error);
      trouble.value = says ?? failed;
    }
  };
  return () => {
    const one = had.value, { terms, blocked } = now.value ?? {}, start = startOf(one?.when ?? starts[0]!.id)!;
    if (one === undefined || !now.value) return trouble.value ? h(AlertBar, { tone: "crit", text: pair(trouble.value) }) : h(LoadingState, { kind: "line" });
    const isOn = !!one?.agreed && ask.value === one.ask, options = one ? { expect: one.$.revision } : {};
    const agreed = terms && { model: terms.model, thinking: terms.level, account: terms.account, destination: terms.destination };
    return h(SettingSheet, { act: isOn
      ? h(Button, { label: pair(turnOff.name), onPress: () => act(() => stay.call(turnOff, { automation: one.automation }, options)) })
      : h(Button, { label: pair(turnOn.name), tone: "main", blocked: blocked ? pair(blocked.says) : !ask.value.trim() ? pair(turnOn.refuses.empty) : undefined,
          onPress: ({ event }) => agreed && act(() => stay.call(turnOn, { automation: one?.automation ?? null, when: start.id, ask: ask.value, agreed }, { ...options, press: screen.pressed(event) })) }) },
    h(SettingIntro, { text: [`${start.name.zh}时，请 AlphainO：`, `${start.name.en}: ask AlphainO to`] }),
    h(PlainField, { label: ["请 Agent 做什么", "What the agent is asked"], kind: "words", value: ask, onCommit: value => { typed.value = true; ask.value = value; } }),
    blocked ? h(AlertBar, { tone: "warn", text: pair(blocked.says) }) : terms && h(SettingIntro, { text: [
      `由 ${terms.name} 回答，费用记在“${terms.accountLabel}”上，每天最多 ${PER_DAY} 次。它只阅读和回答，回答写在任务的评论里。只在这台设备上运行。`,
      `${terms.name} answers, paid by “${terms.accountLabel}”, at most ${PER_DAY} times a day. It only reads and answers, in a comment on the task. Runs on this device only.`,
    ] }),
    one && h(SettingIntro, { text: pair(stateOf(one, undefined)) }),
    one && h(Button, { label: pair(deleteAutomation.name), tone: "quiet", onPress: () => act(() => stay.call(deleteAutomation, { automation: one.automation }, options)) }),
    trouble.value && h(AlertBar, { tone: "crit", text: pair(trouble.value) }));
  };
});

export const drawAutomation: Draw = (screen, stay) => { mount(screen, stay, () => h(EditAutomation, { screen, stay })); };

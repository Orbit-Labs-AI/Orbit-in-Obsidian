import { saveTemplate, templateDialog } from "../../contracts/flow.ts";
import { fields, type FieldHandle, type FieldsService } from "../../contracts/editor.ts";
import { Refusal, type Context, type Draw, type Screen, type Stay, type Words } from "../../kernel/index.ts";
import { AlertBar, Button, component, h, mount, Native, pair, s, SettingIntro, SettingSheet, state } from "../../ui/index.ts";

const failed: Words = { zh: "没有完成，可以再试一次。", en: "That did not work. You can try again." };
const words = {
  name: { zh: "模板名称", en: "Template name" }, step: { zh: "步骤名称", en: "Step name" }, approvers: { zh: "批准人（用逗号分隔）", en: "Approvers (comma separated)" },
  need: { zh: "至少几位批准", en: "How many must approve" }, emergency: { zh: "紧急负责人（可不填）", en: "Emergency member (optional)" },
  intro: { zh: "一个有名称的批准模板：项目绑定后，完成任务、结束项目或发布笔记前必须走完这些步骤。", en: "A named approval template: a bound project must finish its steps before a task is done, the project closes or a note is published." },
} as const satisfies Record<string, Words>;

const MakeTemplate = component({
  id: "flow-template", name: ["流程模板", "Flow template"], purpose: ["写一个带批准步骤的模板。", "Write a template with approval steps."],
  props: { screen: s.own<Screen>(), stay: s.own<Stay>(), fieldsFor: s.own<FieldsService>() }, words: {}, role: "group", keys: [], states: { rest: ["平时", "At rest"] },
}, ui => {
  const { screen, stay, fieldsFor } = ui.props.peek();
  const name = state(""), step = state(""), approvers = state(""), need = state("1"), emergency = state(""), trouble = state<Words | null>(null);
  const field = (key: string, current: typeof name, label: Words) => h(Native, { key, mount: (element: HTMLElement, life) => {
    const handle: FieldHandle = fieldsFor(life).field(element, { text: current.peek(), label: stay.say(label), shape: "short", onInput: () => { current.value = handle.text; } });
  } });
  const create = async (event: unknown) => {
    trouble.value = null;
    const people = approvers.peek().split(/[,，、]/u).map(one => one.trim()).filter(Boolean);
    try {
      await stay.call(saveTemplate, {
        name: name.peek().trim(), guards: ["task-done", "project-close", "note-publish"],
        stages: [[{ id: "approve", name: step.peek().trim() || name.peek().trim(), by: "approval", approvers: people, need: Number(need.peek()) || 1, separation: true, humanOnly: false }]],
        emergency: emergency.peek().trim() || null,
      }, { press: screen.pressed(event) });
      screen.close();
    } catch (error) {
      const says = error instanceof Refusal ? error.says as Words | undefined : undefined;
      if (!says) ui.ground.report(error);
      trouble.value = says ?? failed;
    }
  };
  return () => h(SettingSheet, {
    act: h(Button, { label: pair(saveTemplate.name), tone: "main", blocked: !name.peek().trim() || !step.peek().trim() || !approvers.peek().trim() ? pair(saveTemplate.refuses!.invalid!) : undefined, onPress: ({ event }) => create(event) }),
  },
  h(SettingIntro, { text: [words.intro.zh, words.intro.en] }),
  field("name", name, words.name), field("step", step, words.step), field("approvers", approvers, words.approvers),
  field("need", need, words.need), field("emergency", emergency, words.emergency),
  trouble.value && h(AlertBar, { tone: "crit", text: pair(trouble.value) }));
});

export function drawTemplate({ use }: Context): Draw {
  return (screen, stay) => { mount(screen, stay, () => h(MakeTemplate, { screen, stay, fieldsFor: use(fields) })); };
}

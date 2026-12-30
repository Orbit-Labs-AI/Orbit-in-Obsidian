import { flowGuardKinds, flowTemplates, saveTemplate, templateDialog, type FlowGuardKind, type FlowStep, type StepBy } from "../../contracts/flow.ts";
import { identityChanged, members, type Members } from "../../contracts/identity.ts";
import { matchSeats } from "../../contracts/review.ts";
import { digest, same, type Draw, type Of, type Stay } from "../../kernel/index.ts";
import { watchPoint } from "../../shared/points.ts";
import {
  ActionRow, AlertBar, asWritten, Button, Checkbox, h, mount, pair, Picker, PlainField, SettingIntro, SettingItemRow, SettingSheet,
  state, TextField, type PickerOption, type Words,
} from "../../ui/index.ts";
import { submission } from "./forms.ts";

const by = {
  approval: ["直接批准", "Direct approval"], review: ["审阅通过", "Approved review"], decision: ["决策已定", "Concluded decision"],
} as const satisfies Record<StepBy, Words>;

const stepId = (stay: Stay) => digest(`${stay.me}:${stay.now()}:${Math.random()}`).slice(0, 20);
const changed: Words = ["模板已更改。你的草稿仍在这里，请复制修改内容后重新打开模板。", "The template changed. Your draft is still here. Copy your edits before reopening the template."];

function draft(stay: Stay, step?: FlowStep) {
  const solo = stay.workspace.kind === "solo";
  const id = step?.id ?? stepId(stay);
  const name = state(step?.name ?? ""), basis = state<string>(step?.by ?? "approval");
  const approvers = state<readonly string[]>(step?.approvers ?? (solo ? [stay.me] : [])), need = state(String(step?.need ?? 1));
  const separation = state(step?.separation ?? !solo), humanOnly = state(step?.humanOnly ?? false);
  const read = (): FlowStep => ({
    id, name: name.value.trim(), by: basis.value as StepBy, approvers: approvers.value, need: Number(need.value),
    separation: separation.value, ...((step?.humanOnly !== undefined || humanOnly.value) && { humanOnly: humanOnly.value }),
  });
  return { id, name, basis, approvers, need, separation, humanOnly, read };
}

export const drawTemplate: Draw = (screen, stay) => {
  mount(screen, stay, ({ ground, life }) => {
    const { kept } = screen.input as Of<typeof templateDialog.input>;
    const before = kept && stay.get(flowTemplates, kept);
    if (kept && !before) return () => h(AlertBar, { tone: "warn", text: ["找不到这个版本，请重新打开模板。", "This version is missing. Reopen the template."] });
    const solo = stay.workspace.kind === "solo", submit = submission(ground);
    const stale = state(false);
    const checkVersion = () => {
      stale.value = !!before && (stay.get(flowTemplates, before.kept)?.$.revision !== before.$.revision ||
        [...stay.all(flowTemplates)].some(one => one.template === before.template && one.version > before.version));
    };
    if (before) life.own(stay.live(flowTemplates, { where: one => one.template === before.template }, checkVersion));
    const name = state(before?.name ?? ""), emergency = state(before?.emergency ?? ""), ownException = state(emergency.peek() === stay.me);
    const kinds = new Set<FlowGuardKind>([...before?.guards ?? [], ...Object.keys(flowGuardKinds) as FlowGuardKind[]]);
    const guards = [...kinds].map(kind => ({ kind, checked: state(before?.guards.includes(kind) ?? true) }));
    const stages = state(before?.stages.map(stage => stage.map(step => draft(stay, step))) ?? [[draft(stay)]]);
    const current = state(stages.peek()[0]![0]!);
    const options = state<readonly PickerOption[]>([]);
    if (!solo) {
      const load = (directory?: Members) => {
        options.value = (directory?.list() ?? []).filter(member => !member.left).map(member => ({
          id: member.key, label: asWritten(member.name), keywords: member.also,
          person: { name: member.name, kind: member.me ? "me" : "person" },
        }));
      };
      const roster = watchPoint(stay, members, load);
      life.own(roster.dispose);
      stay.on(identityChanged, () => load(roster.now));
    }
    return () => {
      const all = stages.value, step = current.value, at = all.findIndex(stage => stage.includes(step));
      const add = (parallel: boolean) => {
        const next = draft(stay);
        stages.value = parallel ? all.map((stage, i) => i === at ? [...stage, next] : stage) : [...all, [next]];
        current.value = next;
      };
      const remove = () => {
        const rest = all.map(stage => stage.filter(one => one !== step)).filter(stage => stage.length);
        stages.value = rest;
        current.value = rest[Math.min(at, rest.length - 1)]![0]!;
      };
      const input = {
        ...before && { template: before.template }, name: name.value.trim(),
        guards: guards.filter(one => one.checked.value).map(one => one.kind),
        stages: all.map(stage => stage.map(one => one.read())),
        emergency: solo ? (ownException.value ? stay.me : null) : emergency.value || null,
      };
      const valid = input.name && input.guards.length && input.stages.flat().every(one => one.name && one.need <= one.approvers.length) && saveTemplate.input.check(input).ok;
      const impossible = solo && valid && input.stages.some(stage =>
        !matchSeats(stage.map(one => ({ id: one.id, count: one.need, qualified: one.approvers })), [stay.me]).complete);
      const save = (event: unknown) => {
        checkVersion();
        if (stale.peek()) return;
        // Actions refer to a step ID across versions. A changed stage also changes the prerequisites of every later stage.
        let renew = !!before && !same(input.guards, before.guards);
        const stages = input.stages.map((stage, i) => {
          renew ||= !!before && !same(stage, before.stages[i]);
          return renew ? stage.map(one => ({ ...one, id: stepId(stay) })) : stage;
        });
        return submit.run(() => stay.call(saveTemplate, { ...input, stages }, { press: screen.pressed(event) }), () => screen.close());
      };
      return h(SettingSheet, { act: h(Button, {
        label: ["保存模板", "Save template"], tone: "main", onPress: ({ event }) => save(event),
        blocked: stale.value ? changed : impossible ? ["个人空间的每个阶段只能由你批准一次。", "In a personal workspace, you can approve only once per stage."]
          : valid ? undefined : pair(saveTemplate.refuses!.invalid!),
      }) },
      stale.value && h(AlertBar, { tone: "warn", text: changed }),
      h(TextField, { label: ["模板名称", "Template name"], value: name, first: true }),
      h(ActionRow, { label: ["需要批准的操作", "Require approval for"] },
        guards.map(({ kind, checked }) => h(Checkbox, { key: kind, label: pair(flowGuardKinds[kind]), checked }))),
      h(SettingIntro, { text: solo ? ["每个步骤各占一个阶段，依次进行。", "Use one stage for each step. Stages run in order."]
        : ["阶段依次进行。同一阶段的步骤并行，每人只能批准其中一步。", "Stages run in order. Parallel steps need different approvers."] }),
      all.map((stage, i) => stage.map((one, j) => {
        const title: Words = [`第 ${i + 1} 阶段，第 ${j + 1} 步`, `Stage ${i + 1}, step ${j + 1}`];
        return one !== step
          ? h(SettingItemRow, { key: one.id, name: title, beside: one.name.value ? asWritten(one.name.value) : ["未命名", "Untitled"] },
            h(Button, { label: ["编辑", "Edit"], onPress: () => { current.value = one; } }))
          : [
            h(SettingIntro, { text: title, lead: true }),
            h(TextField, { key: one.id, label: ["步骤名称", "Step name"], value: one.name }),
            h(Picker, { label: ["通过条件", "What counts"], options: Object.entries(by).map(([id, label]) => ({ id, label })), value: one.basis }),
            !solo && h(Picker, { label: ["批准人", "Approvers"], kind: "people", multiple: true, searchable: true, options: options.value, selected: one.approvers }),
            !solo && h(PlainField, { label: ["至少几位批准", "Approvals needed"], value: one.need, kind: "number", min: 1, max: 50, steps: true }),
            !solo && h(Checkbox, { label: ["经办人不能批准", "Exclude people who did the work"], checked: one.separation }),
            one.basis.value === "approval" && h(Checkbox, { label: ["禁止紧急豁免", "Never allow an exception"], checked: one.humanOnly }),
            h(ActionRow, { label: title },
              !solo && stage.length < 20 && h(Button, { label: ["添加并行步骤", "Add parallel step"], icon: "plus", onPress: () => add(true) }),
              all.flat().length > 1 && h(Button, { label: ["移除步骤", "Remove step"], onPress: remove })),
          ];
      })),
      all.length < 20 && h(Button, { label: ["添加阶段", "Add stage"], icon: "plus", onPress: () => add(false) }),
      solo ? h(Checkbox, { label: ["允许我签发紧急豁免", "Let me grant emergency exceptions"], checked: ownException })
        : h(Picker, { label: ["紧急负责人（可选）", "Emergency member (optional)"], kind: "people", value: emergency, options: options.value, searchable: true, clearable: true }),
      submit.alert());
    };
  });
};

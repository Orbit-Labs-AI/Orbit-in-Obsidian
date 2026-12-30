import { decisions, decisionModule } from "../../contracts/decision.ts";
import type { PartCode } from "../../contracts/detail.ts";
import {
  approveStep, bindTemplate, flowActions, flowBindings, flowExceptions, flowGuardKinds, flowNotices, flowRules, flowTemplates,
  gateDoersOf, gateStateOf, grantException, permitsException, sendBackStep, templateKeyOf,
  type FlowBinding, type FlowGuardKind, type FlowTemplate, type GateLook,
} from "../../contracts/flow.ts";
import { projects, type ProjectKey } from "../../contracts/project.ts";
import { reviews, reviewModule } from "../../contracts/review.ts";
import { tasks } from "../../contracts/task.ts";
import type { Stay, Words } from "../../kernel/index.ts";
import { ActionRow, AlertBar, asWritten, Button, derived, h, mount, pair, Picker, SettingIntro, SettingItemRow, state, WritingField } from "../../ui/index.ts";
import { dateAndTime, manages, submission } from "./forms.ts";

export const approvalState = (look: GateLook, project: ProjectKey, template: FlowTemplate, now: number) =>
  gateStateOf(look, project, template.guards[0] ?? "task-done", now, gateDoersOf(look, project, template.guards))!;

export function latestTemplates(all: Iterable<FlowTemplate>) {
  const latest = new Map<string, FlowTemplate>();
  for (const row of all) if ((latest.get(row.template)?.version ?? 0) < row.version) latest.set(row.template, row);
  return [...latest.values()];
}

export const stageNames = (template: FlowTemplate) => template.stages.map(stage => stage.map(one => one.name).join(" + ")).join(" → ");

const version = ({ name, version }: FlowTemplate): Words => ({ zh: `${name}，第 ${version} 版`, en: `${name}, version ${version}` });

export function versionName(stay: Stay, binding: FlowBinding): Words {
  const template = stay.get(flowTemplates, templateKeyOf(binding.template, binding.version));
  return template ? version(template) : bindTemplate.refuses!["no-template"]!;
}

export const projectPart: PartCode = {
  says(item, stay, show) {
    const project = item as ProjectKey;
    const tell = () => {
      const row = stay.get(projects, project), bound = stay.get(flowBindings, project);
      if (!row || row.archived) return show(null);
      if (bound) return show(versionName(stay, bound));
      show(manages(stay, row) && [...stay.all(flowTemplates)].length ? { zh: "选择流程模板", en: "Choose a flow template" } : null);
    };
    const stops = [stay.live(projects, { where: one => one.key === project }, tell), stay.live(flowBindings, { where: one => one.project === project }, tell),
      stay.live(flowTemplates, {}, tell), stay.rights(tell)];
    return () => stops.forEach(stop => stop());
  },
  draw(screen, stay) {
    mount(screen, stay, ({ ground, life }) => {
      const { item: project } = screen.input as { item: ProjectKey };
      const submit = submission(ground), selected = state(""), granting = state(false), reason = state(""), kind = state("");
      const expiry = dateAndTime(stay, ["到期时间", "Expires"]);
      const revision = state(0), refresh = () => { revision.value = revision.peek() + 1; };
      const onProject = { where: (row: { project?: string | null }) => row.project === project };
      life.own(stay.live(projects, { where: row => row.key === project }, refresh));
      life.own(stay.live(flowBindings, onProject, () => {
        if (granting.peek()) kind.value = "";
        refresh();
      }));
      life.own(stay.live(flowTemplates, {}, refresh));
      life.own(stay.live(flowActions, onProject, refresh));
      life.own(stay.live(flowExceptions, onProject, refresh));
      life.own(stay.live(flowRules, onProject, refresh));
      life.own(stay.live(flowNotices, onProject, refresh));
      life.own(stay.live(tasks, {}, refresh));
      if (stay.isOn(reviewModule)) life.own(stay.live(reviews, {}, refresh));
      if (stay.isOn(decisionModule)) life.own(stay.live(decisions, {}, refresh));
      life.own(stay.rights(refresh));

      const view = derived(() => {
        revision.value;
        const row = stay.get(projects, project), bound = stay.get(flowBindings, project);
        const template = bound && stay.get(flowTemplates, templateKeyOf(bound.template, bound.version));
        const gate = template && approvalState(stay, project, template, stay.now());
        return { row, bound, template, gate, choices: latestTemplates(stay.all(flowTemplates)), edit: !!row && manages(stay, row) };
      });
      return () => {
        const { row, bound, template, gate, choices, edit } = view.value;
        if (!row || row.archived) return null;
        const bind = (next: FlowTemplate, event: unknown) => submit.run(() => stay.call(bindTemplate, {
          project, template: next.template, version: next.version, upgrade: !!bound,
        }, { press: screen.pressed(event), ...bound && { expect: bound.$.revision } }));
        if (!bound) {
          if (!edit || !choices.length) return null;
          const choice = choices.length === 1 ? choices[0] : choices.find(one => one.kept === selected.value);
          return [
            choices.length > 1 && h(Picker, { label: ["流程模板", "Flow template"], value: selected, searchable: true,
              options: choices.map(one => ({ id: one.kept, label: pair(version(one)) })) }),
            choice && h(SettingItemRow, { name: pair(version(choice)), beside: asWritten(stageNames(choice)) },
              h(Button, { label: ["使用模板", "Use template"], tone: "main", onPress: ({ event }) => bind(choice, event) })),
            submit.alert(),
          ];
        }
        if (!template || !gate) return h(AlertBar, { tone: "warn", text: pair(bindTemplate.refuses!["no-template"]!) });
        const latest = choices.find(one => one.template === bound.template && one.version > bound.version);
        const pending = gate.stages.find(stage => stage.some(step => !step.satisfied));
        const canGrant = pending && !stay.by.agent && template.emergency === stay.me && permitsException(template) && !gate.conflicts.length;
        const grantKind = template.guards.find(one => one === kind.value);
        const chooseAgain = grantKind ? undefined : ["流程已更改，请重新选择要豁免的操作。", "The flow changed. Select the action again."] as const;
        const expiresAt = expiry.value();
        return [
          h(SettingItemRow, { name: pair(version(template)) },
            edit && latest && h(Button, { label: [`升级到第 ${latest.version} 版`, `Upgrade to version ${latest.version}`], onPress: ({ event }) => bind(latest, event) })),
          !pending && h(SettingIntro, { text: ["所有步骤均已通过。", "All steps approved."] }),
          pending?.map(step => {
            const eligible = !stay.by.agent && step.by === "approval" && !step.satisfied && step.eligible.includes(stay.me);
            const act = (operation: typeof approveStep | typeof sendBackStep, event: unknown) =>
              submit.run(() => stay.call(operation, { project, step: step.id }, { press: screen.pressed(event) }));
            return h(SettingItemRow, { key: step.id, name: asWritten(step.name),
              beside: step.by === "review" ? [`审阅通过 ${step.have}/${step.need}`, `Reviews approved: ${step.have}/${step.need}`]
                : step.by === "decision" ? [`已参与决策 ${step.have}/${step.need}`, `Decision participants: ${step.have}/${step.need}`]
                : [`第 ${step.round} 轮，已通过 ${step.have}/${step.need}`, `Round ${step.round}, ${step.have}/${step.need} approved`] },
            eligible && !step.approved.includes(stay.me) && h(Button, { label: ["批准", "Approve"], onPress: ({ event }) => act(approveStep, event) }),
            eligible && h(Button, { label: ["退回", "Send back"], onPress: ({ event }) => act(sendBackStep, event) }));
          }),
          canGrant && !granting.value && h(Button, { label: ["紧急豁免", "Emergency exception"], onPress: () => { kind.value = template.guards[0]!; granting.value = true; } }),
          canGrant && granting.value && [
            h(Picker, { label: ["豁免操作", "Allow without approval"], value: kind, problem: chooseAgain,
              options: template.guards.map((id: FlowGuardKind) => ({ id, label: pair(flowGuardKinds[id]) })) }),
            h(WritingField, { label: ["原因", "Reason"], value: reason, lines: "one" }),
            expiry.draw(),
            h(SettingIntro, { text: ["签发后会创建补交任务。", "Granting an exception creates a follow-up task."] }),
            h(ActionRow, { label: pair(grantException.name) },
              h(Button, { label: ["签发豁免", "Grant exception"],
                blocked: chooseAgain ?? (!reason.value.trim() ? pair(grantException.refuses!["no-reason"]!) : !expiresAt || Date.parse(expiresAt) <= stay.now() ? pair(grantException.refuses!.past!) : undefined),
                onPress: ({ event }) => grantKind && submit.run(() => stay.call(grantException, {
                  project, kind: grantKind, reason: reason.peek().trim(), expiresAt: expiresAt!,
                }, { press: screen.pressed(event), expect: { [`${flowBindings.id}/${project}`]: { template: bound.template, version: bound.version } } }),
                () => { granting.value = false; reason.value = ""; expiry.clear(); }) }),
              h(Button, { label: ["取消", "Cancel"], onPress: () => { granting.value = false; } })),
          ],
          submit.alert(),
        ];
      };
    });
  },
};

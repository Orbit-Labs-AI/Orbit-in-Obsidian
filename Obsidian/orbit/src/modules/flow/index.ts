import { isActive, requests, startRequest, type Agreed } from "../../contracts/agent.ts";
import { piModelOf } from "../../contracts/crew.ts";
import {
  agreementOf, approveStep, automations, bindTemplate, changeAutomation, disableRule, flowActions, flowBindings, flowExceptions, flowNotices, flowRules, flowTemplates,
  flowModule, forgetRun, gateDoersOf, gateStateOf, grantException, isOn, PER_DAY, recordNotice, recordRun, requestOf, runs, saveTemplate, sendBackStep, setRule, startOf,
  templateKeyOf, turnOn, untilOf, type FlowRule, type Run, type Skip,
} from "../../contracts/flow.ts";
import { members, type Members } from "../../contracts/identity-team.ts";
import { maintainers, type Maintainers } from "../../contracts/maintainers.ts";
import { canonical, type NewRequest } from "../../contracts/mention.ts";
import { projects, type ProjectKey } from "../../contracts/project.ts";
import { createTask, tasks, type TaskKey } from "../../contracts/task.ts";
import { digest, implement, Refusal, same, type Act, type Key, type Look, type Speaker, type Tx } from "../../kernel/index.ts";
import { drawAutomation } from "./dialog.ts";
import { drawPage } from "./page.ts";
import { drawTemplate } from "./template.ts";

const KEPT = 200, DAY = 86_400_000;
const PI_NOT_FOR_FLOW = {
  zh: "自动化不能使用 Pi 中的订阅；请为 AlphainO 改选 API 模型后再开启。",
  en: "Automations can’t use a subscription in Pi. Choose an API model for AlphainO before turning it on.",
} as const;
const INVALID = { zh: "请检查输入", en: "Check the input" };

function skipOf(error: unknown): Skip | "asked" | null {
  if (!(error instanceof Refusal)) throw error;
  const { code } = error;
  if (code === "limit" || code === "stale") return null;
  return code === "reused" || code === "over" ? "asked" : code === "not-agreed" ? "terms" : code === "gone" ? "gone" : "agent";
}

function isBroughtIn({ do: changes }: Act): boolean {
  const made = changes.filter(change => change.in === tasks.id && change.made), keys = new Set(made.map(({ id }) => id));
  return changes.some(({ old }) => old) || made.filter(({ set }) => !keys.has(String(set["parent"]))).length > 1;
}

function proper(when: string, ask: string): void {
  if (!ask.trim()) throw new Refusal("empty", turnOn.refuses.empty);
  if (!startOf(when)) throw new Refusal("unknown", turnOn.refuses.unknown);
}

const actionKeyOf = (project: ProjectKey, step: string, kind: "approve" | "send-back", person: string, round: number): Key<"flow-action"> =>
  `flow-action:${digest(JSON.stringify([project, step, kind, person, round]))}` as Key<"flow-action">;

const noticeKeyOf = (...parts: readonly unknown[]): Key<"flow-notice"> => `flow-notice:${digest(JSON.stringify(parts))}` as Key<"flow-notice">;
const noticeToken = (notice: string, rule: string | undefined, project: string | undefined, why: string, at: string, text: string): string =>
  JSON.stringify([notice, rule ?? null, project ?? null, why, at, text]);
const ruleToken = (rule: string, why: string, at: string): string => JSON.stringify([rule, why, at]);

export default implement(flowModule, context => {
  const { own, work, me } = context;
  let isBusy = false;
  const standing = (run: Run | undefined) => { const one = run && own.get(automations, run.automation); return isOn(one, me) && agreementOf(one) === run!.under ? one : undefined; };
  const agreedTo = (consent: Key, request: NewRequest, look: Pick<Look, "get">): Agreed => {
    const run = own.get(runs, consent as Run["run"]), one = standing(run);
    if (run?.state !== "due" || !one || !same(canonical(requestOf(one, run, me)), canonical(request))) throw new Refusal("not-agreed", startRequest.refuses["not-agreed"]);
    const task = look.get(tasks, run.on as TaskKey);
    if (!task || task.archived || task.$.private) throw new Refusal("gone", startRequest.refuses.gone);
    return one.agreed;
  };
  const record = async ({ run, automation, under, on, at }: Pick<Run, "run" | "automation" | "under" | "on" | "at">, state: Run["state"], why: Skip | null = null) => {
    await own.call(recordRun, { run, automation, under, on, at, state, why });
  };
  const begin = async (run: Run, caller: Speaker): Promise<void> => {
    const one = standing(run), isLate = () => Date.parse(untilOf(run)) <= context.now();
    if (!one) return record(run, "skipped", "off");
    if (isLate()) return record(run, "skipped", "late");
    try { await caller.call(startRequest, { consent: run.run, ...requestOf(one, run, me) }); } catch (error) {
      const fate = isLate() ? "late" : !standing(run) ? "off" : skipOf(error);
      return fate === "asked" ? record(run, "asked") : fate ? record(run, "skipped", fate) : undefined;
    }
    await record(run, "asked");
  };
  const start = (): void => work.once("start", "now", async caller => {
    const all = [...own.all(runs)].toSorted((a, b) => a.at < b.at ? -1 : 1);
    for (const run of all.slice(0, -KEPT)) if (run.state !== "due") await own.call(forgetRun, { run: run.run }, { expect: run.$.revision });
    for (const run of all.filter(({ state }) => state === "due")) {
      if (isBusy) return;
      await begin(run, caller);
    }
  });
  context.live(requests, { where: ({ state }) => isActive(state) }, active => {
    isBusy = active.length > 0;
    if (!isBusy) work.after(0, "free", start);
  });

  const projectOfTask = (key: TaskKey, depth = 0): ProjectKey | null => {
    const row = context.get(tasks, key);
    if (!row || depth > 8) return null;
    return row.project ?? (row.parent ? projectOfTask(row.parent, depth + 1) : null);
  };

  const maintains = (tx: Tx): boolean => tx.by.person === context.me && !tx.by.agent && context.role() === "maintainer";
  const bound = (tx: Tx, project: ProjectKey) => {
    const binding = tx.get(flowBindings, project);
    if (!binding) return null;
    const template = tx.get(flowTemplates, templateKeyOf(binding.template, binding.version));
    return template ? { binding, template } : null;
  };

  const stateIn = (tx: Tx, project: ProjectKey, kind: "task-done" | "project-close" | "note-publish") => {
    const found = bound(tx, project);
    if (!found) return { found: null, state: null } as const;
    return { found, state: gateStateOf(tx, project, kind, context.now()) } as const;
  };

  let roster: Maintainers | undefined, directory: Members | undefined;
  context.defer(context.items(maintainers, ([item]) => { roster = item?.code; }));
  context.defer(context.items(members, ([item]) => { directory = item?.code; }));
  const isMaintainerPerson = (person: string): boolean =>
    (person === context.me && context.role() === "maintainer") || roster?.maintains(person) === true;
  const ruleAuthorAllowed = (rule: FlowRule): boolean => {
    if (context.workspace.kind !== "team") return rule.setBy === context.me;
    if (directory?.of(rule.setBy)?.left) return false;
    if (isMaintainerPerson(rule.setBy)) return true;
    if (rule.project) return context.get(projects, rule.project)?.lead === rule.setBy;
    return false;
  };

  const allowedNotices = new Set<string>(), allowedDisables = new Set<string>();
  const postNotice = async (
    caller: Speaker,
    input: { notice: Key<"flow-notice">; rule: Key<"flow-rule">; project?: ProjectKey; why: "post" | "deadline" | "loop"; at: string; text: string },
  ): Promise<void> => {
    const token = noticeToken(input.notice, input.rule, input.project, input.why, input.at, input.text);
    allowedNotices.add(token);
    try { await caller.call(recordNotice, input); } finally { allowedNotices.delete(token); }
  };
  const switchOffRule = async (caller: Speaker, input: { rule: Key<"flow-rule">; why: "loop"; at: string }): Promise<void> => {
    const token = ruleToken(input.rule, input.why, input.at);
    allowedDisables.add(token);
    try { await caller.call(disableRule, input); } finally { allowedDisables.delete(token); }
  };

  const fireRules = async (event: FlowRule["when"], changed: { readonly project: ProjectKey | null; readonly task?: TaskKey | null }, source: { readonly at: string; readonly hops: number; readonly act: string }, caller: Speaker): Promise<void> => {
    for (const rule of context.all(flowRules)) {
      if (rule.disabled || rule.when !== event || !ruleAuthorAllowed(rule)) continue;
      if (rule.project && rule.project !== changed.project) continue;
      const notice = noticeKeyOf(rule.rule, source.act);
      if (source.hops >= 3) {
        await switchOffRule(caller, { rule: rule.rule, why: "loop", at: source.at });
        const loopNotice = noticeKeyOf(rule.rule, source.act, "loop");
        if (!context.get(flowNotices, loopNotice)) await postNotice(caller, {
          notice: loopNotice, rule: rule.rule, ...(rule.project ? { project: rule.project } : {}), why: "loop", at: source.at,
          text: `Rule “${rule.title}” switched itself off after three steps in a chain.`,
        });
        continue;
      }
      if (!context.get(flowNotices, notice)) await postNotice(caller, {
        notice, rule: rule.rule, ...(rule.project ? { project: rule.project } : {}), why: "post", at: source.at,
        text: rule.title ? `${rule.title}: ${rule.words}` : rule.words,
      });
    }
  };

  context.live(flowRules, {}, rows => {
    for (const rule of rows) {
      const deadline = rule.deadline;
      if (!deadline || rule.disabled) continue;
      const notice = noticeKeyOf(rule.rule, "deadline", deadline);
      work.at(deadline, `flow-rule:${rule.rule}:${deadline}`, async caller => {
        if (context.get(flowNotices, notice)) return;
        const current = context.get(flowRules, rule.rule);
        if (!current || current.disabled || !ruleAuthorAllowed(current)) return;
        await postNotice(caller, {
          notice, rule: current.rule, ...(current.project ? { project: current.project } : {}), why: "deadline", at: deadline,
          text: current.title ? `Reminder: ${current.title} — ${current.words}` : `Reminder: ${current.words}`,
        });
      }, "every-device");
    }
  });

  return {
    alarms: start,
    follows: {
      async happened({ act, at, by, via, undoes, record: on, private: isPrivate }) {
        if (by.person !== me || by.agent || via === "automatic" || undoes || isPrivate || isBroughtIn(act)) return;
        for (const one of own.all(automations)) if (isOn(one, me) && one.when === flowModule.follows.happened.event.id) {
          await record({ run: `automation-run:${digest(JSON.stringify([one.automation, act.act]))}`, automation: one.automation, under: agreementOf(one), on: on as Key, at }, "due");
        }
        start();
      },
      async ruleNew(happened, caller) {
        if (happened.private || happened.undoes) return;
        const row = happened.now();
        if (!row) return;
        const project = row.project ?? (row.parent ? projectOfTask(row.parent) : null);
        await fireRules("task-created", { project, task: row.key }, { at: happened.at, hops: happened.act.hops ?? 0, act: happened.act.act }, caller);
      },
      async ruleTasks(happened, caller) {
        if (happened.private || happened.undoes) return;
        const status = (happened.set as { readonly status?: unknown }).status;
        if (status !== "done") return;
        const row = happened.now();
        if (!row) return;
        const project = row.project ?? (row.parent ? projectOfTask(row.parent) : null);
        const source = { at: happened.at, hops: happened.act.hops ?? 0, act: happened.act.act };
        await fireRules("task-done", { project, task: row.key }, source, caller);
        if (row.parent) {
          const parent = context.get(tasks, row.parent);
          if (parent) {
            const siblings = [...context.all(tasks)].filter(task => task.parent === row.parent);
            if (siblings.length && siblings.every(task => task.status === "done")) {
              const parentProject = parent.project ?? (parent.parent ? projectOfTask(parent.parent) : null);
              await fireRules("subtasks-done", { project: parentProject, task: parent.key }, source, caller);
            }
          }
        }
      },
      async ruleNotices(happened, caller) {
        if (happened.private || happened.undoes) return;
        const row = happened.now();
        if (!row) return;
        await fireRules("notice-posted", { project: row.project ?? null }, { at: happened.at, hops: happened.act.hops ?? 0, act: happened.act.act }, caller);
      },
    },
    operations: {
      createAutomation(tx, { when, ask }) {
        proper(when, ask);
        return { automation: tx.create(automations, { when, ask }) };
      },
      changeAutomation(tx, { automation, when, ask, agreed }) {
        if (agreed && piModelOf(agreed.model)) throw new Refusal("not-allowed", PI_NOT_FOR_FLOW);
        tx.change(automations, automation, { when, ask, agreed });
      },
      turnOn(tx, { automation, when, ask, agreed }) {
        proper(when, ask);
        if (piModelOf(agreed.model)) throw new Refusal("not-allowed", PI_NOT_FOR_FLOW);
        if (automation === null) return { automation: tx.create(automations, { when, ask, agreed }) };
        tx.do(changeAutomation, { automation, when, ask, agreed });
        return { automation };
      },
      turnOff(tx, { automation }) {
        tx.change(automations, automation, { agreed: null });
      },
      deleteAutomation(tx, { automation }) {
        tx.delete(automations, automation);
      },
      listAutomations(_, eye) {
        const all = [...eye.all(runs)];
        return { automations: [...eye.all(automations)].map(one => {
          const { automation, when, ask } = one;
          const last = all.filter(run => run.automation === automation).toSorted((a, b) => a.at < b.at ? 1 : -1)[0];
          return { automation, when, ask, on: isOn(one, me), last: last ? { at: last.at, on: last.on, state: last.state, why: last.why ?? null } : null };
        }) };
      },
      recordRun(tx, { run, automation, under, on, at, state, why }) {
        const had = tx.get(runs, run);
        if (had) { if (had.state === "due" && state !== "due") tx.change(runs, run, { state, why }); return; }
        const often = [...tx.all(runs)].filter(one => one.automation === automation && one.why !== "often" && Date.parse(at) - Date.parse(one.at) < DAY).length >= PER_DAY;
        tx.create(runs, { automation, under, on, at, ...often ? { state: "skipped", why: "often" } : { state, why } }, { key: run });
      },
      forgetRun(tx, { run }) { tx.delete(runs, run); },

      saveTemplate(tx, { template, name, guards, stages, emergency }) {
        if (context.workspace.kind === "team" && !maintains(tx)) throw new Refusal("not-maintainer", saveTemplate.refuses!["not-maintainer"]!);
        const ids = new Set<string>();
        const sound = stages.length > 0 && stages.every(stage => stage.length > 0 && stage.every(step => {
          if (!step.id.trim() || !step.name.trim() || ids.has(step.id) || step.need > step.approvers.length) return false;
          ids.add(step.id);
          return step.approvers.length === new Set(step.approvers).size;
        }));
        if (!sound || !guards.length || !name.trim()) throw new Refusal("invalid", saveTemplate.refuses!.invalid!);
        const id = template?.trim() || `tpl-${digest(name.trim()).slice(0, 10)}`;
        const versions = [...tx.all(flowTemplates)].filter(row => row.template === id).toSorted((a, b) => b.version - a.version);
        const latest = versions[0];
        const emergencyValue = emergency ?? null;
        if (latest && latest.name === name.trim() && same(latest.guards, guards) && same(latest.stages, stages) && (latest.emergency ?? null) === emergencyValue) {
          return { template: id, version: latest.version };
        }
        const version = (latest?.version ?? 0) + 1;
        tx.create(flowTemplates, { template: id, version, name: name.trim(), guards, stages, ...(emergencyValue !== null ? { emergency: emergencyValue } : {}) }, { key: templateKeyOf(id, version) });
        return { template: id, version };
      },
      bindTemplate(tx, { project, template, version, upgrade }) {
        const row = tx.get(projects, project);
        if (!row) throw new Refusal("no-project", bindTemplate.refuses!["no-project"]!);
        if (context.workspace.kind === "team" && !maintains(tx) && row.lead !== tx.by.person) throw new Refusal("not-lead", bindTemplate.refuses!["not-lead"]!);
        const versions = [...tx.all(flowTemplates)].filter(one => one.template === template).toSorted((a, b) => b.version - a.version);
        const chosen = version !== undefined && version !== null ? versions.find(one => one.version === version) : versions[0];
        if (!chosen) throw new Refusal("no-template", bindTemplate.refuses!["no-template"]!);
        const had = tx.get(flowBindings, project);
        if (had && had.template === template && had.version === chosen.version) return { project, template, version: chosen.version };
        if (had && !upgrade) throw new Refusal("already-bound", bindTemplate.refuses!["already-bound"]!);
        if (had) tx.change(flowBindings, project, { template, version: chosen.version });
        else tx.create(flowBindings, { template, version: chosen.version }, { key: project });
        return { project, template, version: chosen.version };
      },
      approveStep(tx, { project, step: stepId, note }) {
        const found = bound(tx, project);
        if (!found) throw new Refusal("no-template", approveStep.refuses!["no-template"]!);
        const { template } = found, step = template.stages.flat().find(one => one.id === stepId);
        if (!step) throw new Refusal("no-step", approveStep.refuses!["no-step"]!);
        if (step.by !== "approval") throw new Refusal("not-approval-step", approveStep.refuses!["not-approval-step"]!);
        if (!step.approvers.includes(tx.by.person)) throw new Refusal("not-approver", approveStep.refuses!["not-approver"]!);
        const state = gateStateOf(tx, project, template.guards[0] ?? "task-done", context.now(), gateDoersOf(tx, project, template.guards))!;
        const stageIndex = template.stages.findIndex(stage => stage.some(one => one.id === stepId));
        const stepState = state.stages[stageIndex]?.find(one => one.id === stepId);
        if (step.separation && stepState && !stepState.eligible.includes(tx.by.person)) throw new Refusal("separation", approveStep.refuses!.separation!);
        if (stepState?.satisfied) throw new Refusal("already-approved", approveStep.refuses!["already-approved"]!);
        if (state.stages.slice(0, stageIndex).some(stage => stage.some(one => !one.satisfied))) throw new Refusal("not-open", approveStep.refuses!["not-open"]!);
        const round = stepState?.round ?? 1;
        const key = actionKeyOf(project, stepId, "approve", tx.by.person, round);
        if (!tx.get(flowActions, key)) tx.create(flowActions, { project, step: stepId, kind: "approve", person: tx.by.person, round, at: new Date(context.now()).toISOString(), ...(note != null ? { note } : {}) }, { key });
        return { action: key };
      },
      sendBackStep(tx, { project, step: stepId, note }) {
        const found = bound(tx, project);
        if (!found) throw new Refusal("no-template", sendBackStep.refuses!["no-template"]!);
        const { template } = found, step = template.stages.flat().find(one => one.id === stepId);
        if (!step) throw new Refusal("no-step", sendBackStep.refuses!["no-step"]!);
        if (step.by !== "approval") throw new Refusal("not-approval-step", sendBackStep.refuses!["not-approval-step"]!);
        if (!step.approvers.includes(tx.by.person)) throw new Refusal("not-approver", sendBackStep.refuses!["not-approver"]!);
        const state = gateStateOf(tx, project, template.guards[0] ?? "task-done", context.now(), gateDoersOf(tx, project, template.guards))!;
        const stageIndex = template.stages.findIndex(stage => stage.some(one => one.id === stepId));
        const stepState = state.stages[stageIndex]?.find(one => one.id === stepId);
        if (step.separation && stepState && !stepState.eligible.includes(tx.by.person)) throw new Refusal("separation", sendBackStep.refuses!.separation!);
        if (state.stages.slice(0, stageIndex).some(stage => stage.some(one => !one.satisfied))) throw new Refusal("not-open", sendBackStep.refuses!["not-open"]!);
        const round = stepState?.round ?? 1;
        const key = actionKeyOf(project, stepId, "send-back", tx.by.person, round);
        if (!tx.get(flowActions, key)) tx.create(flowActions, { project, step: stepId, kind: "send-back", person: tx.by.person, round, at: new Date(context.now()).toISOString(), ...(note != null ? { note } : {}) }, { key });
        return { action: key };
      },
      grantException(tx, { project, kind, reason, expiresAt, step }) {
        const found = bound(tx, project);
        if (!found || !found.template.guards.includes(kind)) throw new Refusal("no-template", grantException.refuses!["no-template"]!);
        const { template } = found;
        if (!template.emergency || tx.by.person !== template.emergency) throw new Refusal("not-emergency", grantException.refuses!["not-emergency"]!);
        if (!reason.trim()) throw new Refusal("no-reason", grantException.refuses!["no-reason"]!);
        if (!(Date.parse(expiresAt) > context.now())) throw new Refusal("past", grantException.refuses!.past!);
        if (template.stages.flat().some(one => one.humanOnly === true || one.by !== "approval")) throw new Refusal("not-waivable", grantException.refuses!["not-waivable"]!);
        const state = gateStateOf(tx, project, kind, context.now())!;
        if (state.conflicts.length) throw new Refusal("conflict", grantException.refuses!.conflict!);
        const made = tx.do(createTask, { title: `Follow up: ${template.name} exception — ${reason.trim().slice(0, 80)}`, project });
        const followUp = made.tasks[0]!;
        const exceptionKey = `flow-exception:${digest(JSON.stringify([project, kind, expiresAt, tx.by.person, reason.trim()]))}` as Key<"flow-exception">;
        if (!tx.get(flowExceptions, exceptionKey)) tx.create(flowExceptions, {
          project, kind, reason: reason.trim(), expiresAt, grantedBy: tx.by.person, ...(step != null ? { step } : {}), followUp, at: new Date(context.now()).toISOString(),
        }, { key: exceptionKey });
        return { exception: exceptionKey, followUp };
      },
      setRule(tx, { project, when, action, title, words, deadline }) {
        if (!title.trim() || !words.trim()) throw new Refusal("invalid", setRule.refuses!.invalid!);
        if (deadline !== undefined && deadline !== null && !(Date.parse(deadline) > context.now())) throw new Refusal("invalid", setRule.refuses!.invalid!);
        if (project !== undefined && project !== null) {
          const row = tx.get(projects, project);
          if (!row) throw new Refusal("no-project", setRule.refuses!["no-project"]!);
          if (context.workspace.kind === "team" && !maintains(tx) && row.lead !== tx.by.person) throw new Refusal("not-lead", setRule.refuses!["not-lead"]!);
        } else if (context.workspace.kind === "team" && !maintains(tx)) throw new Refusal("not-lead", setRule.refuses!["not-lead"]!);
        const key = `flow-rule:${digest(JSON.stringify([project ?? null, when, action, title.trim(), words.trim(), deadline ?? null, tx.by.person]))}` as Key<"flow-rule">;
        if (!tx.get(flowRules, key)) tx.create(flowRules, {
          ...(project != null ? { project } : {}), when, action, title: title.trim(), words: words.trim(), setBy: tx.by.person, ...(deadline != null ? { deadline } : {}),
        }, { key });
        return { rule: key };
      },
      recordNotice(tx, { notice, rule, project, why, at, text }) {
        if (!allowedNotices.has(noticeToken(notice, rule, project, why, at, text))) throw new Refusal("not-trusted", recordNotice.refuses!["not-trusted"]!);
        if (!tx.get(flowNotices, notice)) tx.create(flowNotices, { ...(rule != null ? { rule } : {}), ...(project != null ? { project } : {}), why, at, text }, { key: notice });
        return { notice };
      },
      disableRule(tx, { rule, why, at }) {
        if (!allowedDisables.has(ruleToken(rule, why, at))) throw new Refusal("not-trusted", disableRule.refuses!["not-trusted"]!);
        const row = tx.get(flowRules, rule);
        if (row && !row.disabled) tx.change(flowRules, rule, { disabled: { why, at } });
        return { rule };
      },
    },
    gives: { "flow.agreed": agreedTo, "flow.automation-dialog": drawAutomation(context), "flow.template-dialog": drawTemplate(context), "flow.page": drawPage },
  };
});

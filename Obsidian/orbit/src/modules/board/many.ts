import { act, sift, type Act, type Left } from "../../contracts/detail.ts"
import type { ProjectKey } from "../../contracts/project.ts"
import {
  archiveTask, assignTask, cancelTask, deleteTask, finishTask, moveTask, reopenTask, restoreTask, submitTask, updateTask,
  type Assignee, type Priority, type Status, type TaskKey,
} from "../../contracts/task.ts"
import { Refusal, type ActId, type Day, type Gesture, type Name, type Revision, type Speaker } from "../../kernel/index.ts"

export interface ManyTarget {
  readonly key: TaskKey
  readonly title: string
  readonly revision: Revision
  readonly status?: Status | undefined
  readonly archived?: boolean | undefined
}

export type ManyChange =
  | { readonly kind: "status"; readonly status: Status }
  | { readonly kind: "reopen" }
  | { readonly kind: "due"; readonly due: Day | null }
  | { readonly kind: "assignees"; readonly add?: readonly Assignee[]; readonly remove?: readonly Assignee[] }
  | { readonly kind: "project"; readonly project: ProjectKey | null }
  | { readonly kind: "priority"; readonly priority: Priority }
  | { readonly kind: "tags"; readonly add?: readonly string[]; readonly remove?: readonly string[] }
  | { readonly kind: "parent"; readonly parent: TaskKey | null }
  | { readonly kind: "archive"; readonly archived: boolean }
  | { readonly kind: "delete" }

export interface ManyRefused {
  readonly key: TaskKey
  readonly title: string
  readonly why: Name
}

export interface ManyPlan {
  readonly startedAs: string
  readonly change: ManyChange
  readonly visible: readonly ManyTarget[]
  readonly goes: readonly ManyTarget[]
  readonly left: readonly ManyRefused[]
  readonly hiddenCount: number
  readonly summary: Name
}

export interface ManyResult {
  readonly done: readonly TaskKey[]
  readonly left: readonly ManyRefused[]
  readonly hiddenCount: number
  readonly act: ActId | undefined
  readonly summary: Name
}

export interface ManyOptions {
  readonly workspace: "solo" | "team"
  readonly currentPerson?: (() => string) | undefined
  readonly press?: Gesture | undefined
}

export const ACCOUNT_CHANGED: Name = {
  zh: "账号已切换，这项待保存的修改已取消，未写入任何人名下。",
  en: "The account changed; this pending edit was canceled and written for nobody.",
}

const NONE_VISIBLE: Name = {
  zh: "当前筛选下没有可修改的已选任务",
  en: "No chosen tasks are shown under the current filter",
}

const isClosedStatus = (status: Status | undefined): boolean => status === "done" || status === "canceled"

export function actFor(targets: readonly ManyTarget[], change: ManyChange): Act {
  const keys = targets.map(one => one.key)
  const expect = targets.map(one => one.revision)
  switch (change.kind) {
    case "reopen":
      return act(reopenTask, { tasks: keys }, expect)
    case "status":
      if (change.status === "done") return act(finishTask, { tasks: keys }, expect)
      if (change.status === "canceled") return act(cancelTask, { tasks: keys }, expect)
      if (change.status === "in-review") return act(submitTask, { tasks: keys }, expect)
      if (change.status === "todo" && targets.length > 0 && targets.every(one => isClosedStatus(one.status))) {
        return act(reopenTask, { tasks: keys }, expect)
      }
      return act(updateTask, { tasks: keys, status: change.status }, expect)
    case "due":
      return act(updateTask, { tasks: keys, set: { due: change.due } }, expect)
    case "assignees":
      return act(assignTask, {
        tasks: keys,
        ...(change.add?.length ? { add: [...change.add] } : {}),
        ...(change.remove?.length ? { remove: [...change.remove] } : {}),
      }, [])
    case "project":
      return act(moveTask, { tasks: keys, project: change.project }, expect)
    case "priority":
      return act(updateTask, { tasks: keys, set: { priority: change.priority } }, expect)
    case "tags":
      return act(updateTask, {
        tasks: keys,
        set: {
          tags: {
            ...(change.add?.length ? { add: [...change.add] } : {}),
            ...(change.remove?.length ? { remove: [...change.remove] } : {}),
          },
        },
      }, [])
    case "parent":
      return act(moveTask, { tasks: keys, parent: change.parent }, expect)
    case "archive":
      return change.archived
        ? act(archiveTask, { tasks: keys }, expect)
        : act(restoreTask, { tasks: keys }, expect)
    case "delete":
      return act(deleteTask, { tasks: keys }, expect)
  }
}

export function summarizeMany(doneCount: number, left: readonly Pick<ManyRefused, "title" | "why">[]): Name {
  if (!left.length) {
    return { zh: "已修改 " + doneCount + " 项", en: doneCount + " changed" }
  }
  const first = left[0]!
  const extra = left.length > 1
    ? { zh: "等 " + left.length + " 项", en: " and " + (left.length - 1) + " more" }
    : { zh: "", en: "" }
  if (!doneCount) {
    return {
      zh: left.length + " 项未能修改：“" + first.title + "”" + extra.zh + "（" + first.why.zh + "）",
      en: left.length + " not changed: “" + first.title + "”" + extra.en + " (" + first.why.en + ")",
    }
  }
  return {
    zh: doneCount + " 项已修改，" + left.length + " 项未修改：“" + first.title + "”" + extra.zh + "（" + first.why.zh + "）",
    en: doneCount + " changed, " + left.length + " not: “" + first.title + "”" + extra.en + " (" + first.why.en + ")",
  }
}

export function assertAuthorStays(startedAs: string, current: string, workspace: "solo" | "team"): void {
  if (workspace === "team" && current !== startedAs) {
    throw new Refusal("account-changed", ACCOUNT_CHANGED)
  }
}

export async function planMany(
  speaker: Pick<Speaker, "by" | "call">,
  visibleKeys: ReadonlySet<TaskKey>,
  selected: readonly ManyTarget[],
  change: ManyChange,
  options: Pick<ManyOptions, "workspace" | "currentPerson"> = { workspace: "team" },
): Promise<ManyPlan> {
  const startedAs = options.currentPerson?.() ?? speaker.by.person
  const visible = selected.filter(one => visibleKeys.has(one.key))
  const hiddenCount = selected.length - visible.length
  if (!visible.length) {
    return { startedAs, change, visible, goes: [], left: [], hiddenCount, summary: NONE_VISIBLE }
  }
  const { goes, left: siftedLeft } = await sift(speaker, visible, one => actFor([one], change))
  assertAuthorStays(startedAs, options.currentPerson?.() ?? speaker.by.person, options.workspace)
  const left: ManyRefused[] = siftedLeft.map((entry: Left<ManyTarget>) => ({
    key: entry.one.key,
    title: entry.one.title,
    why: entry.why,
  }))
  return { startedAs, change, visible, goes, left, hiddenCount, summary: summarizeMany(goes.length, left) }
}

export async function commitMany(
  speaker: Pick<Speaker, "by" | "call">,
  plan: ManyPlan,
  options: ManyOptions = { workspace: "team" },
): Promise<ManyResult> {
  assertAuthorStays(plan.startedAs, options.currentPerson?.() ?? speaker.by.person, options.workspace)
  if (!plan.visible.length) {
    return { done: [], left: [], hiddenCount: plan.hiddenCount, act: undefined, summary: NONE_VISIBLE }
  }
  if (!plan.goes.length) {
    return { done: [], left: plan.left, hiddenCount: plan.hiddenCount, act: undefined, summary: summarizeMany(0, plan.left) }
  }
  const combined = actFor(plan.goes, plan.change)
  const res = await speaker.call(combined.by, combined.input, {
    ...(combined.expect.length ? { expect: combined.expect } : {}),
    ...(options.press ? { press: options.press } : {}),
  })
  const done = plan.goes.map(one => one.key)
  return { done, left: plan.left, hiddenCount: plan.hiddenCount, act: res.act, summary: summarizeMany(done.length, plan.left) }
}

export async function runMany(
  speaker: Pick<Speaker, "by" | "call">,
  visibleKeys: ReadonlySet<TaskKey>,
  selected: readonly ManyTarget[],
  change: ManyChange,
  options: ManyOptions = { workspace: "team" },
): Promise<ManyResult> {
  const plan = await planMany(speaker, visibleKeys, selected, change, options)
  return commitMany(speaker, plan, options)
}

import {
  asksBecause, planStates, staysBecause, stepStates,
  type FromStep, type Plan, type Reason, type Step,
} from "../../../contracts/tool.ts";
import type { Key, Name } from "../../../kernel/index.ts";
import { fill, type Words } from "../../../ui/index.ts";

export const GUARD_MS = 500;

export const both = ({ zh, en }: Name): Words => [zh, en];

export const words = {
  region: ["Agent 的修改", "Changes by agent"],
  dialogTitle: ["Agent 想做的修改", "What an agent wants to change"],
  allow: ["允许", "Allow"],
  allowSome: ["允许 {n} 项", "Allow {n} changes"],
  allowOne: ["允许 1 项", "Allow 1 change"],
  dont: ["不允许", "Don’t allow"],
  showMore: ["再显示 {n} 项", "Show {n} more"],
  more: ["更多", "More"],
  actions: ["决定这些修改", "Decide about these changes"],
  stop: ["停止", "Stop"],
  workingFallback: ["正在准备修改…", "Preparing changes…"],
  progress: ["已完成 {done} / {total}", "{done} of {total} is done"],
  changesCount: ["{n} 项修改", "{n} changes"],
  oneChange: ["1 项修改", "1 change"],
  changesTakenBack: ["已撤销 {n} 项修改", "{n} changes taken back"],
  oneChangeTakenBack: ["已撤销 1 项修改", "1 change taken back"],
  changesPartial: ["已完成 {done} / {total} 项修改", "{done} of {total} changes made"],
  changesDeclined: ["未同意 {n} 项修改", "Declined {n} changes"],
  oneChangeDeclined: ["未同意 1 项修改", "Declined 1 change"],
  changesOver: ["请求已结束，未做修改", "Ended before you decided"],
  selectAtLeastOne: ["请先勾选至少一项修改", "Select at least one change first"],
  syncingQuestion: ["正在更新待确认内容…", "Updating what you are allowing…"],
  changedSinceLooked: ["你查看后内容已有修改，请重新确认。", "The content has changed since you checked it. Please decide again."],
  noPlan: ["这台设备上没有这组修改。", "These changes aren’t on this device."],
  priorDone: ["此前已直接完成 {n} 项可撤销修改。", "{n} reversible changes were already made."],
  priorDoneOne: ["此前已直接完成 1 项可撤销修改。", "1 reversible change was already made."],
  agentReason: ["Agent 说明：{why}", "Agent note: {why}"],
  declineWithNote: ["不允许，并说明应改做什么…", "Don’t allow, and say what to do instead…"],
  declineNoteLabel: ["告诉 Agent 应该怎样做", "What the agent should do instead"],
  declineNoteHint: ["写下希望改成的做法（可选）", "Say what should be done instead (optional)"],
  declineSend: ["不允许并发送", "Don’t allow, and send"],
  cancel: ["取消", "Cancel"],
  declinedWithNote: ["你说明：{said}", "You said: {said}"],
  withoutAsking: ["以后不再询问“{name}”", "Do “{name}” without asking from now on"],
  askFirstKind: ["以后“{name}”先问我", "Ask me first for “{name}”"],
  savedPreference: ["已保存你的设置。", "Setting saved."],
  takeBackAll: ["撤销全部 {n} 项", "Take back all {n}"],
  takeBackOne: ["撤销这项修改", "Take back this change"],
  bringBackAll: ["重新做回这 {n} 项", "Bring all {n} back"],
  bringBackOne: ["重新做回这项修改", "Bring it back"],
  takenBackSummary: ["已撤销 {back} 项，{stayed} 项保留原样。", "Took back {back}; {stayed} stayed as they are."],
  takenBackAll: ["已撤销全部 {back} 项修改。", "Took back all {back} changes."],
  takenBackOne: ["已撤销这项修改。", "Took back that change."],
  broughtBackAll: ["已重新做回 {back} 项修改。", "Brought back {back} changes."],
  broughtBackOne: ["已重新做回这项修改。", "Brought that change back."],
  allStayed: ["没有可撤销的修改，以下内容保持现在的样子。", "Nothing could be taken back; these stayed as they are."],
  seeNoteDiff: ["查看笔记修改", "See note changes"],
  seeRewriteDiff: ["查看删改内容", "See what changed"],
  stepFields: ["修改内容", "Details"],
  rewriteWithTitle: ["《{title}》大部分内容被改写（原内容减少 {lost}%）", "Most of “{title}” was rewritten ({lost}% of text removed)"],
  rewritePlain: ["大幅改写：原内容减少 {lost}%，保留 {kept}% 的行", "Substantial rewrite: {lost}% of text removed, {kept}% of lines kept"],
  failedGeneric: ["操作没有完成：{why}", "That did not work: {why}"],
  stayedNote: ["保留原样：{why}", "Stayed as it is: {why}"],
  waitingOpen: ["查看修改", "Check changes"],
} as const satisfies Record<string, Words>;

const KNOWN_AGENTS: Readonly<Record<string, Words>> = {
  alphaino: ["AlphainO", "AlphainO"],
  "claude-code": ["Claude Code", "Claude Code"],
  codex: ["Codex", "Codex"],
  pi: ["Pi", "Pi"],
};

/** What nobody can take back afterwards. */
const FOR_GOOD: ReadonlySet<Reason> = new Set<Reason>(["deletes", "leaves", "irreversible", "file", "here"]);

const REASON_ORDER: readonly Reason[] = [
  "deletes", "leaves", "irreversible", "file", "here", "private", "rights", "limits", "link", "kind",
];

export const agentLabel = (id: string): Words => KNOWN_AGENTS[id] ?? [id, id];

export const agentDisplayName = (id: string): string => KNOWN_AGENTS[id]?.[1] ?? id;

export const sameNumbers = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

export function collectReasons(steps: readonly Step[]): readonly Reason[] {
  const present = new Set<Reason>();
  for (const step of steps) for (const reason of step.because) present.add(reason);
  return REASON_ORDER.filter(reason => present.has(reason));
}

/** The reasons that stand once above all changes: those that every change has, or else only the usual one, because each change says its own. */
export function reasonsAbove(steps: readonly Step[]): readonly Reason[] {
  const all = collectReasons(steps);
  return steps.every(step => collectReasons([step]).length === all.length) ? all : all.filter(reason => reason === "kind");
}

const trimStop = (text: string): string => text.replace(/[。.!！]+$/u, "").trim();

export const isForGood = (reason: Reason): boolean => FOR_GOOD.has(reason);

export function reasonsLine(reasons: readonly Reason[]): Words | null {
  if (!reasons.length) return null;
  const zh = reasons.map(reason => trimStop(asksBecause[reason].zh)).join("；") + "。";
  const en = reasons.map(reason => trimStop(asksBecause[reason].en) + ".").join(" ");
  return [zh, en];
}

export const hasDestructiveReason = (steps: readonly Step[]): boolean =>
  steps.some(step => step.because.includes("deletes") || step.because.includes("leaves"));

export function rewriteMark(rewrites: NonNullable<Step["rewrites"]>, title?: string | null): Words {
  const lost = Math.round(rewrites.lost * 100);
  const kept = Math.round(rewrites.kept * 100);
  return title
    ? fill(words.rewriteWithTitle, { title: [title, title], lost })
    : fill(words.rewritePlain, { lost, kept });
}

export const planStateWords = (state: Plan["state"]): Words => both(planStates[state]);
export const stepStateWords = (state: Step["state"]): Words => both(stepStates[state]);
export const stayedReasonWords = (why: keyof typeof staysBecause): Words =>
  fill(words.stayedNote, { why: both(staysBecause[why]) });

const isRef = (value: unknown): value is FromStep =>
  typeof value === "object" && value !== null && Object.hasOwn(value, "$step") && Object.hasOwn(value, "get")
  && typeof (value as FromStep).$step === "number" && typeof (value as FromStep).get === "string";

function collectStepRefs(value: unknown, found: Set<number>): void {
  if (isRef(value)) { found.add(value.$step); return; }
  if (Array.isArray(value)) { for (const item of value) collectStepRefs(item, found); return; }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectStepRefs(item, found);
  }
}

export function directDependencies(steps: readonly Step[]): ReadonlyMap<number, readonly number[]> {
  const map = new Map<number, readonly number[]>();
  for (let index = 0; index < steps.length; index += 1) {
    const refs = new Set<number>();
    collectStepRefs(steps[index]!.input, refs);
    const valid = [...refs].filter(n => Number.isInteger(n) && n >= 1 && n <= index).sort((a, b) => a - b);
    if (valid.length) map.set(index + 1, valid);
  }
  return map;
}

export function toggleSelection(steps: readonly Step[], current: readonly number[], stepNumber: number, next: boolean): readonly number[] {
  const deps = directDependencies(steps);
  const selected = new Set(current.filter(n => steps[n - 1]?.state === "next"));
  if (next) {
    const add = (n: number) => {
      if (steps[n - 1]?.state !== "next" || selected.has(n)) return;
      selected.add(n);
      for (const req of deps.get(n) ?? []) add(req);
    };
    add(stepNumber);
  } else {
    const remove = (n: number) => {
      if (!selected.has(n)) return;
      selected.delete(n);
      for (const [dependent, reqs] of deps.entries()) {
        if (reqs.includes(n)) remove(dependent);
      }
    };
    remove(stepNumber);
  }
  return [...selected].sort((a, b) => a - b);
}

export function questionFingerprint(plan: Plan): string {
  const parts = plan.steps.map((step, index) => step.state === "next"
    ? [index + 1, step.shown, step.because.join(","), step.question, step.says.zh, step.says.en, step.texts?.before, step.texts?.after, step.rewrites?.lost, step.rewrites?.kept]
    : [index + 1, step.state]);
  return JSON.stringify([plan.plan, plan.state, plan.question, plan.chosen, plan.asked, parts]);
}

export function questionIdsFor(plan: Plan): readonly Key<"question">[] {
  const ids = new Set<Key<"question">>();
  if (plan.question) ids.add(plan.question);
  for (const step of plan.steps) if (step.question) ids.add(step.question);
  return [...ids];
}

export type AllowCheck =
  | { readonly ok: true; readonly questions: readonly Key<"question">[] }
  | { readonly ok: false; readonly reason: "over" | "empty" | "syncing" | "guard" };

export function canAllowNow(plan: Plan, now: number, readyAt: number): AllowCheck {
  if (plan.state !== "waits") return { ok: false, reason: "over" };
  if (plan.chosen.length === 0) return { ok: false, reason: "empty" };
  if (!plan.question || !sameNumbers(plan.asked, plan.chosen)) return { ok: false, reason: "syncing" };
  if (now < readyAt) return { ok: false, reason: "guard" };
  return { ok: true, questions: questionIdsFor(plan) };
}

export interface StepTarget {
  readonly key: Key;
  readonly to: "note" | "task" | "decision" | "message" | "canvas";
  readonly openKind: "note" | "thread" | "item";
  readonly title: string;
}

const KEY_KIND: Readonly<Record<string, Pick<StepTarget, "to" | "openKind">>> = {
  file: { to: "note", openKind: "note" },
  task: { to: "task", openKind: "item" },
  decision: { to: "decision", openKind: "item" },
  thread: { to: "message", openKind: "thread" },
  comment: { to: "message", openKind: "item" },
  project: { to: "note", openKind: "item" },
  review: { to: "note", openKind: "item" },
};

function findRecordKey(value: unknown): Key | null {
  if (typeof value === "string") {
    const colon = value.indexOf(":");
    if (colon > 0 && colon < value.length - 1 && Object.hasOwn(KEY_KIND, value.slice(0, colon))) {
      return value as Key;
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findRecordKey(item);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    for (const preferred of ["file", "task", "tasks", "decision", "thread", "project", "review", "item", "on", "id"]) {
      if (Object.hasOwn(obj, preferred)) {
        const found = findRecordKey(obj[preferred]);
        if (found) return found;
      }
    }
    for (const entry of Object.values(obj)) {
      const found = findRecordKey(entry);
      if (found) return found;
    }
  }
  return null;
}

export function targetOfStep(step: Step, nameOf: (key: Key) => string, language: "zh" | "en"): StepTarget | null {
  const key = findRecordKey(step.out) ?? findRecordKey(step.input);
  if (!key) return null;
  const prefix = key.slice(0, key.indexOf(":"));
  const kind = KEY_KIND[prefix];
  if (!kind) return null;
  const named = nameOf(key);
  const inputTitle = step.input && typeof step.input === "object" && !Array.isArray(step.input)
    && typeof (step.input as Record<string, unknown>)["title"] === "string"
    ? String((step.input as Record<string, unknown>)["title"])
    : "";
  const title = named && named !== key ? named : inputTitle || step.says[language];
  return { key, ...kind, title };
}

export const countChangesTitle = (count: number): Words =>
  count === 1 ? words.oneChange : fill(words.changesCount, { n: count });

export const clipText = (raw: string, most: number): string => {
  const clean = raw.replace(/\s+/g, " ").trim();
  const chars = Array.from(clean);
  return chars.length > most ? chars.slice(0, most - 1).join("") + "…" : clean;
};

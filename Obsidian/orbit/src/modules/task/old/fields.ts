import { priorities, statuses, type Priority, type Status } from "../../../contracts/task.ts";
import { canonical, oneLine, plain, shorten, timeOf, UUID, type Remark } from "../../../shared/old.ts";
import { isDay } from "../../../shared/day.ts";

export type Edition = "team" | "personal";
export interface OldPlace { readonly path: string; readonly line: number; readonly endLine: number }
export interface OldTask {
  readonly id: string;
  readonly edition: Edition;
  readonly kind: "page" | "events" | "journal" | "note" | "document" | "line";
  readonly place: OldPlace;
  readonly home?: { readonly as: "line" | "note"; readonly path: string; readonly at: string; readonly words: string };
  readonly title: string;
  readonly description: string;
  readonly status: Status;
  readonly priority: Priority;
  readonly due: string;
  readonly labels: readonly string[];
  readonly project: string;
  readonly cycle: string;
  readonly parentId: string;
  readonly blockedBy: readonly string[];
  readonly related: readonly string[];
  readonly links: readonly string[];
  readonly note: string;
  readonly rank: number;
  readonly lineOrder?: true;
  readonly archived: boolean;
  readonly owner: string;
  readonly assignees: readonly string[];
  readonly editors: readonly string[];
  readonly permission: "team" | "participants" | "owner";
  readonly decisionId: string;
  readonly sourceId: string;
  readonly sourceHeading: string;
  readonly sourceBlock: string;
  readonly mentions: readonly string[];
  readonly createdAt: string;
  readonly createdBy: string;
  readonly updatedAt: string;
  readonly updatedBy: string;
  readonly deletedAt?: string;
}
export type OldField = Exclude<keyof OldTask, "id" | "edition" | "kind" | "place" | "home" | "deletedAt" | "lineOrder">;
type Rule<T> = readonly [none: T, read: (value: unknown) => T | undefined];
type Rules = { readonly [F in OldField]: Rule<OldTask[F]> };

const FIRST = Date.parse("0001-01-01"), END = Date.parse("+010000-01-01");
const words = (most = 1_024): Rule<string> => ["", value => typeof value === "string" && value.length <= most ? value : undefined];
const id: Rule<string> = ["", value => value === "" || typeof value === "string" && UUID.test(value) ? value : undefined];
const person: Rule<string> = ["", value => typeof value === "string" && value.length <= 80 && !/[\r\n\0]/.test(value) ? value.trim() : undefined];
const moment: Rule<string> = ["", value => value === "" || typeof value === "string" && value.length <= 40 && timeOf(value) >= FIRST && timeOf(value) < END ? value : undefined];
const list = ([, read]: Rule<string>): Rule<readonly string[]> => [[], value => {
  if (!Array.isArray(value)) return;
  const found = value.map(read);
  return found.some(one => !one) ? undefined : [...new Set(found as string[])];
}];
const oneOf = <T extends string>(options: Readonly<Record<T, unknown>>, none: NoInfer<T>): Rule<T> =>
  [none, value => typeof value === "string" && Object.hasOwn(options, value) ? value as T : undefined];

const rules: Rules = {
  title: ["", value => typeof value === "string" ? value.trim() : undefined],
  description: ["", value => typeof value === "string" ? value : undefined],
  status: oneOf(statuses, "todo"), priority: oneOf(priorities, "none"),
  due: ["", value => value === "" || isDay(value) ? value as string : undefined],
  labels: list(words(Infinity)), project: words(Infinity), cycle: words(Infinity), parentId: id, blockedBy: list(id), related: list(id),
  links: list(words()), note: words(),
  rank: [0, value => typeof value === "number" && Number.isFinite(value) ? value : undefined],
  archived: [false, value => typeof value === "boolean" ? value : undefined],
  owner: person, assignees: list(person), editors: list(person),
  permission: oneOf({ team: 0, participants: 0, owner: 0 }, "team"),
  decisionId: id, sourceId: id, sourceHeading: words(), sourceBlock: words(), mentions: list(id),
  createdAt: moment, createdBy: person, updatedAt: moment, updatedBy: person,
};
export const oldFields = Object.keys(rules) as readonly OldField[];
const known = new Set<string>([...oldFields, "version", "id"]);

export const says = {
  value: { zh: "这个字段的值无法识别，任务已保留，原值附在这里。", en: "This field value could not be recognized. The task is kept with its original value preserved here." },
  status: { zh: "旧状态无法识别，任务先放在“待规划”，请重新选择。", en: "The old status could not be recognized. The task is placed in Backlog for now; choose its status again." },
  permission: { zh: "旧权限无法识别，任务先只允许提出人修改，请重新选择。", en: "The old permission could not be recognized. For now only the person who asked may edit the task; choose it again." },
  unknown: { zh: "Orbit 无法识别这个字段，原值附在这里。", en: "Orbit does not recognize this field. The original value is preserved here." },
  title: { zh: "标题超过 300 字，已截短，完整标题附在这里。", en: "The title exceeded 300 characters and was shortened. The full title is preserved here." },
  untitled: { zh: "任务没有可读的标题，暂时显示为“?”。", en: "This task has no readable title and is shown as “?” for now." },
} as const;

type About = Pick<Remark, "path" | "line" | "endLine" | "id">;
export type Given = Readonly<Record<string, unknown>>;
export type Fields = Pick<OldTask, OldField>;

export function readField<F extends OldField>(field: F, value: unknown): Fields[F] | undefined { return (rules[field] as Rule<Fields[F]>)[1](value); }
export const missing = <F extends OldField>(field: F): Fields[F] => (rules[field] as Rule<Fields[F]>)[0];

export function readFields(given: Given, about: About, remarks: Remark[], base: Partial<Fields> = {}): Fields {
  const found: Record<string, unknown> = {};
  for (const field of oldFields) {
    const value = Object.hasOwn(given, field) ? given[field] : undefined;
    const read = value === undefined ? undefined : readField(field, value);
    found[field] = read ?? base[field] ?? missing(field);
    if (field === "rank" && read === undefined && base.rank !== undefined) found.lineOrder = true;
    if (value === undefined || value === null || read !== undefined) continue;
    if (Array.isArray(value) && Array.isArray(missing(field))) {
      const sound = value.filter(one => readField(field, [one]) !== undefined), rest = value.filter(one => readField(field, [one]) === undefined && one !== "");
      found[field] = [...new Set(sound)];
      if (rest.length) remarks.push({ is: "value", says: says.value, words: canonical(rest), field, ...about });
      continue;
    }
    if (field === "status") found[field] = "backlog";
    if (field === "permission") found[field] = "owner";
    remarks.push({ is: "value", says: field === "status" || field === "permission" ? says[field] : says.value, words: typeof value === "string" ? value : canonical(value), field, ...about });
  }
  for (const field of Object.keys(given)) if (!known.has(field)) remarks.push({ is: "value", says: says.unknown, words: canonical(given[field]), field, ...about });
  return titled(found as unknown as Fields, about, remarks);
}

export function titled<T extends Pick<OldTask, "title">>(fields: T, about: About, remarks: Remark[]): T {
  const title = shorten(oneLine(fields.title), 300);
  if (!title) {
    remarks.push({ is: "value", says: says.untitled, field: "title", ...about });
    return { ...fields, title: "?" };
  }
  if (oneLine(fields.title).length > 300) remarks.push({ is: "value", says: says.title, words: fields.title, field: "title", ...about });
  return title === fields.title ? fields : { ...fields, title };
}
export interface JournalTask extends Partial<Pick<OldTask, "createdAt" | "createdBy" | "updatedAt" | "updatedBy">> { readonly id: string; readonly path: string; readonly values: Given }
export function readJournalTask({ id, path, values: { assignee, ...values }, ...signed }: JournalTask, remarks: Remark[]): OldTask {
  const place = { path, line: 0, endLine: 0 };
  return { ...readFields({ ...values, ...signed, ...(typeof assignee === "string" && { assignees: assignee ? [assignee] : [] }) }, { ...place, id }, remarks), id, edition: "team", kind: "journal", place };
}
export const isGiven = (value: unknown): value is Given => plain(value);

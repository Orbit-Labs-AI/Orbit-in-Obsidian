import { agentAuthor, pageTypes, type PageType } from "../../contracts/property.ts";
import type { Day } from "../../kernel/index.ts";
import { isDay } from "../../shared/day.ts";
import type { Scheme } from "./parts.ts";

export const PAGE_TYPES = Object.keys(pageTypes) as readonly PageType[];

export const ORDER: readonly string[] = [
  "added", "updated", "created",
  "Author", "Owner", "Agent", "Reviewer", "Types",
  "origin", "status",
  "orbit_reviewers", "orbit_review", "orbit_reviewed", "orbit_review_round", "orbit_review_decision",
  "orbit_kind", "orbit_period", "orbit_owner", "orbit_member", "orbit_folder_token",
  "orbit_permission", "orbit_editors", "orbit_assignees", "orbit_status", "orbit_priority", "orbit_due", "orbit_decision",
  "orbit_document_id",
  "orbit_notify_round", "orbit_notify_senders", "orbit_notify_rewrites",
  "workspace",
  "aliases", "tags", "cssclasses",
  "sources",
  "editor-width",
  "orbit_related", "orbit_published",
];

export const SCHEME_FIELDS: Readonly<Record<Scheme, readonly string[]>> = {
  none: [],
  dates: ["added", "updated"],
  four: ["added", "updated", "Agent", "Types"],
  seven: ["added", "updated", "Author", "Owner", "Agent", "Reviewer", "Types"],
};

export const OTHER_NAMES: Readonly<Record<string, readonly string[]>> = {
  added: ["created", "captured", "created_at", "created at", "date created", "date_created", "creation date", "creation_date", "date added", "date_added", "创建", "创建日期", "创建时间", "添加日期", "添加时间"],
  updated: ["modified", "updated_at", "updated at", "modified_at", "date modified", "date_modified", "last modified", "last_modified", "lastmod", "last updated", "last_updated", "更新", "更新日期", "更新时间", "修改日期", "修改时间"],
  Author: ["orbit_author", "author", "authors"],
  Owner: ["orbit_owner"],
  Reviewer: ["orbit_reviewers"],
  Agent: ["agents"],
  Types: ["type"],
  aliases: ["alias"],
  tags: ["tag", "标签"],
  cssclasses: ["cssclass"],
};

export const KIND_TAGS: readonly { readonly tag: string; readonly type: PageType; readonly same: readonly PageType[] }[] = [
  { tag: "orbit/log", type: "Log", same: ["Log", "Changelog"] },
  { tag: "orbit/agent", type: "Research", same: ["Research", "Summary"] },
];

export const DATE_KEYS = new Set(["added", "updated", "created", "orbit_due"]);
export const LIST_KEYS = new Set([
  "Author", "Agent", "Reviewer", "Types",
  "orbit_reviewers", "orbit_assignees", "orbit_editors", "orbit_notify_senders",
  "aliases", "tags", "cssclasses", "sources", "orbit_related",
]);
export const LOGIN_LIST_KEYS = new Set(["Author", "Reviewer", "orbit_reviewers", "orbit_editors", "orbit_assignees", "orbit_notify_senders"]);
export const LOGIN_VALUE_KEYS = new Set(["Owner", "orbit_owner", "orbit_member"]);
export const NUMBER_KEYS = new Set(["orbit_review_round", "orbit_notify_round", "editor-width"]);
export const BOOLEAN_KEYS = new Set(["orbit_notify_rewrites"]);
export const LEGACY_REVIEW_DROPS = new Set(["reviewed_by", "reviewed_at", "review_basis"]);
export const AGENT_FILE_DROPS = new Set(["orbit_author", "author", "authors", "orbit_owner", "orbit_member", "orbit_folder_token"]);

const ORDER_RANK = new Map(ORDER.map((key, index) => [key, index]));
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const BOARD_FILE = /^(?:[^/]+\/)*[^/]+ \(@[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\)\/(?:(任务与待办|已完成任务 \d{4} Q[1-4])|(个人看板))\.md$/i;
const BOARD_KINDS = new Set(["personal-tasks", "personal-board"]);
const DATE_TEXT = /^(\d{4})([-/.])(\d{2})\2(\d{2})(?:(?:T|[ \t]+)\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:[ \t]*(?:Z|[AP]M|[-+]\d{2}(?::?\d{2})?))?)?$/i;
const TEMPLATE = /<%|\{\{/;
const CONTROL = /[\x00-\x1f]/;

const HARNESSES: Readonly<Record<string, string>> = {
  "claude-code": "Claude Code",
  "claude code": "Claude Code",
  claudecode: "Claude Code",
  pi: "Pi",
  codex: "Codex",
  dsh: "DSH",
  antigravity: "Antigravity",
  agy: "Antigravity",
  gemini: "Gemini CLI",
  cursor: "Cursor",
  opencode: "OpenCode",
};

const MODEL_NAMES: readonly (readonly [RegExp, (match: RegExpExecArray) => string])[] = [
  [/^claude-(opus|sonnet|haiku|fable)-(\d+)[-.](\d+)$/i, m => `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1).toLowerCase()} ${m[2]}.${m[3]}`],
  [/^gemini-\d+(?:\.\d+)?-([a-z]+)$/i, m => `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1).toLowerCase()}`],
  [/^deepseek-v?(\d+(?:\.\d+)?)-flash$/i, m => `DeepSeek V${m[1]} Flash`],
  [/^deepseek-flash$/i, () => "DeepSeek Flash"],
  [/^gpt-(\d+(?:\.\d+)?)$/i, m => `GPT-${m[1]}`],
  [/^orchestrator$/i, () => ""],
];

export const rankOf = (key: string): number => ORDER_RANK.get(key) ?? ORDER.length;
export const isKnown = (key: string): boolean => ORDER_RANK.has(key);
export const isInUse = (key: string): boolean => ORDER_RANK.has(key) || /^orbit_/i.test(key);
export const isDrawing = (path: string, keys: readonly string[] = []): boolean =>
  /\.excalidraw\.md$/i.test(path) || keys.includes("excalidraw-plugin");

export function boardKindOf(path: string, values?: Readonly<Record<string, unknown>> | null): "personal-tasks" | "personal-board" | null {
  const kind = values && Object.hasOwn(values, "orbit_kind") ? values["orbit_kind"] : undefined;
  if (typeof kind === "string" && BOARD_KINDS.has(kind)) return kind as "personal-tasks" | "personal-board";
  const match = BOARD_FILE.exec(path.replaceAll("\\", "/"));
  return match ? (match[2] ? "personal-board" : "personal-tasks") : null;
}

export const tagText = (value: string): string => value.trim().replace(/^#+/, "");
export const tagKey = (value: string): string => tagText(value).normalize("NFC").toLowerCase();

export function hasTemplate(value: unknown): boolean {
  if (typeof value === "string") return TEMPLATE.test(value);
  if (Array.isArray(value)) return value.some(hasTemplate);
  return false;
}

export function login(value: unknown): string | null {
  if (typeof value !== "string" || TEMPLATE.test(value)) return null;
  const id = value.trim().replace(/^@/, "").toLowerCase();
  return LOGIN.test(id) ? id : null;
}

export function person(value: unknown): string | null {
  const id = login(value);
  return id && id !== agentAuthor ? id : null;
}

export function dateOf(value: unknown): Day | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const utc = value.getUTCHours() === 0 && value.getUTCMinutes() === 0 && value.getUTCSeconds() === 0 && value.getUTCMilliseconds() === 0;
    const year = utc ? value.getUTCFullYear() : value.getFullYear();
    const month = (utc ? value.getUTCMonth() : value.getMonth()) + 1;
    const day = utc ? value.getUTCDate() : value.getDate();
    const text = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return isDay(text) ? text as Day : null;
  }
  if (typeof value !== "string" || TEMPLATE.test(value)) return null;
  const match = DATE_TEXT.exec(value.trim());
  if (!match) return null;
  const text = `${match[1]}-${match[3]}-${match[4]}`;
  return isDay(text) ? text as Day : null;
}

export function pageType(value: unknown): PageType | null {
  if (typeof value !== "string" || TEMPLATE.test(value)) return null;
  const wanted = tagKey(value);
  return PAGE_TYPES.find(item => item.toLowerCase() === wanted) ?? null;
}

export function agentLabel(value: unknown): string | null {
  if (typeof value !== "string" || TEMPLATE.test(value) || CONTROL.test(value)) return null;
  const text = value.trim().replace(/\s+/g, " ");
  if (!text || text.length > 200) return null;
  if (text.includes(" · ")) {
    const joined = text.split(" · ").map(part => part.trim()).filter(Boolean).join(" · ");
    return joined && joined.length <= 200 ? joined : null;
  }
  const colon = text.indexOf(":");
  const harnessText = colon < 0 ? text : text.slice(0, colon).trim();
  const modelText = colon < 0 ? "" : text.slice(colon + 1).trim();
  const harness = HARNESSES[harnessText.toLowerCase()] ?? harnessText;
  if (!harness) return null;
  if (!modelText) return harness.length <= 200 ? harness : null;
  const named = MODEL_NAMES.find(([pattern]) => pattern.test(modelText));
  const model = named ? named[1](named[0].exec(modelText)!) : modelText;
  const label = model ? `${harness} · ${model}` : harness;
  return label.length <= 200 ? label : null;
}

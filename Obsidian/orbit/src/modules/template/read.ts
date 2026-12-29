import { templateLimits, templateProperties, type Blank, type LeftAlone, type PlannedTask } from "../../contracts/template.ts";
import type { Day } from "../../kernel/index.ts";
import { isDay } from "../../shared/day.ts";
import { readYaml, type YamlValue } from "../../shared/markdown/yaml.ts";
import { translateTemplater, type IncludeLoader } from "./templater.ts";

export interface ParsedTemplate {
  readonly translated: string;
  readonly about: string | undefined;
  readonly folder: string | undefined;
  readonly title: string | undefined;
  readonly blanks: readonly Blank[];
  readonly tasks: readonly PlannedTask[];
  readonly left: readonly LeftAlone[];
}

export interface BlankToken {
  readonly raw: string;
  readonly kind: "title" | "date" | "time" | "cursor" | "task" | "blank";
  readonly format?: string;
  readonly offset?: { readonly count: number; readonly unit: "d" | "w" | "m" | "y" };
  readonly blank?: Blank;
}

const TOKEN_RE = /\{\{([^{}]+)\}\}/g;
const DATE_RE = /^date(?:([+-]\d+)([dwmy]))?(?::(.+))?$/i;
const TIME_RE = /^time(?::(.+))?$/i;
const RESERVED_WIN = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;

export function sanitizeFileName(raw: string): string {
  const cleaned = raw
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");
  if (!cleaned) return "";
  return RESERVED_WIN.test(cleaned) ? `${cleaned}_` : cleaned;
}

export function splitFrontmatter(text: string): { readonly front: string; readonly inner: string; readonly body: string; readonly hasFront: boolean; readonly bodyStart: number } {
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---(?:[ \t]*(?:\r?\n|$))/.exec(text);
  if (!match) {
    const empty = /^---[ \t]*\r?\n---(?:[ \t]*(?:\r?\n|$))/.exec(text);
    if (!empty) return { front: "", inner: "", body: text, hasFront: false, bodyStart: 0 };
    return { front: empty[0], inner: "", body: text.slice(empty[0].length), hasFront: true, bodyStart: empty[0].length };
  }
  return { front: match[0], inner: match[1]!, body: text.slice(match[0].length), hasFront: true, bodyStart: match[0].length };
}

export function parseToken(inner: string): BlankToken {
  const trimmed = inner.trim();
  if (trimmed === "title") return { raw: inner, kind: "title" };
  if (trimmed === "cursor") return { raw: inner, kind: "cursor" };
  if (trimmed === "task") return { raw: inner, kind: "task" };

  const dateMatch = DATE_RE.exec(trimmed);
  if (dateMatch) {
    const count = dateMatch[1] ? Number(dateMatch[1]) : 0;
    const unit = (dateMatch[2]?.toLowerCase() ?? "d") as "d" | "w" | "m" | "y";
    return {
      raw: inner,
      kind: "date",
      ...(dateMatch[1] ? { offset: { count, unit } } : {}),
      ...(dateMatch[3] ? { format: dateMatch[3] } : {}),
    };
  }

  const timeMatch = TIME_RE.exec(trimmed);
  if (timeMatch) {
    return { raw: inner, kind: "time", ...(timeMatch[1] ? { format: timeMatch[1] } : {}) };
  }

  let head = trimmed;
  let start: string | undefined;
  const eqIndex = trimmed.indexOf("=");
  if (eqIndex > 0) {
    head = trimmed.slice(0, eqIndex).trim();
    start = trimmed.slice(eqIndex + 1).trim();
  }

  let name = head;
  let as: Blank["as"] = "text";
  let choices: string[] | undefined;

  const colonIndex = head.indexOf(":");
  if (colonIndex > 0) {
    name = head.slice(0, colonIndex).trim();
    const spec = head.slice(colonIndex + 1).trim();
    if (spec === "day" || spec === "long" || spec === "person" || spec === "yes" || spec === "text") {
      as = spec;
    } else if (spec.includes("|")) {
      const opts = spec.split("|").map(part => part.trim()).filter(Boolean);
      if (opts.length) {
        as = "choice";
        choices = opts.slice(0, 100);
      }
    }
  }

  name = name.slice(0, 200) || trimmed.slice(0, 200);
  const blank: Blank = {
    name,
    as,
    ...(choices ? { choices } : {}),
    ...(start !== undefined ? { start: start.slice(0, templateLimits.answer) } : {}),
    needed: start === undefined && as !== "yes",
  };
  return { raw: inner, kind: "blank", blank };
}

function transformInlineOutsideCode(line: string, onToken: (full: string, inner: string) => string): string {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] === "`") {
      let ticks = 0;
      while (i + ticks < line.length && line[i + ticks] === "`") ticks++;
      const fence = "`".repeat(ticks);
      const close = line.indexOf(fence, i + ticks);
      if (close >= 0) {
        out += line.slice(i, close + ticks);
        i = close + ticks;
        continue;
      }
      out += fence;
      i += ticks;
      continue;
    }
    const nextTick = line.indexOf("`", i);
    const segment = nextTick < 0 ? line.slice(i) : line.slice(i, nextTick);
    out += segment.replace(TOKEN_RE, onToken);
    if (nextTick < 0) break;
    i = nextTick;
  }
  return out;
}

export function replaceOutsideCode(body: string, onToken: (full: string, inner: string) => string): string {
  const lines = body.split("\n");
  const out: string[] = [];
  let fenceChar = "";
  let fenceLen = 0;
  let fenceIsOrbit = false;

  for (const line of lines) {
    if (!fenceChar) {
      const open = /^[ ]{0,3}(`{3,}|~{3,})([^\n]*)$/.exec(line);
      if (open) {
        fenceChar = open[1]![0]!;
        fenceLen = open[1]!.length;
        const info = open[2]!.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
        fenceIsOrbit = info === "orbit";
        out.push(line);
        continue;
      }
      out.push(transformInlineOutsideCode(line, onToken));
    } else {
      const close = new RegExp(`^[ ]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (close.test(line)) {
        fenceChar = "";
        fenceLen = 0;
        fenceIsOrbit = false;
        out.push(line);
        continue;
      }
      out.push(fenceIsOrbit ? line.replace(TOKEN_RE, onToken) : line);
    }
  }
  return out.join("\n");
}

function collectBlanksFromYaml(value: YamlValue, add: (blank: Blank) => void): void {
  if (typeof value === "string") {
    for (const match of value.matchAll(TOKEN_RE)) {
      const parsed = parseToken(match[1]!);
      if (parsed.kind === "blank" && parsed.blank) add(parsed.blank);
    }
  } else if (Array.isArray(value)) {
    for (const item of value) collectBlanksFromYaml(item, add);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectBlanksFromYaml(item, add);
  }
}

const CHECKBOX_TASK_RE = /^([ \t]*[-*+]\s+\[[ xX]\]\s+)\{\{\s*task\s*\}\}\s*(.*)$/;
const DUE_RE = /📅\s*(\d{4}-\d{2}-\d{2})/u;
const ASSIGNEE_RE = /(?:^|\s)@([^\s@📅⏫🔺🔼🔽⏬]+(?:\s*\{\{[^}]+\}\})?)/gu;
const PRIORITY_RE = /[⏫🔺🔼🔽⏬]/gu;

export interface ParsedCheckboxLine {
  readonly prefix: string;
  readonly rest: string;
  readonly task: Omit<PlannedTask, "line">;
}

export function parseCheckboxTask(line: string): ParsedCheckboxLine | null {
  const match = CHECKBOX_TASK_RE.exec(line);
  if (!match) return null;
  const prefix = match[1]!;
  const rest = match[2]!.trim();
  const dueMatch = DUE_RE.exec(rest);
  const due = dueMatch && isDay(dueMatch[1]) ? (dueMatch[1] as Day) : undefined;
  const assignees: string[] = [];
  for (const who of rest.matchAll(ASSIGNEE_RE)) {
    const cleaned = who[1]!.trim();
    if (cleaned && !cleaned.includes("{{") && !assignees.includes(cleaned)) assignees.push(cleaned);
  }
  const title = rest
    .replace(DUE_RE, "")
    .replace(ASSIGNEE_RE, " ")
    .replace(PRIORITY_RE, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1_000) || rest.slice(0, 1_000) || "Task";
  return {
    prefix,
    rest,
    task: {
      title,
      ...(due ? { due } : {}),
      ...(assignees.length ? { assignees: assignees.slice(0, 20) } : {}),
    },
  };
}

export function extractTasksFromLines(text: string): PlannedTask[] {
  const lines = text.split("\n");
  const tasks: PlannedTask[] = [];
  let fenceChar = "";
  let fenceLen = 0;

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]!;
    if (!fenceChar) {
      const open = /^[ ]{0,3}(`{3,}|~{3,})/.exec(line);
      if (open) { fenceChar = open[1]![0]!; fenceLen = open[1]!.length; continue; }
    } else {
      if (new RegExp(`^[ ]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`).test(line)) { fenceChar = ""; fenceLen = 0; }
      continue;
    }
    const parsed = parseCheckboxTask(line);
    if (parsed && tasks.length < templateLimits.tasks) {
      tasks.push({ line: idx + 1, ...parsed.task });
    }
  }
  return tasks;
}

export function parseTemplate(raw: string, loadInclude?: IncludeLoader): ParsedTemplate {
  const { text: translated, left } = translateTemplater(raw.replace(/\r\n?/g, "\n"), loadInclude);
  const { inner, body, hasFront } = splitFrontmatter(translated);

  let about: string | undefined;
  let folder: string | undefined;
  let title: string | undefined;

  const blanks: Blank[] = [];
  const seen = new Map<string, number>();
  const addBlank = (candidate: Blank) => {
    const existingIdx = seen.get(candidate.name);
    if (existingIdx !== undefined) {
      const existing = blanks[existingIdx]!;
      if (existing.as === "text" && candidate.as !== "text") {
        blanks[existingIdx] = {
          ...existing,
          as: candidate.as,
          ...(candidate.choices ? { choices: candidate.choices } : {}),
          ...(existing.start === undefined && candidate.start !== undefined ? { start: candidate.start, needed: false } : {}),
        };
      } else if (existing.start === undefined && candidate.start !== undefined) {
        blanks[existingIdx] = { ...existing, start: candidate.start, needed: false };
      }
      return;
    }
    if (blanks.length >= templateLimits.blanks) return;
    seen.set(candidate.name, blanks.length);
    blanks.push(candidate);
  };

  if (hasFront) {
    const yaml = readYaml(inner);
    if (yaml.ok) {
      const rawAbout = yaml.values[templateProperties.about];
      const rawFolder = yaml.values[templateProperties.folder];
      const rawTitle = yaml.values[templateProperties.title];
      if (typeof rawAbout === "string" && rawAbout.trim()) about = rawAbout.trim().slice(0, 1_000);
      if (typeof rawFolder === "string" && rawFolder.trim()) folder = rawFolder.trim().slice(0, templateLimits.path);
      if (typeof rawTitle === "string" && rawTitle.trim()) title = rawTitle.trim().slice(0, templateLimits.title);
      for (const [k, v] of Object.entries(yaml.values)) {
        if (k === templateProperties.about) continue;
        collectBlanksFromYaml(v, addBlank);
      }
    }
  }

  replaceOutsideCode(body, (full, inner) => {
    const parsed = parseToken(inner);
    if (parsed.kind === "blank" && parsed.blank) addBlank(parsed.blank);
    return full;
  });

  const tasks = extractTasksFromLines(translated);
  return { translated, about, folder, title, blanks, tasks, left };
}

import { templateLimits, templateProperties, type Blank, type LeftAlone, type PlannedTask, type TemplateHost } from "../../contracts/template.ts";
import { addDays, addMonths, localDay } from "../../shared/day.ts";
import { editYaml, readYaml, type YamlMap, type YamlOperation, type YamlValue } from "../../shared/markdown/yaml.ts";
import { parseCheckboxTask, parseTemplate, parseToken, replaceOutsideCode, splitFrontmatter, type BlankToken } from "./read.ts";
import type { IncludeLoader } from "./templater.ts";

export interface FillOptions {
  readonly host: TemplateHost;
  readonly now: number;
  readonly title?: string;
  readonly answers?: Readonly<Record<string, string>>;
  readonly loadInclude?: IncludeLoader;
}

export const TOO_LARGE = {
  zh: "填写后的内容超过 500,000 个字符。请缩短答案或模板后再试。",
  en: "The filled template exceeds 500,000 characters. Shorten the answers or the template and try again.",
};

export interface FilledTemplate {
  readonly text: string;
  readonly tooLarge: boolean;
  readonly about: string | undefined;
  readonly folder: string | undefined;
  readonly title: string | undefined;
  readonly blanks: readonly Blank[];
  readonly tasks: readonly PlannedTask[];
  readonly left: readonly LeftAlone[];
  readonly cursor: number | undefined;
  readonly missingRequired: readonly string[];
}

const TEMPLATE_META_KEYS = new Set<string>([
  templateProperties.about,
  templateProperties.folder,
  templateProperties.title,
]);

export function shiftedMoment(now: number, offset: { readonly count: number; readonly unit: "d" | "w" | "m" | "y" } | undefined): number {
  if (!offset || offset.count === 0) return now;
  const current = new Date(now);
  const baseDay = localDay(now);
  let targetDay = baseDay;
  if (offset.unit === "d") targetDay = addDays(baseDay, offset.count);
  else if (offset.unit === "w") targetDay = addDays(baseDay, offset.count * 7);
  else if (offset.unit === "m") targetDay = addMonths(baseDay, offset.count);
  else if (offset.unit === "y") targetDay = addMonths(baseDay, offset.count * 12);
  const [y, m, d] = targetDay.split("-").map(Number);
  return new Date(y!, m! - 1, d!, current.getHours(), current.getMinutes(), current.getSeconds(), current.getMilliseconds()).getTime();
}

function resolveScalarToken(
  token: BlankToken,
  answers: Readonly<Record<string, string>>,
  blankMap: ReadonlyMap<string, Blank>,
  host: TemplateHost,
  now: number,
  noteTitle: string,
): string {
  if (token.kind === "title") return noteTitle;
  if (token.kind === "date") {
    const at = shiftedMoment(now, token.offset);
    return host.write(at, token.format ?? host.dayFormat);
  }
  if (token.kind === "time") {
    return host.write(now, token.format ?? host.timeFormat);
  }
  if (token.kind === "cursor") return "";
  if (token.kind === "task") return "{{task}}";
  if (token.kind === "blank" && token.blank) {
    const key = token.blank.name;
    const given = answers[key];
    if (given !== undefined) return given;
    const merged = blankMap.get(key);
    return merged?.start ?? "";
  }
  return `{{${token.raw}}}`;
}

function fillPlainString(
  raw: string,
  answers: Readonly<Record<string, string>>,
  blankMap: ReadonlyMap<string, Blank>,
  host: TemplateHost,
  now: number,
  noteTitle: string,
): string {
  return raw.replace(/\{\{([^{}]+)\}\}/g, (_, inner: string) =>
    resolveScalarToken(parseToken(inner), answers, blankMap, host, now, noteTitle),
  );
}

function fillYamlValue(
  value: YamlValue,
  answers: Readonly<Record<string, string>>,
  blankMap: ReadonlyMap<string, Blank>,
  host: TemplateHost,
  now: number,
  noteTitle: string,
): YamlValue {
  if (typeof value === "string") {
    return fillPlainString(value, answers, blankMap, host, now, noteTitle);
  }
  if (Array.isArray(value)) {
    return value.map(item => fillYamlValue(item, answers, blankMap, host, now, noteTitle));
  }
  if (value && typeof value === "object") {
    const next: YamlMap = {};
    for (const [k, v] of Object.entries(value)) {
      next[k] = fillYamlValue(v, answers, blankMap, host, now, noteTitle);
    }
    return next;
  }
  return value;
}

export function fillTemplate(raw: string, options: FillOptions): FilledTemplate {
  const parsed = parseTemplate(raw, options.loadInclude);
  const answers = options.answers ?? {};
  const blankMap = new Map(parsed.blanks.map(item => [item.name, item]));
  const missingRequired: string[] = [];
  for (const blank of parsed.blanks) {
    if (!blank.needed) continue;
    const val = answers[blank.name];
    if (val === undefined || !val.trim()) missingRequired.push(blank.name);
  }

  const resolvedTitle = options.title?.trim()
    || (parsed.title ? fillPlainString(parsed.title, answers, blankMap, options.host, options.now, "").trim() : undefined);
  const noteTitle = resolvedTitle ?? "";
  const resolvedFolder = parsed.folder
    ? fillPlainString(parsed.folder, answers, blankMap, options.host, options.now, noteTitle).trim().replace(/^\/+|\/+$/g, "")
    : undefined;

  const { front, inner, body, hasFront } = splitFrontmatter(parsed.translated);

  let renderedFront = "";
  if (hasFront) {
    const yaml = readYaml(inner);
    if (yaml.ok) {
      const ops: YamlOperation[] = [];
      let remainingKeys = 0;
      for (const key of yaml.keys) {
        if (TEMPLATE_META_KEYS.has(key)) {
          ops.push({ kind: "remove", key });
        } else {
          remainingKeys++;
          const nextVal = fillYamlValue(yaml.values[key]!, answers, blankMap, options.host, options.now, noteTitle);
          ops.push({ kind: "set", key, value: nextVal });
        }
      }
      if (remainingKeys > 0) {
        const edited = editYaml(front, ops);
        renderedFront = edited.ok ? edited.text : front;
        if (renderedFront && !renderedFront.endsWith("\n")) renderedFront += "\n";
      }
    } else {
      renderedFront = front;
    }
  }

  const CURSOR_MARK = "\u0000ORBIT_CURSOR\u0000";
  let seenCursor = false;
  const filledBodyWithTasks = replaceOutsideCode(body, (_, inner) => {
    const token = parseToken(inner);
    if (token.kind === "cursor") {
      if (!seenCursor) {
        seenCursor = true;
        return CURSOR_MARK;
      }
      return "";
    }
    return resolveScalarToken(token, answers, blankMap, options.host, options.now, noteTitle);
  });

  const combined = renderedFront + filledBodyWithTasks;
  const lines = combined.split("\n");
  const finalLines: string[] = [];
  const tasks: PlannedTask[] = [];
  let fenceChar = "";
  let fenceLen = 0;

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]!;
    if (!fenceChar) {
      const open = /^[ ]{0,3}(`{3,}|~{3,})/.exec(line);
      if (open) { fenceChar = open[1]![0]!; fenceLen = open[1]!.length; finalLines.push(line); continue; }
    } else {
      if (new RegExp(`^[ ]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`).test(line)) { fenceChar = ""; fenceLen = 0; }
      finalLines.push(line);
      continue;
    }
    const taskLine = parseCheckboxTask(line);
    if (taskLine && tasks.length < templateLimits.tasks) {
      tasks.push({ line: idx + 1, ...taskLine.task });
      finalLines.push(taskLine.prefix + taskLine.rest);
    } else {
      finalLines.push(line);
    }
  }

  let finalText = finalLines.join("\n");
  let cursor: number | undefined;
  const cursorIdx = finalText.indexOf(CURSOR_MARK);
  if (cursorIdx >= 0) {
    cursor = cursorIdx;
    finalText = finalText.slice(0, cursorIdx) + finalText.slice(cursorIdx + CURSOR_MARK.length);
  }

  return {
    text: finalText,
    tooLarge: finalText.length > templateLimits.text,
    about: parsed.about,
    folder: resolvedFolder || undefined,
    title: resolvedTitle || undefined,
    blanks: parsed.blanks,
    tasks,
    left: parsed.left,
    cursor,
    missingRequired,
  };
}

export function mergeFrontmatterForInsert(existingNote: string, filledTemplate: string): { readonly front: string | null; readonly body: string; readonly existingFrontEnd: number } {
  const tpl = splitFrontmatter(filledTemplate);
  const note = splitFrontmatter(existingNote);
  if (!tpl.hasFront) return { front: null, body: tpl.body, existingFrontEnd: note.bodyStart };
  const tplYaml = readYaml(tpl.inner);
  if (!tplYaml.ok || !tplYaml.keys.length) return { front: null, body: tpl.body, existingFrontEnd: note.bodyStart };

  const noteYaml = note.hasFront ? readYaml(note.inner) : null;
  const existingKeys = new Set(noteYaml && noteYaml.ok ? noteYaml.keys : []);
  const ops: YamlOperation[] = [];
  for (const key of tplYaml.keys) {
    if (!existingKeys.has(key)) {
      ops.push({ kind: "set", key, value: tplYaml.values[key]! });
    }
  }
  if (!ops.length) return { front: null, body: tpl.body, existingFrontEnd: note.bodyStart };
  const base = note.hasFront ? note.front : "";
  const edited = editYaml(base, ops);
  if (!edited.ok) return { front: null, body: tpl.body, existingFrontEnd: note.bodyStart };
  const frontText = edited.text.endsWith("\n") ? edited.text : edited.text + "\n";
  return { front: frontText, body: tpl.body, existingFrontEnd: note.bodyStart };
}

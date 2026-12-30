import { digest, Refusal, type Day } from "../../kernel/index.ts";
import type { Priority, TaskKey } from "../../contracts/task.ts";
import { isDay } from "../../shared/day.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { Block, Change } from "../../shared/markdown/tree.ts";
import { DUE, ID_END, NOTE_ID, signs, urgency, visible } from "../../shared/task-signs.ts";
import { mentioned, nobody } from "./old/people.ts";

const invalid = () => new Refusal("invalid", { en: "Keep the words on one line and leave task signs intact.", zh: "文字请写在一行内，保留任务记号。" });
export const different = () => new Refusal("changed", { en: "The line has changed. Read it again.", zh: "这一行已改变，请重新读取。" });
export const ambiguous = () => new Refusal("ambiguous", { en: "More than one line matches. Make the line unique first.", zh: "有多行符合条件，请先让这一行能被唯一识别。" });
const repeats = () => new Refusal("repeats", { en: "Tick this repeating checkbox with the Tasks plugin.", zh: "请通过 Tasks 插件勾选重复项。" });
const taken = () => new Refusal("task-line", { en: "Open the task to change this line.", zh: "请打开任务修改这一行。" });

const titleCharacters = "&@^📅🔁<" + urgency.map(([char]) => char).join("");
const encode = (char: string) => "&#x" + char.codePointAt(0)!.toString(16) + ";";
const titleEscapes = new Map([...titleCharacters].map(char => [encode(char), char]));
const titleOf = (raw: string) => raw.replace(/&#x[0-9a-f]+;/g, entity => titleEscapes.get(entity) ?? entity);

type Token = { from: number; to: number; kind: "name" | "priority" | "due" | "id" };
function tokens(raw: string, shown: string) {
  const parts: Token[] = [];
  const names = mentioned(shown, nobody, (from, to) => parts.push({ from, to, kind: "name" }));
  for (const found of shown.matchAll(new RegExp(DUE, "g"))) parts.push({ from: found.index, to: found.index + found[0].length, kind: "due" });
  for (const [sign] of urgency) for (const found of shown.matchAll(new RegExp(sign, "gu"))) parts.push({ from: found.index, to: found.index + sign.length, kind: "priority" });
  const id = ID_END.exec(raw);
  if (id) parts.push({ from: id.index, to: raw.length, kind: "id" });
  for (const mark of raw.matchAll(signs)) parts.push({ from: mark.index, to: mark.index + mark[0].length, kind: "id" });
  const words: { from: number; to: number }[] = [];
  let last = 0;
  for (const token of [...parts.sort((a, b) => a.from - b.from), { from: raw.length, to: raw.length }]) {
    const text = raw.slice(last, token.from);
    if (text.trim()) words.push({ from: last + text.length - text.trimStart().length, to: last + text.trimEnd().length });
    last = Math.max(last, token.to);
  }
  const title = titleOf(words.map(span => raw.slice(span.from, span.to)).join(" "));
  const due = DUE.exec(shown)?.[1];
  return {
    parts, words, title, id: id?.[1] ?? null, repeats: shown.includes("🔁"),
    priority: urgency.find(([sign]) => shown.includes(sign))?.[1] ?? "none" as const,
    due: isDay(due) ? due as Day : null, names: names.logins, unclear: names.unclear,
  };
}

export type Box = NonNullable<ReturnType<typeof fields>>;
function fields(text: string, shown: string, start: number, parent: TaskKey | null) {
  const from = text.lastIndexOf("\n", start - 1) + 1, newline = text.indexOf("\n", start);
  const raw = text.slice(from, newline < 0 ? undefined : newline).replace(/\r$/, "");
  const lead = /^(?:[-*+]|\d+[.)])[ \t]+\[([ xX])\](?:[ \t]+|$)/.exec(raw.slice(start - from));
  if (!lead) return;
  const body = start - from + lead[0].length, tick = start - from + lead[0].indexOf("[") + 1;
  const read = tokens(raw.slice(body), shown.slice(from + body, from + raw.length));
  const task = read.id?.startsWith("orbit-") ? read.id.slice(6) : NOTE_ID.exec(raw)?.[1];
  return { ...read, raw, from, start: start - from, tick, body, ticked: lead[1] !== " ", at: digest(raw), parent, task: task ? `task:${task}` as TaskKey : null };
}

export function boxes(text: string) {
  const tree = parse(text), shown = visible(tree), found: Box[] = [], parents = new Map<Block, TaskKey>();
  for (const block of tree.blocks()) {
    if (block.kind !== "item" || block.checkbox === null) continue;
    const location = tree.locate(block);
    let parent: TaskKey | null = null;
    for (let above = location.parent; above; above = tree.locate(above).parent) {
      parent = parents.get(above) ?? null;
      if (parent) break;
    }
    const box = fields(text, shown, location.from, parent);
    if (!box) continue;
    if (box.task) parents.set(block, box.task);
    found.push(box);
  }
  return found;
}

export const isOpenStep = (line: string) => /^\s*[-*+] +\[ \] /.test(line);

export function splitSteps(text: string) {
  const counts = new Map<string, number>();
  for (const line of text.split(/\r?\n/)) if (isOpenStep(line)) counts.set(line, (counts.get(line) ?? 0) + 1);
  return boxes(text).flatMap(({ raw, body, id, task, repeats }) => {
    const title = raw.slice(body).trim();
    return title && !id && !task && !repeats && counts.get(raw) === 1 ? [{ title, step: raw }] : [];
  });
}

const mark = (ticked: boolean) => ticked ? "x" : " ";

export function flipped({ raw, tick, ticked }: Box) {
  return digest(raw.slice(0, tick) + mark(!ticked) + raw.slice(tick + 1));
}

export function plain(text: string, at: string, position?: number) {
  const matches = boxes(text).filter(box => box.at === at && (position === undefined || box.from === position));
  if (matches.length > 1) throw ambiguous();
  const box = matches[0];
  if (!box) throw different();
  if (box.task) throw taken();
  if (box.repeats) throw repeats();
  return box;
}

export function change(box: Box, ticked?: boolean, words?: string): Change[] {
  const edits: Change[] = [];
  if (ticked !== undefined && ticked !== box.ticked) edits.push({ from: box.from + box.tick, to: box.from + box.tick + 1, insert: mark(ticked) });
  if (words !== undefined && words !== box.title) {
    if (!box.words.length || !words.trim() || /[\r\n]/.test(words)) throw invalid();
    const encoded = [...words].map(char => titleCharacters.includes(char) ? encode(char) : char).join("");
    const next = boxes("- [ ] " + encoded)[0];
    if (!next || next.parts.length || next.repeats || next.title !== words) throw invalid();
    const start = box.from + box.body;
    box.words.forEach(({ from, to }, i) => edits.push({ from: start + from, to: start + to, insert: i === 0 ? encoded : "" }));
  }
  return edits;
}

export const hasSigns = (box: { names: readonly string[]; priority: Priority; due: Day | null }) => box.names.length || box.due || box.priority !== "none";

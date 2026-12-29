import type { NoteDay, Observation, Writer } from "../../contracts/metrics.ts";
import type { Change } from "../../shared/writing/change.ts";
import { termsIn } from "../../shared/writing/terms.ts";

export interface Detail {
  note: string;
  title: string;
  terms: Set<string>;
  numbers: NoteDay;
  hours?: number;
}

export function agentNote(text: string): boolean {
  const header = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text)?.[1];
  if (!header) return false;
  let authors = false;
  for (const raw of header.split(/\r?\n/)) {
    const line = raw.replace(/[ \t]+#.*$/, "").trim();
    if (!line) continue;
    const field = /^(origin|author):\s*(.*)$/i.exec(line);
    if (field) {
      authors = field[1]!.toLowerCase() === "author";
      const value = field[2]!;
      if ((authors ? value.replace(/^\[|\]$/g, "").split(",") : [value]).some(word => /^["']?agent["']?$/i.test(word.trim()))) return true;
    } else if (authors && line.startsWith("-")) {
      if (/^-\s+["']?agent["']?$/i.test(line)) return true;
    } else authors = false;
  }
  return false;
}

export function writer(by: Observation["by"] | "git", agent: boolean, change: Change, bulk: number): Writer {
  if (by === "typed") return "own";
  if (by === "agent" || agent) return "agent";
  if (by === "orbit") return "own";
  if (change.plus > bulk || change.minus > bulk) return "bulk";
  return by === "git" ? "own" : "outside";
}

export function edited(previous: Detail | undefined, note: string, title: string, change: Change, kind: Writer, is?: NoteDay["is"]): Detail {
  const numbers = { ...previous?.numbers }, cut = `${kind}Cut` as const;
  if (change.plus || !change.minus) numbers[kind] = (numbers[kind] ?? 0) + change.plus;
  if (change.minus) numbers[cut] = (numbers[cut] ?? 0) + change.minus;
  if (is) numbers.is = numbers.is && numbers.is !== is ? "passing" : is;
  const terms = new Set(previous?.terms);
  if (kind === "own" || kind === "outside") for (const term of termsIn(change.text)) terms.add(term);
  return { note, numbers, title: kind === "agent" || kind === "bulk" ? previous?.title ?? "" : title, terms };
}

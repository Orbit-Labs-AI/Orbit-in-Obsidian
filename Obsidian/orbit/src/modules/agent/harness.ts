import type { Why } from "../../contracts/agent.ts";
import { crewLimits, type CostRecord, type PiErrand, type PiTools, type ProgramKind, type ProgramModel } from "../../contracts/crew.ts";
import type { ProcessHandle, ProcessOpenCommand } from "../../contracts/services.ts";
import type { Door } from "./orbit-bridge.ts";

/** `model` and `thinking` are null where the program follows its own settings. `door`: the way into Orbit that was opened for this run alone. `voice`: who answers, where it isn't the program itself; its tools come back over the line. */
export interface Launch {
  readonly kind: ProgramKind;
  readonly executable: string;
  readonly folder?: string;
  readonly model: string | null;
  readonly thinking: string | null;
  readonly door?: Door | undefined;
  readonly voice?: { readonly says: string; readonly tools: PiTools | null };
}

/** `offers`: the models that the program names itself, for the next question. `text` is the whole answer as far as it has come. `answered` and `failed` are the last word, whatever the process does afterwards. */
export type Said =
  | { readonly kind: "offers"; readonly models: readonly ProgramModel[] }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "usage"; readonly cost: CostRecord }
  | { readonly kind: "answered"; readonly text: string }
  | { readonly kind: "failed"; readonly why: Why };

/** Asked when the program is ready to take the question, so that nothing leaves that was withdrawn while it started. */
export type Question = PiErrand["question"];

/** How Orbit talks with one kind of program. Nothing the person wrote stands in the command, where other programs could read it. */
export interface Harness {
  command(launch: Launch): Pick<ProcessOpenCommand, "args" | "files">;
  talk(line: Line, launch: Launch, question: Question): AsyncGenerator<Said, void>;
}

export type Fields = Readonly<Record<string, unknown>>;
export const fieldsOf = (value: unknown): Fields => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Fields : {};
export const listOf = (value: unknown): readonly unknown[] => Array.isArray(value) ? value : [];
export const textOf = (value: unknown): string => typeof value === "string" ? value : "";
const amountOf = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
const countOf = (value: unknown): number => Math.trunc(amountOf(value) ?? 0);

export function costOf(used: { readonly read: unknown; readonly written: unknown; readonly reread: unknown; readonly dollars?: unknown }): Said {
  const amount = amountOf(used.dollars);
  return { kind: "usage", cost: {
    inputTokens: countOf(used.read), outputTokens: countOf(used.written), cacheReadTokens: countOf(used.reread),
    amount, currency: amount === null ? null : "USD", source: amount === null ? "unknown" : "reported", scope: "turn", cumulative: false,
  } };
}
export const lastWord = (text: string): Said => text.trim() ? { kind: "answered", text } : { kind: "failed", why: "no-answer" };
/** What a provider's status means to the person. */
export function whyOfStatus(status: unknown): Why {
  if (status === 401) return "signed-out";
  if (status === 402) return "payment";
  if (status === 403) return "denied";
  if (status === 429) return "rate-limit";
  return typeof status === "number" && status >= 500 ? "service" : "model";
}

const notSignedIn = /\bnot logged in\b|\bno api key found\b/i;
export const isSignedOut = (said: string): boolean => notSignedIn.test(said);

export class TooMuch extends Error {}
/** A program repeats what it was given in its records, pictures too, and that is no part of its answer. */
const ECHOES = 6;

function parsed(line: string): Fields | null {
  if (!line.startsWith("{")) return null;
  try { return fieldsOf(JSON.parse(line)); } catch { return null; }
}

/** One started program and what is said both ways, a JSON record on each line. Stop, the time limit and a closed module all come here, so the process has one end. */
export class Line {
  readonly #handle: ProcessHandle;
  readonly #stop = new AbortController();
  #given = 0;
  /** What the program is told when it is ended in the middle, so that it also stops what it has under way with its provider. */
  farewell: readonly Fields[] = [];

  /** `later` runs after the moment that a program has to take leave. */
  constructor(open: (signal: AbortSignal) => ProcessHandle, signal: AbortSignal, later: (run: () => void) => void) {
    this.#handle = open(this.#stop.signal);
    this.#handle.ended.catch(() => undefined);
    const leave = (): void => {
      if (!this.farewell.length) return this.close();
      Promise.all(this.farewell.map(message => this.tell(message))).then(() => later(() => this.close()), () => this.close());
    };
    if (signal.aborted) this.close();
    else {
      const done = AbortSignal.any([signal, this.#stop.signal]);
      done.onabort = () => { done.onabort = null; if (!this.#stop.signal.aborted) leave(); };
    }
  }

  /** Settles once the program runs, and refuses if it can't be started. */
  async started(): Promise<void> { await this.#handle.write(""); }
  /** The empty folder in which it runs. */
  async folder(): Promise<string> {
    const folder = await this.#handle.folder;
    if (!folder) throw new Error("A program runs in a folder of its own");
    return folder;
  }
  send(text: string): Promise<void> {
    this.#given += text.length;
    return this.#handle.write(text);
  }
  tell(message: Fields): Promise<void> { return this.send(`${JSON.stringify(message)}\n`); }
  async endInput(): Promise<void> { await this.#handle.closeInput?.(); }
  close(): void { this.#stop.abort(); }

  async *records(): AsyncGenerator<Fields, void> {
    const decoder = new TextDecoder();
    let rest = "", bytes = 0;
    for await (const chunk of this.#handle.out) {
      if ((bytes += chunk.byteLength) > crewLimits.maxOutputBytes + ECHOES * this.#given) throw new TooMuch();
      const more = decoder.decode(chunk, { stream: true });
      if (!more.includes("\n")) { rest += more; continue; }
      const lines = (rest + more).split("\n");
      rest = lines.pop()!;
      for (const line of lines) { const one = parsed(line); if (one) yield one; }
    }
    const last = parsed(rest + decoder.decode());
    if (last) yield last;
  }

  /** Why it left without a last word. */
  async ending(): Promise<Why> {
    const code = await this.#handle.ended.catch(() => null);
    if (isSignedOut(await this.#handle.err ?? "")) return "signed-out";
    return code === 0 ? "no-answer" : "program";
  }
}

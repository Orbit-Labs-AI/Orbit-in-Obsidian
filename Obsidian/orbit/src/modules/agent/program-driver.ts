import { cannot, type Driver, type Handoff, type Terms, type Why } from "../../contracts/agent.ts";
import { answering, type Answering } from "../../contracts/answer.ts";
import { packer, type ContextPacket, type Packer, type Reader } from "../../contracts/context.ts";
import {
  crewRefusals, harnessAdapters, programPaths, programs,
  type HarnessAdapter, type ProgramKind, type ProgramModel, type ProgramSummary,
} from "../../contracts/crew.ts";
import type { Ask, NewRequest } from "../../contracts/mention.ts";
import { processes } from "../../contracts/services.ts";
import { digest, type Context, type Item } from "../../kernel/index.ts";
import { createOnceAdapter } from "./once.ts";
import { parseProgramOverrides, probeProgram, PROGRAM_SPECS } from "./programs.ts";

const MOST_READ = 60_000;

function formatPrompt(ask: Ask, packet: ContextPacket | undefined): string {
  const parts: string[] = [];
  if (packet?.sources.length) {
    parts.push("Context:");
    for (const source of packet.sources) {
      parts.push(`[${source.id}] ${source.title}\n${source.text}`);
    }
  } else {
    const snippets = ask.about.map(one => one.words).filter((one): one is string => Boolean(one));
    if (snippets.length) parts.push(`Context:\n${snippets.join("\n\n")}`);
  }
  parts.push(`Question:\n${ask.words}`);
  parts.push("Answer directly in plain Markdown without invoking external tools.");
  return parts.join("\n\n");
}

function fromRow(kind: ProgramKind, row: {
  readonly agent: string;
  readonly name: string;
  readonly status: ProgramSummary["status"];
  readonly executable?: string | null;
  readonly version?: string | null;
  readonly protocol: ProgramSummary["protocol"];
  readonly bounds: ProgramSummary["bounds"];
  readonly bounded: boolean;
  readonly models: readonly ProgramModel[];
  readonly why?: string | null;
  readonly checkedAt: string;
}): ProgramSummary {
  return {
    kind,
    agent: row.agent,
    name: row.name,
    status: row.status,
    executable: row.executable ?? null,
    version: row.version ?? null,
    protocol: row.protocol,
    bounds: row.bounds,
    bounded: row.bounded,
    models: row.models,
    why: row.why ?? null,
    checkedAt: row.checkedAt || null,
  };
}

export class ExternalProgramDriver implements Driver {
  readonly #context: Context;
  readonly #kind: ProgramKind;
  readonly #answers: () => Answering;
  #adapters: readonly Item<{ readonly protocol: ProgramSummary["protocol"]; readonly kinds: readonly ProgramKind[] }, HarnessAdapter>[] = [];
  #packers: readonly Item<Record<never, never>, Packer>[] = [];

  constructor(context: Context, kind: ProgramKind, answers: () => Answering) {
    this.#context = context;
    this.#kind = kind;
    this.#answers = answers;
    context.items(harnessAdapters, all => { this.#adapters = all; });
    context.items(packer, all => { this.#packers = all; });
  }

  async #resolve(signal: AbortSignal): Promise<ProgramSummary> {
    if (!this.#context.has(processes)) throw cannot("unavailable", crewRefusals["desktop-only"]);
    const key = `program:${this.#kind}` as `program:${string}`;
    const cached = this.#context.get(programs, key);
    if (cached) return fromRow(this.#kind, cached);
    const overrides = parseProgramOverrides(this.#context.setting(programPaths));
    return probeProgram(this.#kind, this.#context.use(processes), overrides[this.#kind], signal, new Date(this.#context.now()).toISOString());
  }

  async #pickAdapter(protocol: ProgramSummary["protocol"]): Promise<HarnessAdapter> {
    const exact = this.#adapters.find(({ data }) => data.protocol === protocol && data.kinds.includes(this.#kind));
    if (exact) return exact.load();
    const once = this.#adapters.find(({ data }) => data.protocol === "once" && data.kinds.includes(this.#kind));
    if (once) return once.load();
    return createOnceAdapter(this.#context.use(processes));
  }

  async terms(request: NewRequest, as: Reader): Promise<Terms> {
    const info = await this.#resolve(as.signal);
    if (info.status === "refused-wrapper") throw cannot("unavailable", crewRefusals["wrapper-cmd"]);
    if (info.status !== "ready" || !info.executable) throw cannot("unavailable", crewRefusals["program-missing"]);
    if (!info.bounded && request.ask.asker !== request.ask.to.person) throw cannot("rule", crewRefusals.unbounded);
    const spec = PROGRAM_SPECS[this.#kind];
    const { wish } = request.ask;
    const model = wish.model ?? spec.defaultModel;
    const blocked = info.models.find(one => one.model === model)?.blocked;
    if (blocked) throw cannot("unavailable", blocked);
    if (wish.thinking !== null && !spec.levels.includes(wish.thinking)) throw cannot("unavailable");
    return {
      model,
      thinking: wish.thinking,
      account: `${this.#kind}-own`,
      destination: `${spec.name.en} (local)`,
      seal: digest(JSON.stringify([this.#kind, info.executable, info.version, model, wish.thinking, info.bounds])),
    };
  }

  async run(handoff: Handoff): Promise<Why | null> {
    const { ask, terms, signal, as } = handoff;
    const info = await this.#resolve(signal);
    if (info.status === "refused-wrapper" || info.status !== "ready" || !info.executable) return "unavailable";
    if (!info.bounded && ask.asker !== ask.to.person) return "rule";
    let packet: ContextPacket | undefined;
    const packItem = this.#packers[0];
    if (packItem) {
      try {
        const pack = await packItem.load();
        packet = await pack.pack(as, ask, MOST_READ);
      } catch {
      }
    }
    const prompt = formatPrompt(ask, packet);
    const adapter = await this.#pickAdapter(info.protocol);
    const session = await adapter.open({
      kind: this.#kind,
      executable: info.executable,
      cwd: ".",
      request: handoff.request,
      run: handoff.run,
      model: terms.model,
      thinking: terms.thinking,
      bounds: info.bounds,
    }, signal);

    const draft = this.#answers().begin(handoff, packet);
    const onAbort = () => { void session.cancel(); };
    signal.addEventListener("abort", onAbort, { once: true });

    let accumulated = "";
    let finalAnswer: string | null = null;
    let failure: Why | null = null;
    try {
      const admitted = await session.submit(prompt, signal);
      if (admitted === "rejected") return "unavailable";
      for await (const event of session.events) {
        if (signal.aborted) return "interrupted";
        if (event.replay) continue;
        if (event.kind === "draft") {
          accumulated = event.mode === "append" ? accumulated + event.text : event.text;
          draft.say(accumulated);
        } else if (event.kind === "answer") {
          finalAnswer = event.text;
          draft.say(event.text);
        } else if (event.kind === "failed") {
          failure = event.why;
        } else if (event.kind === "disconnected" && !finalAnswer) {
          failure ??= "interrupted";
        }
      }
    } finally {
      signal.removeEventListener("abort", onAbort);
      await session.close();
    }

    if (signal.aborted) return "interrupted";
    if (failure) return failure;
    const answerText = finalAnswer ?? accumulated;
    if (!answerText.trim()) return "no-answer";
    draft.say(answerText);
    return draft.finish();
  }
}

export function choicesFor(context: Context, agent: string): readonly ProgramModel[] {
  const kind = (Object.keys(PROGRAM_SPECS) as ProgramKind[]).find(one => PROGRAM_SPECS[one].agent === agent);
  if (!kind) return [];
  const row = context.get(programs, `program:${kind}` as `program:${string}`);
  if (row && row.models.length) return row.models;
  return PROGRAM_SPECS[kind].fallbackModels;
}

export function resolveAnswering(context: Context, fallback: Answering): () => Answering {
  let active = fallback;
  context.items(answering, ([first]) => {
    if (first?.code) active = first.code;
  });
  return () => active;
}

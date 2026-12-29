import type { Api, AssistantMessage, Model } from "@earendil-works/pi-ai";
import { calculateCost } from "@earendil-works/pi-ai/models";
import type { ExchangeEvidence, ExchangeUsage } from "../../contracts/door.ts";

type Part = Record<string, unknown>;
const isRecord = (value: unknown): value is Part => typeof value === "object" && value !== null && !Array.isArray(value);
const isNonNegativeSafeInt = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const hasText = (value: unknown): boolean => typeof value === "string" && value.length > 0;
export const noUsage = (): AssistantMessage["usage"] =>
  ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });
const optCount = (value: unknown): unknown => value === null ? undefined : value;

function isModelPriced(model: Model<Api>): boolean {
  const { cost } = model;
  if (cost.input > 0 || cost.output > 0 || cost.cacheRead > 0 || cost.cacheWrite > 0) return true;
  return (cost.tiers ?? []).some(tier => tier.input > 0 || tier.output > 0 || tier.cacheRead > 0 || tier.cacheWrite > 0);
}

function ceilMicrodollars(dollars: number): number | null {
  if (!Number.isFinite(dollars) || dollars < 0) return null;
  if (dollars === 0) return 0;
  const scaled = dollars * 1_000_000;
  if (!Number.isFinite(scaled) || scaled > Number.MAX_SAFE_INTEGER) return null;
  const nearest = Math.round(scaled);
  if (Math.abs(scaled - nearest) <= 1e-9 * Math.max(1, nearest)) return nearest;
  return Math.ceil(scaled);
}

export interface ReportedCounts {
  readonly input?: unknown;
  readonly read?: unknown;
  readonly reread?: unknown;
  readonly cacheWrite?: unknown;
  readonly toolUseInput?: unknown;
  readonly written?: unknown;
  readonly answer?: unknown;
  readonly thinking?: unknown;
  readonly total?: unknown;
  readonly malformed?: boolean;
}

export function evaluateUsageCounts(
  counts: ReportedCounts | undefined,
  evidence: ExchangeEvidence,
  model: Model<Api>,
  reported: AssistantMessage["usage"],
): ExchangeUsage {
  if (!evidence.streamComplete) {
    return { status: "unknown", reason: evidence.stopReason === "aborted" ? "interrupted" : "failed" };
  }
  if (!counts) {
    return { status: "unknown", reason: "missing" };
  }
  if (counts.malformed) {
    return { status: "unknown", reason: "ambiguous" };
  }

  const {
    input,
    read: rawRead,
    reread: rawReread = 0,
    cacheWrite: rawCacheWrite = 0,
    toolUseInput: rawToolUseInput = 0,
    written: rawWritten,
    answer: rawAnswer,
    thinking: rawThinking,
    total,
  } = counts;
  if ((input !== undefined && rawRead !== undefined) || (rawWritten !== undefined && rawAnswer !== undefined)) {
    return { status: "unknown", reason: "ambiguous" };
  }
  if (!isNonNegativeSafeInt(rawReread) || !isNonNegativeSafeInt(rawCacheWrite) || !isNonNegativeSafeInt(rawToolUseInput)) {
    return { status: "unknown", reason: "ambiguous" };
  }

  let baseRead: number;
  if (input !== undefined) {
    if (!isNonNegativeSafeInt(input) || rawReread + rawCacheWrite > input) {
      return { status: "unknown", reason: "ambiguous" };
    }
    baseRead = input - rawReread - rawCacheWrite;
  } else if (rawRead !== undefined) {
    if (!isNonNegativeSafeInt(rawRead)) {
      return { status: "unknown", reason: "ambiguous" };
    }
    baseRead = rawRead;
  } else {
    return { status: "unknown", reason: "partial-output" };
  }

  const reread = rawReread;
  const cacheWrite = rawCacheWrite;
  const read = baseRead + rawToolUseInput;
  const totalInput = read + reread + cacheWrite;
  if (!isNonNegativeSafeInt(read) || !isNonNegativeSafeInt(totalInput)) {
    return { status: "unknown", reason: "ambiguous" };
  }
  if (rawThinking !== undefined && !isNonNegativeSafeInt(rawThinking)) {
    return { status: "unknown", reason: "ambiguous" };
  }

  const hasAnswerOutput = evidence.producedText || evidence.producedToolCall || evidence.stopReason === "toolUse";
  const hasAnyOutput = hasAnswerOutput || evidence.producedThinking || evidence.stopReason === "length";

  let written: number;
  let thinking: number;
  if (rawWritten !== undefined) {
    if (!isNonNegativeSafeInt(rawWritten)) {
      return { status: "unknown", reason: "ambiguous" };
    }
    written = rawWritten;
    thinking = rawThinking ?? 0;
    if (thinking > written) {
      return { status: "unknown", reason: "ambiguous" };
    }
  } else {
    if (rawAnswer !== undefined && !isNonNegativeSafeInt(rawAnswer)) {
      return { status: "unknown", reason: "ambiguous" };
    }
    if (rawAnswer === undefined && rawThinking === undefined) {
      return { status: "unknown", reason: "partial-output" };
    }
    if ((hasAnswerOutput && rawAnswer === undefined) || (evidence.producedThinking && rawThinking === undefined)) {
      return { status: "unknown", reason: "partial-output" };
    }
    if ((hasAnswerOutput && rawAnswer === 0) || (evidence.producedThinking && rawThinking === 0)) {
      return { status: "unknown", reason: "zero-after-output" };
    }
    thinking = rawThinking ?? 0;
    written = (rawAnswer ?? 0) + thinking;
    if (!isNonNegativeSafeInt(written)) {
      return { status: "unknown", reason: "ambiguous" };
    }
  }

  if (totalInput === 0) {
    return { status: "unknown", reason: "missing" };
  }
  if (written === 0) {
    return { status: "unknown", reason: hasAnyOutput ? "zero-after-output" : "missing" };
  }
  if (total !== undefined && (!isNonNegativeSafeInt(total) || total !== totalInput + written)) {
    return { status: "unknown", reason: "ambiguous" };
  }
  const toolUseIncluded = rawToolUseInput > 0 && reported.input === read;
  if (
    (reported.input !== baseRead && !toolUseIncluded) ||
    reported.cacheRead !== reread ||
    reported.cacheWrite !== cacheWrite ||
    reported.output !== written
  ) {
    return { status: "unknown", reason: "ambiguous" };
  }

  let costDollars = reported.cost.total;
  if (isModelPriced(model) && rawToolUseInput > 0 && !toolUseIncluded) {
    const repriced: AssistantMessage["usage"] = {
      ...reported,
      input: read,
      totalTokens: totalInput + written,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    costDollars = calculateCost(model, repriced).total;
  }
  const costMicrodollars = isModelPriced(model) ? ceilMicrodollars(costDollars) : null;
  if (isModelPriced(model) && costMicrodollars === null) {
    return { status: "unknown", reason: "ambiguous" };
  }

  return {
    status: "known",
    read,
    reread,
    cacheWrite,
    written,
    thinking,
    costMicrodollars,
  };
}

/** Reads what a provider counted from the events of its answer. A count that came before more was written counts nothing. */
export abstract class UsageObserver {
  protected stale = false;
  private sawUsage = false;
  private ambiguousRaw = false;
  private lastCounts: ReportedCounts | undefined;

  protected abstract read(event: Part): void;

  protected record(counts: ReportedCounts, fresh: boolean): void {
    this.sawUsage = true;
    this.lastCounts = counts;
    if (fresh) this.stale = false;
    for (const field of [counts.input, counts.read, counts.reread, counts.cacheWrite, counts.toolUseInput, counts.written, counts.answer, counts.thinking, counts.total]) {
      if (field !== undefined && !isNonNegativeSafeInt(field)) this.doubt();
    }
  }

  protected doubt(): void {
    this.sawUsage = true;
    this.ambiguousRaw = true;
  }

  /** The counts in an event, if there are any that can be read. */
  protected countsIn(usage: unknown): Part | undefined {
    if (usage === undefined || usage === null) return undefined;
    if (isRecord(usage)) return usage;
    this.doubt();
    return undefined;
  }

  /** A part of the counts that may be missing, but not be something else. */
  protected detailsIn(details: unknown): Part {
    if (isRecord(details)) return details;
    if (details !== undefined && details !== null) this.doubt();
    return {};
  }

  observe(event: unknown): void {
    if (isRecord(event)) this.read(event);
  }

  evaluate(model: Model<Api>, message: AssistantMessage): { readonly usage: ExchangeUsage; readonly evidence: ExchangeEvidence } {
    const producedText = message.content.some(block => block.type === "text" && block.text.length > 0);
    const producedThinking = message.content.some(block => block.type === "thinking" && block.thinking.length > 0);
    const producedToolCall = message.content.some(block => block.type === "toolCall");
    const stopReason: ExchangeEvidence["stopReason"] =
      message.stopReason === "stop" ||
      message.stopReason === "length" ||
      message.stopReason === "toolUse" ||
      message.stopReason === "aborted"
        ? message.stopReason
        : "error";
    const streamComplete = stopReason === "stop" || stopReason === "length" || stopReason === "toolUse";
    const evidence: ExchangeEvidence = {
      streamComplete,
      producedText,
      producedThinking,
      producedToolCall,
      stopReason,
    };

    const counts = !this.sawUsage || this.stale
      ? undefined
      : this.ambiguousRaw
        ? { ...(this.lastCounts ?? {}), malformed: true }
        : this.lastCounts;
    return { usage: evaluateUsageCounts(counts, evidence, model, message.usage), evidence };
  }
}

function googleHasOutput(chunk: Record<string, unknown>): boolean {
  if (!Array.isArray(chunk.candidates)) return false;
  for (const candidate of chunk.candidates) {
    if (!isRecord(candidate) || !isRecord(candidate.content) || !Array.isArray(candidate.content.parts)) continue;
    for (const part of candidate.content.parts) {
      if (!isRecord(part)) continue;
      if (
        hasText(part.text) ||
        part.functionCall != null ||
        part.executableCode != null ||
        part.codeExecutionResult != null ||
        part.inlineData != null
      ) {
        return true;
      }
    }
  }
  return false;
}

export class GoogleUsage extends UsageObserver {
  protected read(event: Part): void {
    const { usageMetadata } = event, meta = this.countsIn(usageMetadata);
    if (meta) {
      this.record({
        input: optCount(meta.promptTokenCount),
        reread: optCount(meta.cachedContentTokenCount),
        toolUseInput: optCount(meta.toolUsePromptTokenCount),
        answer: optCount(meta.candidatesTokenCount),
        thinking: optCount(meta.thoughtsTokenCount),
        total: optCount(meta.totalTokenCount),
      }, true);
    } else if (usageMetadata !== undefined && usageMetadata !== null) this.stale = false;
    else if (googleHasOutput(event)) this.stale = true;
  }
}

function anthropicHasOutput(event: Record<string, unknown>): boolean {
  if (event.type === "content_block_start" && isRecord(event.content_block)) {
    const block = event.content_block;
    return (
      (block.type === "text" && hasText(block.text)) ||
      (block.type === "thinking" && hasText(block.thinking)) ||
      block.type === "redacted_thinking" ||
      block.type === "tool_use"
    );
  }
  if (event.type === "content_block_delta" && isRecord(event.delta)) {
    const delta = event.delta;
    return (
      (delta.type === "text_delta" && hasText(delta.text)) ||
      (delta.type === "thinking_delta" && hasText(delta.thinking)) ||
      (delta.type === "input_json_delta" && hasText(delta.partial_json))
    );
  }
  return false;
}

export class AnthropicUsage extends UsageObserver {
  private readonly input: { read?: unknown; reread?: unknown; cacheWrite?: unknown } = {};

  protected read(event: Part): void {
    if (anthropicHasOutput(event)) this.stale = true;
    else if (event.type === "message_start") {
      const usage = this.countsIn(isRecord(event.message) ? event.message.usage : undefined);
      if (!usage) return;
      this.stale = true;
      this.count(usage, undefined, false);
    } else if (event.type === "message_delta") {
      const usage = this.countsIn(event.usage);
      if (usage) this.count(usage, optCount(this.detailsIn(usage.output_tokens_details).thinking_tokens), optCount(usage.output_tokens) !== undefined);
    }
  }

  private count(usage: Part, thinking: unknown, fresh: boolean): void {
    this.input.read = usage.input_tokens ?? this.input.read;
    this.input.reread = usage.cache_read_input_tokens ?? this.input.reread;
    this.input.cacheWrite = usage.cache_creation_input_tokens ?? this.input.cacheWrite;
    this.record({ ...this.input, written: optCount(usage.output_tokens), thinking }, fresh);
  }
}

const OPENAI_DELTA_EVENTS = new Set([
  "response.output_text.delta",
  "response.refusal.delta",
  "response.reasoning_summary_text.delta",
  "response.reasoning_text.delta",
  "response.function_call_arguments.delta",
  "response.custom_tool_call_input.delta",
]);

function openaiItemHasOutput(item: Record<string, unknown>): boolean {
  if (item.type === "function_call" || item.type === "custom_tool_call") return true;
  if (item.type === "message") {
    return Array.isArray(item.content) && item.content.some(part => isRecord(part) && (hasText(part.text) || hasText(part.refusal)));
  }
  if (item.type === "reasoning") {
    return (
      (Array.isArray(item.summary) && item.summary.some(part => isRecord(part) && hasText(part.text))) ||
      (Array.isArray(item.content) && item.content.some(part => isRecord(part) && hasText(part.text))) ||
      hasText(item.encrypted_content)
    );
  }
  return false;
}

function openaiHasOutput(event: Record<string, unknown>): boolean {
  const type = event.type;
  if (typeof type !== "string") return false;
  if (OPENAI_DELTA_EVENTS.has(type)) return hasText(event.delta);
  if (type === "response.function_call_arguments.done") return hasText(event.arguments);
  if (type === "response.custom_tool_call_input.done") return hasText(event.input);
  if (type === "response.output_item.added" || type === "response.output_item.done") {
    return isRecord(event.item) && openaiItemHasOutput(event.item);
  }
  return false;
}

export class OpenAIUsage extends UsageObserver {
  protected read(event: Part): void {
    if (openaiHasOutput(event)) this.stale = true;
    else if (event.type === "response.completed" || event.type === "response.incomplete") {
      const usage = this.countsIn(isRecord(event.response) ? event.response.usage : undefined);
      if (!usage) return;
      const input = this.detailsIn(usage.input_tokens_details), output = this.detailsIn(usage.output_tokens_details), written = optCount(usage.output_tokens);
      this.record({
        input: optCount(usage.input_tokens),
        reread: optCount(input.cached_tokens),
        cacheWrite: optCount(input.cache_write_tokens),
        written,
        thinking: optCount(output.reasoning_tokens),
        total: optCount(usage.total_tokens),
      }, written !== undefined);
    }
  }
}

const completionsHasOutput = ({ choices }: Part): boolean => Array.isArray(choices) && choices.some(choice => isRecord(choice) && isRecord(choice.delta)
  && (hasText(choice.delta.content) || hasText(choice.delta.reasoning_content) || hasText(choice.delta.reasoning) || Array.isArray(choice.delta.tool_calls) && choice.delta.tool_calls.length > 0));

const choiceUsage = (event: Part): unknown => {
  if (!Array.isArray(event.choices) || event.choices.length !== 1) return undefined;
  const [choice] = event.choices;
  return isRecord(choice) ? choice.usage : undefined;
};

/** The counts come once, after the last words. */
export class CompletionsUsage extends UsageObserver {
  protected read(event: Part): void {
    const usage = this.countsIn(event.usage ?? choiceUsage(event));
    if (!usage) {
      if (completionsHasOutput(event)) this.stale = true;
      return;
    }
    const input = this.detailsIn(usage.prompt_tokens_details), output = this.detailsIn(usage.completion_tokens_details);
    this.record({
      input: optCount(usage.prompt_tokens), reread: optCount(input.cached_tokens ?? usage.prompt_cache_hit_tokens ?? usage.cached_tokens ?? usage.num_cached_tokens), cacheWrite: optCount(input.cache_write_tokens),
      written: optCount(usage.completion_tokens), thinking: optCount(output.reasoning_tokens ?? usage.reasoning_tokens), total: optCount(usage.total_tokens),
    }, true);
  }
}

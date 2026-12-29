import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import {
  AssistantEntry, defineDocFamily, GenerationTask, Harness, ToolTask, UserEntry,
  type ConversationId, type Storage, type SubmissionId, type SubmissionRecord, type TaskId,
  type TaskInspection, type ToolTaskInput,
} from "@earendil-works/pi-durable";
import { sameModelRoute } from "../../shared/model/exchange.ts";
import { approval, Exchange } from "./exchange.ts";
import { operationOf, validReply, validTools, type Call, type Command, type Decision, type Route, type RouteFailureReason, type Send, type Uncertain } from "./protocol.ts";
import { validateSubmitRoute } from "./route.ts";

const MOST_TURNS = 8;
type StoredRoute = Omit<Route, "tools">;
type Saved = { conversationId?: ConversationId; call?: StoredRoute; toolsJson?: string; submissionId?: SubmissionId; uncertain?: Uncertain; failureReason?: RouteFailureReason };
const calls = defineDocFamily<Saved, null>({
  kind: "orbit.call", scope: "session", family: true, version: 1,
  initial: () => ({}), checkpointWhen: () => true,
});

type Task = TaskInspection["record"];
type Waiting = Decision & { taskId: TaskId; key: string; binding: string };
type Enqueue = (work: () => Promise<void>) => void;

function interrupted(tasks: readonly TaskInspection[]): Uncertain | undefined {
  for (const { record } of tasks) {
    if (record.abortRequested && record.abortReason === undefined) continue;
    const checkpoint = record.state.checkpoint;
    if (!checkpoint || typeof checkpoint !== "object" || !("phase" in checkpoint)) continue;
    if (record.kind === ToolTask.definition.name && checkpoint.phase === "execute") {
      return { effect: "operation", taskId: record.id };
    }
    if (record.kind === GenerationTask.definition.name && checkpoint.phase === "request") return { effect: "model" };
  }
}

export class Session {
  readonly harness: Harness;
  private readonly exchange: Exchange;
  private readonly send: Send;
  private waiting: Waiting | undefined;
  private lastPrompt: TaskId | undefined;

  static async open(storage: Storage, send: Send, enqueue: Enqueue) {
    const exchange = new Exchange(send);
    const harness = await Harness.open(storage, {
      models: exchange.models(), registry: exchange.registry(),
      settings: {
        retry: { enabled: false }, compaction: { enabled: false }, toolExecution: "sequential",
        afterFailedRun: "withdraw",
      },
    }, ctx);
    const session = new Session(harness, exchange);
    harness.observeCommits({
      advance({ changes }) {
        for (const change of changes) {
          if (change.type === "task" && change.value.state.status === "sleeping") {
            enqueue(() => session.parked(change.value));
          }
          if (change.type === "submission" && (change.value.status === "done" || change.value.status === "unanswered")) {
            enqueue(() => session.settled(change.value));
          }
        }
      },
      end() {},
    });
    return session;
  }

  private constructor(harness: Harness, exchange: Exchange) {
    this.harness = harness;
    this.exchange = exchange;
    this.send = exchange.send;
  }

  async ready() {
    const { submissions, tasks } = await this.harness.inspect(ctx);
    const current = submissions[0];
    if (submissions.length > 1) throw new Error("Overlapping calls");
    this.send({ kind: "ready" });
    if (!current) return;
    if (!current.requestId) throw new Error("Missing call ID");
    const saved = await this.harness.snapshot(calls, current.requestId, ctx);
    if (saved?.call?.callId !== current.requestId || saved.submissionId !== current.id || saved.conversationId !== current.conversationId) {
      throw new Error("Inconsistent call record");
    }
    this.send({ kind: "accepted", callId: current.requestId, submissionId: current.id });
    const uncertain = saved.uncertain ?? interrupted(tasks);
    if (uncertain) return this.cancel(current.requestId, uncertain);
    const raw = saved.toolsJson !== undefined ? JSON.parse(saved.toolsJson) : undefined;
    const tools = validTools(raw) ? raw : undefined;
    this.exchange.installTools(tools);
    this.exchange.call = { ...saved.call, ...(tools && { tools }) };
    for (const { record, state } of tasks) {
      if (state.kind === "sleeping") await this.parked(record);
    }
    this.harness.resume();
  }

  requestCancellation(callId: string) {
    if (!this.exchange.call || this.exchange.call.callId !== callId) return false;
    this.exchange.cancelling = true;
    return true;
  }

  async handle(message: Exclude<Command, { kind: "list" | "open" | "close" }>) {
    switch (message.kind) {
      case "submit": {
        const { callId, revision, model, text, route, answerOnly, pictures, tools } = message;
        return this.submit({ callId, revision, model, text, ...(pictures && { pictures }), ...(tools !== undefined && { tools }), route, ...(answerOnly === true ? { answerOnly } : {}) });
      }
      case "cancel": {
        if (typeof message.callId !== "string" || !message.callId.trim()) return this.send({ kind: "refused", reason: "invalid" });
        if (this.exchange.call?.callId !== message.callId) return this.stale();
        const taskId = this.exchange.pending?.taskId;
        return this.cancel(message.callId, taskId === undefined ? undefined : { effect: "operation", taskId });
      }
      case "decide": {
        const waiting = this.waiting;
        if (!waiting || waiting.callId !== message.callId || waiting.taskId !== message.taskId ||
          waiting.ticket !== message.ticket || typeof message.allow !== "boolean") return this.stale();
        this.waiting = undefined;
        const result = await this.harness.signal(waiting.taskId, approval, waiting.key, {
          allow: message.allow, binding: waiting.binding,
        }, ctx);
        if (result !== "delivered") this.stale();
        return;
      }
      default: {
        if (!validReply(message)) {
          this.send({ kind: "refused", reason: "invalid" });
          if (message.exchangeId === this.exchange.pending?.exchangeId) this.exchange.pending.fail?.("broken");
          return;
        }
        const { pending, call } = this.exchange;
        if (message.kind === "failed" && call && pending?.taskId !== undefined && pending.exchangeId === message.exchangeId) {
          return this.cancel(call.callId, { effect: "operation", taskId: pending.taskId });
        }
        const outcome = this.exchange.receive(message);
        if (outcome === "invalid") this.send({ kind: "refused", reason: "invalid" });
        else if (outcome === "stale") this.stale();
      }
    }
  }

  private stale() {
    this.send({ kind: "refused", reason: "stale" });
  }

  private async submit(call: Call) {
    const { callId, revision, text, model, route: rawRoute, answerOnly, pictures, tools } = call;
    if (![callId, revision, text, model].every(value => typeof value === "string" && value.trim() && !/[\0\uD800-\uDFFF]/u.test(value))) {
      return this.send({ kind: "refused", reason: "invalid" });
    }
    if (pictures && (!Array.isArray(pictures) || pictures.some(one => !one || typeof one.name !== "string" || !one.name || !/^image\/(png|jpeg|gif|webp)$/.test(one.mimeType)))) {
      return this.send({ kind: "refused", reason: "invalid", callId });
    }
    if (tools !== undefined && (!validTools(tools) || (answerOnly === true && tools.length > 0))) {
      return this.send({ kind: "refused", reason: "invalid", callId });
    }
    const content = pictures?.length ? [{ type: "text" as const, text }, ...pictures.map(({ name, mimeType }) => ({ type: "image" as const, data: name, mimeType }))] : text;
    const checked = validateSubmitRoute(model, text, rawRoute);
    if (!checked.ok) return this.send({ kind: "refused", reason: checked.reason, callId });

    if (this.exchange.cancelling || (this.exchange.call && this.exchange.call.callId !== callId)) {
      return this.send({ kind: "refused", reason: "busy", callId });
    }
    const saved = await this.harness.snapshot(calls, callId, ctx);
    if (saved?.submissionId !== undefined) {
      const { submissionId } = saved;
      const original = await this.harness.commit(async tx => {
        const submission = await tx.submission(submissionId);
        if (submission?.entry === undefined) throw new Error("Missing input");
        const entry = await tx.entry(UserEntry, submission.entry);
        return JSON.stringify(entry?.model?.[0]?.content) === JSON.stringify(content) ? submission : undefined;
      }, ctx);
      const toolsJson = tools !== undefined ? JSON.stringify(tools) : undefined;
      if (!original || saved.call?.revision !== revision || saved.call.model !== model || !sameModelRoute(saved.call.route, checked.route) || (saved.toolsJson ?? "null") !== (toolsJson ?? "null")) {
        return this.send({ kind: "refused", reason: "conflict", callId });
      }
      this.send({ kind: "accepted", callId, submissionId });
      if (this.exchange.call) return;
      return this.settled(original);
    }
    const agent = { model: { provider: checked.provider, modelId: checked.modelId }, maxTurns: MOST_TURNS };
    this.exchange.installTools(tools);
    const conversation = saved?.conversationId !== undefined
      ? await this.harness.conversation(saved.conversationId, ctx)
      : await this.harness.createConversation({
        ownership: { kind: "ownerless" }, agent: { ...agent, ...(answerOnly && { tools: [] }) },
        init: async (tx, id) => { (await tx.doc(calls, callId, null)).conversationId = id; },
      }, ctx);
    if (!conversation) throw new Error("Missing conversation");
    const stored: StoredRoute = { callId, revision, model, route: checked.route };
    const route: Route = { ...stored, ...(tools !== undefined && { tools }) };
    const toolsJson = tools !== undefined ? JSON.stringify(tools) : undefined;
    this.exchange.failureReason = undefined;
    this.exchange.call = route;
    const submissionId = await conversation.commit(async tx => {
      const id = await conversation.admit(tx, { type: "input", content, requestId: callId, whenBusy: "reject" });
      const record = await tx.doc(calls, callId, null);
      record.call = stored;
      if (toolsJson !== undefined) record.toolsJson = toolsJson;
      record.submissionId = id;
      return id;
    }, ctx);
    this.send({ kind: "accepted", callId, submissionId });
  }

  private async parked(task: Task) {
    const callId = this.exchange.call?.callId;
    if (!callId || task.kind !== ToolTask.definition.name || task.abortRequested || task.id === this.lastPrompt) return;
    this.lastPrompt = task.id;
    const input = task.input as ToolTaskInput;
    if (input.kind !== "model") throw new Error("Unexpected tool origin");
    const entry = await this.harness.commit(tx => tx.entry(AssistantEntry, input.assistant), ctx);
    const message = entry?.model?.[0];
    const tool = message?.role === "assistant" && message.content.find(block => block.type === "toolCall" && block.id === input.callId);
    if (!tool || tool.type !== "toolCall") throw new Error("Missing tool proposal");
    const ticket = crypto.randomUUID();
    this.waiting = { callId, taskId: task.id, ticket, key: input.callId, binding: JSON.stringify(tool.arguments) };
    this.send({ kind: "waiting", callId, taskId: task.id, ticket, ...operationOf(tool.arguments) });
  }

  private async cancel(callId: string, uncertain?: Uncertain) {
    this.exchange.cancelling = true;
    this.waiting = undefined;
    this.exchange.call = undefined;
    const id = await this.harness.commit(async tx => {
      const record = await tx.doc(calls, callId, null);
      if (uncertain) record.uncertain = uncertain;
      return record.conversationId;
    }, ctx);
    const conversation = id !== undefined && await this.harness.conversation(id, ctx);
    if (!conversation) throw new Error("Missing cancellation target");
    await conversation.abort(ctx);
  }

  private async settled(submission: SubmissionRecord) {
    const callId = submission.requestId;
    if (!callId) throw new Error("Missing receipt");
    const activeFailure = this.exchange.failureReason;
    this.exchange.failureReason = undefined;
    this.exchange.cancelling = false;
    this.exchange.call = undefined;
    this.waiting = undefined;
    const receipt = { kind: "settled" as const, callId, submissionId: submission.id };
    const saved = await this.harness.snapshot(calls, callId, ctx);
    if (saved?.uncertain) return this.send({ ...receipt, status: "unknown", ...saved.uncertain });
    if (submission.status === "unanswered") {
      if (submission.reason === "turn_limit") return this.send({ ...receipt, status: "turns" });
      if (submission.reason === "aborted") return this.send({ ...receipt, status: "cancelled" });
      const failureReason = saved?.failureReason ?? activeFailure;
      if (failureReason && saved?.failureReason === undefined) {
        await this.harness.commit(async tx => {
          (await tx.doc(calls, callId, null)).failureReason = failureReason;
        }, ctx);
      }
      return this.send({ ...receipt, status: "failed", ...(failureReason ? { reason: failureReason } : {}) });
    }
    if (submission.answer === undefined) throw new Error("Missing answer");
    const entry = await this.harness.commit(tx => tx.entry(AssistantEntry, submission.answer), ctx);
    const message = entry?.model?.[0];
    if (message?.role !== "assistant") throw new Error("Missing assistant message");
    const text = message.content.map(block => block.type === "text" ? block.text : "").join("");
    const cut = message.stopReason === "length";
    this.send({ ...receipt, status: "done", text, ...(cut ? { cut: true as const } : {}) });
  }
}

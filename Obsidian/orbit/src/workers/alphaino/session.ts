import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import {
  AssistantEntry, defineDocFamily, GenerationTask, Harness, ToolTask,
  type ConversationId, type Storage, type SubmissionId, type SubmissionRecord, type TaskId,
  type TaskInspection, type ToolTaskInput,
} from "@earendil-works/pi-durable";
import { agent, approval, Exchange } from "./exchange.ts";
import { operationOf, type Call, type Command, type Decision, type Send, type Uncertain } from "./protocol.ts";

type Saved = { conversationId?: ConversationId; call?: Call; submissionId?: SubmissionId; uncertain?: Uncertain };
const calls = defineDocFamily<Saved, null>({
  kind: "orbit.call", scope: "session", family: true, version: 1,
  initial: () => ({}), checkpointWhen: () => true,
});

type Task = TaskInspection["record"];
type Waiting = Decision & { taskId: TaskId; key: string; binding: string };
type Enqueue = (work: () => Promise<void>) => void;

function interrupted(tasks: readonly TaskInspection[]): Uncertain | undefined {
  for (const { record } of tasks) {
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
  private cancelling = false;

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
    if (!saved?.call || saved.submissionId !== current.id) throw new Error("Missing call record");
    this.send({ kind: "accepted", callId: current.requestId, submissionId: current.id });
    const uncertain = saved.uncertain ?? interrupted(tasks);
    if (uncertain) return this.cancel(current.requestId, uncertain);
    this.exchange.call = saved.call;
    for (const { record, state } of tasks) {
      if (state.kind === "sleeping") await this.parked(record);
    }
    this.harness.resume();
  }

  async handle(message: Exclude<Command, { kind: "open" | "close" }>) {
    switch (message.kind) {
      case "submit": {
        const { callId, revision, model, text } = message;
        return this.submit({ callId, revision, model, text });
      }
      case "cancel": {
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
        const { pending, call } = this.exchange;
        if (message.kind === "failed" && call && pending?.taskId !== undefined && pending.exchangeId === message.exchangeId) {
          return this.cancel(call.callId, { effect: "operation", taskId: pending.taskId });
        }
        if (!this.exchange.receive(message)) this.stale();
      }
    }
  }

  private stale() {
    this.send({ kind: "refused", reason: "stale" });
  }

  private async submit(call: Call) {
    const { callId, revision, text, model } = call;
    if (![callId, revision, text, model].every(value => typeof value === "string" && value.trim() && !/[\0\uD800-\uDFFF]/u.test(value))) {
      return this.send({ kind: "refused", reason: "invalid" });
    }
    if (this.cancelling || this.exchange.call && this.exchange.call.callId !== callId) {
      return this.send({ kind: "refused", reason: "busy", callId });
    }
    const saved = await this.harness.snapshot(calls, callId, ctx);
    if (saved?.call && (saved.call.text !== text || saved.call.revision !== revision || saved.call.model !== model)) {
      return this.send({ kind: "refused", reason: "conflict", callId });
    }
    if (saved?.submissionId !== undefined) {
      this.send({ kind: "accepted", callId, submissionId: saved.submissionId });
      if (this.exchange.call) return;
      const submission = await this.harness.submission(saved.submissionId, ctx);
      if (!submission) throw new Error("Missing submission");
      return this.settled(await submission.status(ctx));
    }
    const conversation = saved?.conversationId !== undefined
      ? await this.harness.conversation(saved.conversationId, ctx)
      : await this.harness.createConversation({
        ownership: { kind: "ownerless" }, agent,
        init: async (tx, id) => { (await tx.doc(calls, callId, null)).conversationId = id; },
      }, ctx);
    if (!conversation) throw new Error("Missing conversation");
    this.exchange.call = call;
    const submissionId = await conversation.commit(async tx => {
      const id = await conversation.admit(tx, { type: "input", content: text, requestId: callId, whenBusy: "reject" });
      const record = await tx.doc(calls, callId, null);
      record.call = call;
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
    this.cancelling = true;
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
    this.cancelling = false;
    this.exchange.call = undefined;
    this.waiting = undefined;
    const receipt = { kind: "settled" as const, callId, submissionId: submission.id };
    const saved = await this.harness.snapshot(calls, callId, ctx);
    if (saved?.uncertain) return this.send({ ...receipt, status: "unknown", ...saved.uncertain });
    if (submission.status === "unanswered") {
      return this.send({ ...receipt, status: submission.reason === "aborted" ? "cancelled" : "failed" });
    }
    if (submission.answer === undefined) throw new Error("Missing answer");
    const entry = await this.harness.commit(tx => tx.entry(AssistantEntry, submission.answer), ctx);
    const message = entry?.model?.[0];
    if (message?.role !== "assistant") throw new Error("Missing assistant message");
    const text = message.content.map(block => block.type === "text" ? block.text : "").join("");
    this.send({ ...receipt, status: "done", text });
  }
}

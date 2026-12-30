import { keepIntent } from "../../../contracts/docmodel.ts";
import {
  accesses, change, getHelp, getSteps, isSideEffectFreeRead, localDoor, outsideRefusals, runSteps, skillTexts,
  type Outside, type OutsideReply, type OutsideRequest, type Outsider,
} from "../../../contracts/tool.ts";
import {
  agentEntry, digest, Refusal, type AnyOperation, type Context, type Json, type Speaker,
} from "../../../kernel/index.ts";
import { serveSkill } from "../skills.ts";
import type { Changes } from "../steps.ts";
import type { Catalogue } from "../catalogue.ts";
import {
  constantTimeEqual, createAccessOperations, secretProof, type AccessKey, type AccessRow,
} from "./access.ts";
import { handleMcpBody, type McpBridge, type McpCall } from "./mcp.ts";

interface EphemeralSession {
  readonly id: string;
  readonly proof: string;
  readonly run: Speaker;
  readonly controller: AbortController;
}

const RETRY_WINDOW_MS = 5 * 60_000;
const DEFAULT_INSTRUCTIONS = "Work in this Obsidian vault through Orbit using help, read, and change. Call help first.";

export class OutsideHub implements Outside {
  readonly #context: Context;
  readonly #changes: Changes;
  readonly #catalogue: Catalogue;
  readonly #accessOps;
  #operations = new Map<string, AnyOperation>();
  #accessRows: readonly AccessRow[] = [];
  readonly #inflightByAccess = new Map<AccessKey, Set<AbortController>>();
  readonly #ephemeral = new Map<string, EphemeralSession>();
  #doorPort: number | null = null;
  #doorStop: AbortController | null = null;
  #doorOpening: Promise<number | null> | null = null;
  readonly #retryKeys = new Map<string, string>();
  #waitSeq = 0;

  #wait(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.resolve();
    const key = `tool.mcp.wait:${++this.#waitSeq}`;
    return new Promise<void>(resolve => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        this.#context.work.forget(key);
        resolve();
      };
      const link = AbortSignal.any([signal]);
      link.onabort = done;
      this.#context.work.after(ms, key, () => done());
    });
  }

  constructor(context: Context, changes: Changes, catalogue: Catalogue) {
    this.#context = context;
    this.#changes = changes;
    this.#catalogue = catalogue;
    this.#accessOps = createAccessOperations(context, {
      getPort: () => this.#doorPort,
      ensureOpen: () => this.#ensureDoor(),
      onCreated: () => { void this.#syncDoor(); },
      onDeleted: access => {
        const running = this.#inflightByAccess.get(access);
        if (running) {
          for (const ctrl of running) ctrl.abort();
          this.#inflightByAccess.delete(access);
        }
        void this.#syncDoor();
      },
    });
    context.defer(context.modules(parts => {
      const next = new Map<string, AnyOperation>();
      for (const { of } of parts) {
        for (const op of Object.values(of.operations ?? {})) next.set(op.id, op);
      }
      this.#operations = next;
    }));
    context.defer(context.live(accesses, {}, rows => {
      this.#accessRows = rows;
      void this.#syncDoor();
    }));
    context.defer(() => { this.#closeDoor(); });
  }

  get operations() {
    return this.#accessOps.operations;
  }

  get port(): number | null {
    return this.#doorPort;
  }

  #shouldBeOpen(): boolean {
    return this.#accessRows.length > 0 || this.#ephemeral.size > 0;
  }

  async #syncDoor(): Promise<void> {
    if (this.#shouldBeOpen()) {
      await this.#ensureDoor();
    } else {
      this.#closeDoor();
    }
  }

  #closeDoor(): void {
    this.#doorStop?.abort();
    this.#doorStop = null;
    this.#doorPort = null;
    this.#doorOpening = null;
  }

  async #ensureDoor(): Promise<number | null> {
    if (this.#doorPort !== null) return this.#doorPort;
    if (!this.#context.has(localDoor)) return null;
    if (this.#doorOpening) return this.#doorOpening;
    this.#doorOpening = (async () => {
      const controller = new AbortController();
      const link = AbortSignal.any([this.#context.signal]);
      link.onabort = () => controller.abort();
      this.#doorStop = controller;
      try {
        const preferredPort = this.#accessRows[0]?.port ?? null;
        let bound: { readonly port: number };
        try {
          bound = await this.#context.use(localDoor).listen(preferredPort, (req, sig) => this.#handleHttp(req, sig), controller.signal);
        } catch {
          if (preferredPort === null) throw new Error("door failed");
          bound = await this.#context.use(localDoor).listen(null, (req, sig) => this.#handleHttp(req, sig), controller.signal);
        }
        this.#doorPort = bound.port;
        return bound.port;
      } catch {
        this.#doorStop = null;
        this.#doorPort = null;
        return null;
      } finally {
        this.#doorOpening = null;
      }
    })();
    return this.#doorOpening;
  }

  #instructions(): string {
    if (!this.#context.has(skillTexts)) return DEFAULT_INSTRUCTIONS;
    const texts = this.#context.use(skillTexts);
    const orbitPair = texts["orbit"];
    if (!orbitPair) return DEFAULT_INSTRUCTIONS;
    const served = serveSkill("orbit", orbitPair.en, {
      isOn: id => this.#catalogue.isModuleOn(id),
      noteOf: (id, lang) => this.#catalogue.moduleNote(id, lang),
      workspace: this.#context.workspace.kind,
      language: "en",
    });
    return served?.text ?? DEFAULT_INSTRUCTIONS;
  }

  #authenticate(headers: Readonly<Record<string, string>>):
    | { readonly kind: "access"; readonly row: AccessRow }
    | { readonly kind: "ephemeral"; readonly session: EphemeralSession }
    | null {
    const auth = headers["authorization"];
    if (!auth) return null;
    const match = /^Bearer\s+(\S+)$/i.exec(auth.trim());
    if (!match?.[1]) return null;
    const proof = secretProof(match[1]);
    for (const row of this.#accessRows) {
      if (constantTimeEqual(row.proof, proof)) return { kind: "access", row };
    }
    for (const session of this.#ephemeral.values()) {
      if (constantTimeEqual(session.proof, proof)) return { kind: "ephemeral", session };
    }
    return null;
  }

  async #handleHttp(
    request: { readonly headers: Readonly<Record<string, string>>; readonly body: string },
    signal: AbortSignal,
  ): Promise<{ readonly status: number; readonly headers?: Readonly<Record<string, string>>; readonly body: string }> {
    const auth = this.#authenticate(request.headers);
    if (!auth) {
      return { status: 401, body: JSON.stringify({ error: "Unauthorized" }) };
    }

    const reqCtrl = auth.kind === "ephemeral" ? auth.session.controller : new AbortController();
    const combined = AbortSignal.any([signal, reqCtrl.signal, this.#context.signal]);

    const serve = (call: McpBridge["call"]) => handleMcpBody(request.body, {
      instructions: () => this.#instructions(),
      wait: (ms, waitSig) => this.#wait(ms, waitSig),
      call,
    }, combined);
    if (auth.kind === "ephemeral") {
      const { run, id } = auth.session;
      const who: Outsider = { way: "program", agent: run.by.agent?.id ?? "program", session: id };
      return serve((...args) => this.#dispatchMcpTool(who, run, ...args));
    }
    const accessKey = auth.row.access as AccessKey;
    void this.#accessOps.recordUse(accessKey);
    const who: Outsider = { way: "program", agent: auth.row.agent, session: accessKey };
    return serve(async (...args) => {
      const running = this.#inflightByAccess.get(accessKey) ?? new Set<AbortController>();
      this.#inflightByAccess.set(accessKey, running);
      running.add(reqCtrl);
      try {
        return await this.#dispatchMcpTool(who, null, ...args);
      } finally {
        running.delete(reqCtrl);
        if (!running.size && this.#inflightByAccess.get(accessKey) === running) this.#inflightByAccess.delete(accessKey);
      }
    });
  }

  async #dispatchMcpTool(
    who: Outsider,
    boundRun: Speaker | null,
    toolName: "help" | "read" | "change",
    args: Record<string, Json>,
    signal: AbortSignal,
    call: McpCall,
  ): Promise<OutsideReply> {
    if (toolName === "help") {
      return this.#execute(who, boundRun, { operation: getHelp.id, input: args }, signal);
    }
    if (toolName === "read") {
      const op = args["operation"];
      if (typeof op !== "string" || !op.trim()) {
        return { ok: false, code: "invalid", error: this.#context.say(outsideRefusals["invalid-operation"]) };
      }
      const target = this.#operations.get(op);
      if (!target) return { ok: false, code: "unknown", error: this.#context.say(outsideRefusals.unknown, { name: op }) };
      if (!isSideEffectFreeRead(target)) {
        const says = target.does === "read" ? outsideRefusals["read-side-effect"] : outsideRefusals["read-only"];
        return { ok: false, code: "read-only", error: this.#context.say(says) };
      }
      return this.#execute(who, boundRun, { operation: target.id, input: (args["input"] ?? {}) as Json }, signal);
    }
    const request = digest(JSON.stringify([who.session, call.id, args]));
    const previous = this.#retryKeys.get(request);
    const key = previous ?? `mcp:${crypto.randomUUID()}`;
    if (!previous) this.#retryKeys.set(request, key);
    try {
      return await this.#execute(who, boundRun, { operation: runSteps.id, input: args, key }, signal, call);
    } finally {
      if (!previous && !this.#context.signal.aborted) {
        this.#context.work.after(RETRY_WINDOW_MS, key, () => { this.#retryKeys.delete(request); });
      }
    }
  }

  async take(who: Outsider, request: OutsideRequest, signal: AbortSignal): Promise<OutsideReply> {
    return this.#execute(who, null, request, signal);
  }

  async open(run: Speaker, signal: AbortSignal): Promise<{ readonly url: string; readonly secret: string }> {
    if (!this.#context.has(localDoor)) {
      throw new Refusal("off", localDoor.missing);
    }
    const id = `session:${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    let binary = "";
    for (const b of bytes) binary += String.fromCharCode(b);
    const secret = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    const proof = secretProof(secret);
    const controller = new AbortController();
    const session: EphemeralSession = { id, proof, run, controller };
    this.#ephemeral.set(id, session);
    const teardown = () => {
      controller.abort();
      this.#ephemeral.delete(id);
      void this.#syncDoor();
    };
    if (signal.aborted) {
      teardown();
      throw new Refusal("cancelled", { zh: "会话已结束", en: "Session ended" });
    }
    const link = AbortSignal.any([signal]);
    link.onabort = teardown;
    const port = await this.#ensureDoor();
    if (port === null) {
      teardown();
      throw new Refusal("off", localDoor.missing);
    }
    return { url: `http://127.0.0.1:${port}/mcp`, secret };
  }

  async #execute(
    who: Outsider,
    boundRun: Speaker | null,
    request: OutsideRequest,
    signal: AbortSignal,
    progress?: McpCall,
  ): Promise<OutsideReply> {
    const operation = this.#operations.get(request.operation);
    if (!operation) {
      return { ok: false, code: "unknown", error: this.#context.say(outsideRefusals.unknown, { name: request.operation }) };
    }
    if (operation.agent === "never" || ("silent" in operation && operation.silent)) {
      return { ok: false, code: "not-allowed", error: "This operation cannot be called from outside" };
    }
    const combined = AbortSignal.any([signal, this.#context.signal]);
    const run = boundRun ?? await this.#context.work.run({ lane: "now", signal: combined }, async from =>
      this.#context.use(agentEntry).open({
        agent: { id: who.agent, session: who.session },
        from,
        signal: combined,
        bounds: ({ operation: op }) => {
          if (op === keepIntent) return { yes: true };
          if (op.agent === "never" || ("silent" in op && op.silent)) {
            return { yes: false, code: "not-allowed", says: { zh: "外部程序不能调用此操作", en: "External callers cannot run this operation" } };
          }
          return { yes: true };
        },
      }));

    try {
      if (request.key && operation.does !== "read" && request.dry !== true && operation !== runSteps) {
        const previous = await run.became(operation, request.key);
        if (previous.is === "done") {
          return { ok: true, result: (previous.out ?? null) as Json };
        }
        if (previous.is === "uncertain") {
          return { ok: false, code: "uncertain", error: "Previous call outcome is uncertain; inspect before retrying" };
        }
      }

      if (operation.does === "read") {
        if (!isSideEffectFreeRead(operation)) {
          return { ok: false, code: "read-only", error: this.#context.say(outsideRefusals["read-side-effect"]) };
        }
        const { out } = await run.call(operation, request.input, { signal: combined });
        return { ok: true, result: (out ?? null) as Json };
      }

      if (request.dry) {
        const { out, plan } = await run.call(operation, request.input, {
          dry: true,
          ...(request.key ? { key: request.key } : {}),
          ...(request.expect ? { expect: request.expect as never } : {}),
          signal: combined,
        });
        return { ok: true, result: change.fields.input.check({ out: out ?? null, plan: plan ?? null }, "out") };
      }

      if (operation === runSteps) {
        const checked = runSteps.input.check(request.input, "input");
        const key = request.key ?? `outside:${who.way}:${crypto.randomUUID()}`;
        const became = await this.#changes.run(
          {
            run,
            on: null,
            origin: who.way,
            key,
            steps: checked.steps,
            ...(checked.why !== undefined ? { why: checked.why } : {}),
          },
          combined, progress,
        );
        return { ok: true, result: change.fields.input.check(became, "out") };
      }

      const key = request.key ?? `outside:${who.way}:${crypto.randomUUID()}`;
      const became = await this.#changes.run(
        {
          run,
          on: null,
          origin: who.way,
          key,
          steps: [{
            operation: operation.id,
            input: request.input,
            ...(request.expect ? { expect: request.expect } : {}),
          }],
        },
        combined,
      );
      if (became.state === "done" && became.steps[0]?.state === "done") {
        return { ok: true, result: (became.steps[0].out ?? null) as Json };
      }
      return { ok: true, result: change.fields.input.check(became, "out") };
    } catch (error) {
      if (error instanceof Refusal) {
        return {
          ok: false,
          code: error.code,
          error: this.#context.say(error.says),
          ...(error.detail !== null && error.detail !== undefined ? { detail: error.detail } : {}),
        };
      }
      return { ok: false, code: "failed", error: error instanceof Error ? error.message : String(error) };
    }
  }
}

export { getSteps };

import {
  cancelErase,
  eraseLimits,
  eraseRefusals,
  eraseStatusChanged,
  pendingErases,
  type EraseScope,
  type PendingEraseKey,
  type ReviewedTarget,
  type scheduleErase,
} from "../../../contracts/erase.ts";
import {
  Refusal,
  type By,
  type Context,
  type KernelErase,
  type Of,
  type Speaker,
  type Write,
} from "../../../kernel/index.ts";

export interface ScheduledEraseInput {
  readonly scope: EraseScope;
  readonly targets: readonly ReviewedTarget[];
  readonly by: By;
}

export function createEraseScheduler(
  context: Context,
  kernel: KernelErase,
  runErase: (input: ScheduledEraseInput, caller: Speaker, signal: AbortSignal) => Promise<unknown>,
  verifyDependents: (targets: readonly ReviewedTarget[]) => Promise<unknown>,
) {
  const createdThisSession = new Set<PendingEraseKey>();
  const alarmKey = (ticket: PendingEraseKey) => "erase:" + ticket;

  const cancelTicket = async (ticket: PendingEraseKey, caller: Speaker): Promise<void> => {
    const row = context.own.get(pendingErases, ticket);
    if (!row) return;
    try {
      await caller.call(cancelErase, { ticket }, { expect: row.$.revision });
    } catch (error) {
      if (!(error instanceof Refusal && (error.code === "not-found" || error.code === "stale"))) throw error;
    }
  };

  const armTicket = (ticket: PendingEraseKey, eraseAt: string): void => {
    const due = Date.parse(eraseAt);
    if (!Number.isFinite(due) || due <= context.now()) {
      context.work.once("erase-due:" + ticket, "soon", caller => runDueTicket(ticket, caller));
      return;
    }
    context.work.at(eraseAt, alarmKey(ticket), caller => runDueTicket(ticket, caller));
  };

  const runDueTicket = async (ticket: PendingEraseKey, caller: Speaker): Promise<void> => {
    const row = context.own.get(pendingErases, ticket);
    if (!row) return;
    if ((!row.onNextStart || createdThisSession.has(ticket)) && Date.parse(row.eraseAt) > context.now()) {
      armTicket(ticket, row.eraseAt);
      return;
    }
    if (row.deleteActs.length && await kernel.wasUndone(row.deleteActs)) {
      await cancelTicket(ticket, caller);
      return;
    }
    for (const target of row.targets) {
      if (kernel.isErased(target.of, target.key)) {
        await cancelTicket(ticket, caller);
        return;
      }
      const current = await kernel.revisionOf(target.of, target.key);
      if (current !== target.revision) {
        await cancelTicket(ticket, caller);
        return;
      }
    }
    try {
      await runErase({
        scope: row.scope,
        targets: row.targets,
        by: { person: context.me },
      }, caller, context.signal);
      await cancelTicket(ticket, caller);
    } catch (error) {
      if (error instanceof Refusal && (error.code === "stale" || error.code === "erased" || error.code === "mixed-scope" || error.code === "not-allowed")) {
        await cancelTicket(ticket, caller);
        return;
      }
      throw error;
    }
  };

  kernel.onUndo(undoneAct => {
    for (const row of context.own.all(pendingErases)) {
      if (!row.deleteActs.includes(undoneAct)) continue;
      context.work.forget(alarmKey(row.ticket));
      createdThisSession.delete(row.ticket);
      context.work.once("erase-cancel-undo:" + row.ticket, "now", caller => cancelTicket(row.ticket, caller));
    }
  }, context.signal);

  const scheduleOperation: Write<Of<typeof scheduleErase.input>, Of<typeof scheduleErase.output>, never> = {
    async look(input, eye) {
      if (eye.by.agent || eye.by.person !== context.me) {
        throw new Refusal("not-allowed", eraseRefusals["not-allowed"]);
      }
      if (!input.targets.length) throw new Refusal("empty", eraseRefusals.empty);
      if (input.targets.length > eraseLimits.maxTargets) throw new Refusal("too-many", eraseRefusals["too-many"]);
      if (input.scope !== "private") throw new Refusal("mixed-scope", eraseRefusals["mixed-scope"]);
      const inspected = await kernel.inspect(
        input.targets.map(({ of, key }) => ({ of, key })),
        eye.by,
        eye.readPrivate(),
      );
      if (inspected.some(item => item.scope !== "private")) {
        throw new Refusal("mixed-scope", eraseRefusals["mixed-scope"]);
      }
      const seen = new Set<string>();
      for (let i = 0; i < input.targets.length; i++) {
        const target = input.targets[i]!;
        const current = inspected[i]!;
        const id = target.of + "/" + target.key;
        if (seen.has(id) || current.revision !== target.revision) {
          throw new Refusal("stale", eraseRefusals.stale);
        }
        seen.add(id);
      }
      if (input.deleteActs.length && await kernel.wasUndone(input.deleteActs)) {
        throw new Refusal("stale", eraseRefusals.stale);
      }
      await verifyDependents(input.targets);
      return { eraseAt: new Date(context.now() + input.delayMs).toISOString() };
    },
    do(tx, input, { eraseAt }) {
      if (tx.via !== "window") throw new Refusal("person-only", eraseRefusals["not-allowed"]);
      const ticket = tx.create(pendingErases, {
        scope: input.scope,
        targets: input.targets,
        deleteActs: input.deleteActs,
        eraseAt,
        onNextStart: input.onNextStart ?? false,
        label: input.label,
      });
      tx.onSaved(() => {
        createdThisSession.add(ticket);
        armTicket(ticket, eraseAt);
        context.emit(eraseStatusChanged, null);
      });
      return { ticket, eraseAt };
    },
  };

  const cancelOperation: Write<Of<typeof cancelErase.input>, void, never> = (tx, { ticket }) => {
    const row = tx.get(pendingErases, ticket);
    if (!row) throw new Refusal("not-found", eraseRefusals["not-found"]);
    tx.delete(pendingErases, ticket);
    tx.onSaved(() => {
      context.work.forget(alarmKey(ticket));
      createdThisSession.delete(ticket);
      context.emit(eraseStatusChanged, null);
    });
  };

  const alarms = (): void => {
    for (const row of context.own.all(pendingErases)) {
      if ((row.onNextStart && !createdThisSession.has(row.ticket)) || Date.parse(row.eraseAt) <= context.now()) {
        context.work.once("erase-due:" + row.ticket, "soon", caller => runDueTicket(row.ticket, caller));
      } else {
        armTicket(row.ticket, row.eraseAt);
      }
    }
    if (kernel.erasedTargets().size > 0) {
      context.work.once("erase-redact-retry", "soon", async () => {
        const res = await kernel.redactOwn(context.signal);
        if (res.rewrittenFiles || res.removedFiles) context.emit(eraseStatusChanged, null);
      });
    }
  };

  return {
    alarms,
    operations: {
      scheduleErase: scheduleOperation,
      cancelErase: cancelOperation,
    },
  };
}

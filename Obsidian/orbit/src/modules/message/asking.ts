import { requests, stopRequest, type RequestRow } from "../../contracts/agent.ts";
import { messages, messageWithdrawn, type MessageKey } from "../../contracts/message.ts";
import { Refusal, type Context } from "../../kernel/index.ts";

const workingOn = (row: RequestRow, message: MessageKey) => (row.state === "waiting" || row.state === "working") && row.on.includes(message);

export function activeRequestsFor(rows: Iterable<RequestRow>, message: MessageKey): readonly RequestRow[] {
  const out: RequestRow[] = [];
  for (const row of rows) if (workingOn(row, message)) out.push(row);
  return out;
}

export function followWithdrawnRequests(context: Context): void {
  let latest: readonly RequestRow[] = [];
  context.defer(context.live(requests, {}, rows => { latest = rows; }));
  context.defer(context.live(messages, {}, (_rows, change, caller) => {
    if (change.all) return;
    for (const message of change.went) {
      if (context.fate(messages, message) === "deleted") {
        context.emit(messageWithdrawn, { message }, caller);
      }
    }
  }));
  context.hear(messageWithdrawn, async ({ message }, caller) => {
    const stop = async ({ request, $: { revision } }: RequestRow, retry: boolean): Promise<void> => {
      try {
        await caller.call(stopRequest, { request }, { expect: revision });
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        if (error.code === "late") return;
        if (!retry || error.code !== "stale") throw error;
        const current = context.look(caller).get(requests, request);
        if (current && workingOn(current, message)) await stop(current, false);
      }
    };
    const stops = activeRequestsFor(latest, message).map(row => stop(row, true));
    const failures = (await Promise.allSettled(stops)).filter(stop => stop.status === "rejected");
    if (failures.length) throw new AggregateError(failures.map(stop => stop.reason), stopRequest.id);
  });
}

import { requests, stopRequest, type RequestRow } from "../../contracts/agent.ts";
import { messages, messageWithdrawn, type MessageKey } from "../../contracts/message.ts";
import type { Context } from "../../kernel/index.ts";

export function activeRequestsFor(rows: Iterable<RequestRow>, message: MessageKey): readonly RequestRow[] {
  const out: RequestRow[] = [];
  for (const req of rows) {
    if (req.state === "working" && req.on.includes(message)) {
      out.push(req);
    }
  }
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
    const stops = activeRequestsFor(latest, message).map(({ request }) => caller.call(stopRequest, { request }));
    const failures = (await Promise.allSettled(stops)).filter(stop => stop.status === "rejected");
    if (failures.length) throw new AggregateError(failures.map(stop => stop.reason), stopRequest.id);
  });
}

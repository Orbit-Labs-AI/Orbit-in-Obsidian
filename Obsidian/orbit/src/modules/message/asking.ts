import { requests, stopRequest, type RequestRow } from "../../contracts/agent.ts";
import { messageWithdrawn, type MessageKey } from "../../contracts/message.ts";
import type { Context } from "../../kernel/index.ts";

export function activeRequestsFor(rows: Iterable<RequestRow>, message: MessageKey): readonly RequestRow[] {
  const out: RequestRow[] = [];
  for (const req of rows) {
    if ((req.state === "queued" || req.state === "working") && req.on.includes(message)) {
      out.push(req);
    }
  }
  return out;
}

export function followWithdrawnRequests(context: Context): void {
  let latest: readonly RequestRow[] = [];
  context.defer(context.live(requests, {}, rows => { latest = rows; }));
  context.hear(messageWithdrawn, ({ message }) => {
    const targets = activeRequestsFor(latest, message);
    for (const req of targets) {
      void Promise.resolve(context.own.call(stopRequest, { request: req.request })).catch(() => {});
    }
  });
}

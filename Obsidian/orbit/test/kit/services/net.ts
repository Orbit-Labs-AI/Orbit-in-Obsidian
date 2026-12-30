import { createNetController, requestNow, type NetController } from "../../../src/platform/services/index.ts";
import type { NetAnswer, NetRequest, NetResponse } from "../../../src/contracts/services.ts";

export type FakeAnswer = (request: NetRequest, signal: AbortSignal) => Promise<NetResponse | NetAnswer>;

export interface FakeNet extends NetController {
  readonly requests: NetRequest[];
  setOnline(online: boolean): void;
  setHandler(handler: FakeAnswer): void;
}

export function createFakeNet(options: {
  readonly handler?: FakeAnswer;
  readonly streams?: boolean;
  readonly online?: boolean;
  readonly maxConcurrent?: number;
  readonly maxBytes?: number;
  readonly signal: AbortSignal;
}): FakeNet {
  const requests: NetRequest[] = [];
  let online = options.online ?? true;
  let handler: FakeAnswer = options.handler ?? (async () => ({
    status: 200,
    headers: { "content-type": "text/plain" },
    body: new TextEncoder().encode("ok"),
  }));
  const controller = createNetController({
    transport: async (opening, signal) => {
      const req = requestNow(opening);
      requests.push(req);
      const answer = await handler(req, signal);
      return "out" in answer ? answer : { status: answer.status, headers: answer.headers, out: (async function* () { yield answer.body; })() };
    },
    ...(options.streams !== undefined ? { streams: options.streams } : {}),
    isOnline: () => online,
    signal: options.signal,
    ...(options.maxConcurrent !== undefined ? { maxConcurrent: options.maxConcurrent } : {}),
    ...(options.maxBytes !== undefined ? { maxBytes: options.maxBytes } : {}),
  });
  return {
    service: controller.service,
    downloadModel: controller.downloadModel,
    openRelease: controller.openRelease,
    get stats() { return controller.stats; },
    get enabled() { return controller.enabled; },
    get switchedOff() { return controller.switchedOff; },
    setEnabled: controller.setEnabled,
    dispose: controller.dispose,
    requests,
    setOnline(value) { online = value; },
    setHandler(next) { handler = next; },
  };
}

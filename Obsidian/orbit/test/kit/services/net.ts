import {
  createNetController,
  type NetController,
  type NetRequest,
  type NetResponse,
  type NetTransport,
} from "../../../src/platform/services/index.ts";

export interface FakeNet extends NetController {
  readonly requests: NetRequest[];
  setOnline(online: boolean): void;
  setHandler(handler: NetTransport): void;
}

export function createFakeNet(options: {
  readonly handler?: NetTransport;
  readonly online?: boolean;
  readonly maxConcurrent?: number;
  readonly maxBytes?: number;
  readonly signal: AbortSignal;
}): FakeNet {
  const requests: NetRequest[] = [];
  let online = options.online ?? true;
  let handler: NetTransport = options.handler ?? (async () => ({
    status: 200,
    headers: { "content-type": "text/plain" },
    body: new TextEncoder().encode("ok"),
  }));
  const controller = createNetController({
    transport: async (req, signal): Promise<NetResponse> => {
      requests.push(req);
      return await handler(req, signal);
    },
    isOnline: () => online,
    signal: options.signal,
    ...(options.maxConcurrent !== undefined ? { maxConcurrent: options.maxConcurrent } : {}),
    ...(options.maxBytes !== undefined ? { maxBytes: options.maxBytes } : {}),
  });
  return {
    service: controller.service,
    get stats() { return controller.stats; },
    get enabled() { return controller.enabled; },
    setEnabled: controller.setEnabled,
    dispose: controller.dispose,
    requests,
    setOnline(value) { online = value; },
    setHandler(next) { handler = next; },
  };
}

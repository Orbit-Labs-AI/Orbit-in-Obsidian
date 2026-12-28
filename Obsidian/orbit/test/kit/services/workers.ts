import {
  createWorkersController,
  type RawWorker,
  type WorkersController,
} from "../../../src/platform/services/index.ts";

export type FakeWorkerBehavior = (api: {
  post(message: unknown): void;
  fail(message: string): void;
  onMessage(handler: (message: unknown) => void): void;
  onTerminate(handler: () => void): void;
}) => void;

export interface FakeWorkers extends WorkersController {
  readonly started: string[];
  readonly terminated: string[];
  register(id: string, behavior: FakeWorkerBehavior): void;
}

export function createFakeWorkers(options: {
  readonly signal: AbortSignal;
  readonly maxActive?: number;
}): FakeWorkers {
  const behaviors = new Map<string, FakeWorkerBehavior>();
  const started: string[] = [];
  const terminated: string[] = [];

  const create = (id: string): RawWorker => {
    const behavior = behaviors.get(id);
    if (!behavior) throw new Error(`Unknown worker: ${id}`);
    started.push(id);
    const listeners = new Map<string, Set<(event: any) => void>>();
    let msgHandler: ((message: unknown) => void) | undefined;
    let termHandler: (() => void) | undefined;
    let dead = false;

    const dispatch = (type: string, event: unknown) => {
      if (dead) return;
      for (const listener of [...(listeners.get(type) ?? [])]) listener(event);
    };

    behavior({
      post(message) {
        const data = structuredClone(message);
        queueMicrotask(() => dispatch("message", { data }));
      },
      fail(message) {
        queueMicrotask(() => dispatch("error", { message }));
      },
      onMessage(handler) {
        msgHandler = handler;
      },
      onTerminate(handler) {
        termHandler = handler;
      },
    });

    return {
      postMessage(message, transfer = []) {
        if (dead) return;
        const data = structuredClone(message, { transfer });
        queueMicrotask(() => {
          if (dead) return;
          try { msgHandler?.(data); }
          catch { dispatch("error", {}); }
        });
      },
      terminate() {
        if (dead) return;
        dead = true;
        terminated.push(id);
        termHandler?.();
      },
      addEventListener(type, listener) {
        let set = listeners.get(type);
        if (!set) listeners.set(type, set = new Set());
        set.add(listener);
      },
      removeEventListener(type, listener) {
        listeners.get(type)?.delete(listener);
      },
    };
  };

  const controller = createWorkersController({
    create,
    signal: options.signal,
    ...(options.maxActive !== undefined ? { maxActive: options.maxActive } : {}),
  });

  return {
    service: controller.service,
    get activeCount() { return controller.activeCount; },
    dispose: controller.dispose,
    started,
    terminated,
    register(id, behavior) { behaviors.set(id, behavior); },
  };
}

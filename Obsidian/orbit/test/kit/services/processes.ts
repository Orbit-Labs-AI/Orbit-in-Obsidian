import { manageProcesses, stoppedProcess } from "../../../src/platform/services/processes.ts";
import { type ProcessesController } from "../../../src/platform/services/index.ts";
import type { ProcessCommand, ProcessHandle, ProcessOpenCommand, ProcessResult, Processes } from "../../../src/contracts/services.ts";

export type FakeProcessRunHandler = (command: ProcessCommand, signal: AbortSignal) => Promise<ProcessResult>;
export type FakeProcessOpenHandler = (command: ProcessOpenCommand, signal: AbortSignal) => ProcessHandle;

export interface FakeProcesses extends ProcessesController {
  readonly calls: (ProcessCommand | ProcessOpenCommand)[];
  setRun(handler: FakeProcessRunHandler): void;
  setOpen(handler: FakeProcessOpenHandler): void;
}

export function createFakeProcesses(options: {
  readonly signal: AbortSignal;
  readonly maxConcurrent?: number;
  readonly maxOutputBytes?: number;
  readonly run?: FakeProcessRunHandler;
  readonly open?: FakeProcessOpenHandler;
}): FakeProcesses {
  const calls: (ProcessCommand | ProcessOpenCommand)[] = [];
  let runHandler: FakeProcessRunHandler = options.run ?? (async command => ({
    code: 0,
    out: new TextEncoder().encode([command.program, ...command.args].join(" ")),
    err: "",
  }));

  let openHandler = options.open;
  const managed = manageProcesses(options, {
    run(command, signal) {
      calls.push(command);
      return runHandler(command, signal);
    },
    open(command, signal, receive) {
      calls.push(command);
      if (openHandler) {
        const handle = openHandler(command, signal);
        const output = (async () => {
          for await (const chunk of handle.out) receive(chunk);
        })();
        return {
          write: data => handle.write(data),
          closeInput: () => handle.closeInput ? handle.closeInput() : Promise.resolve(),
          err: handle.err ?? Promise.resolve(""),
          ...(handle.errStream && { errStream: handle.errStream }),
          folder: handle.folder ?? Promise.resolve("/program/folder"),
          ended: Promise.all([handle.ended, output]).then(([code]) => code),
        };
      }
      const ended = Promise.withResolvers<number>();
      signal.addEventListener("abort", () => ended.reject(stoppedProcess()), { once: true });
      return {
        ended: ended.promise,
        err: Promise.resolve(""),
        async write(data) {
          if (signal.aborted) throw stoppedProcess();
          receive(typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data));
        },
        async closeInput() {
          if (signal.aborted) throw stoppedProcess();
          ended.resolve(0);
        },
      };
    },
  });
  return {
    service: managed.service,
    calls,
    get stats() { return managed.stats; },
    setRun(next) { runHandler = next; },
    setOpen(next) { openHandler = next; },
    dispose: managed.dispose,
  };
}

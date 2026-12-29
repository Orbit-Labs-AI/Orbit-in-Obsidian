import { offer, type Clock, type Module, type Orbit, type Service, type Setup, files } from "../../../src/kernel/index.ts";
import { createLeavingController, createPrivateFiles, createSignalBridge, type LeavingController, type SignalBridge } from "../../../src/platform/services/index.ts";
import { clipboard, net, printing, privateFiles, processes, saveAs, secrets, surroundings, workers, type Surroundings } from "../../../src/contracts/services.ts";
import { createFakeClipboard, createFakePrinting, createFakeSaveAs, type FakeClipboard, type FakePrinting, type FakeSaveAs } from "./capabilities.ts";
import { MemoryFiles } from "./files.ts";
import { createFakeNet, type FakeNet } from "./net.ts";
import { createFakeProcesses, type FakeProcesses } from "./processes.ts";
import { createFakeSecrets, type FakeSecrets } from "./secrets.ts";
import { createFakeSurroundings, type FakeSurroundings } from "./surroundings.ts";
import { createFakeWorkers, type FakeWorkers } from "./workers.ts";

export * from "./files.ts";
export * from "./surroundings.ts";
export * from "./themes.ts";
export * from "./net.ts";
export * from "./secrets.ts";
export * from "./processes.ts";
export * from "./workers.ts";
export * from "./capabilities.ts";

export type ServiceKey = "files" | "surroundings" | "net" | "secrets" | "processes" | "workers" | "clipboard" | "saveAs" | "printing" | "privateFiles";

export interface TestServicesKit {
  readonly bridge: SignalBridge;
  readonly modules: readonly Module[];
  readonly entries: readonly (readonly [Service, unknown])[];
  readonly files: MemoryFiles;
  readonly surroundings: FakeSurroundings;
  readonly net: FakeNet;
  readonly secrets: FakeSecrets;
  readonly processes: FakeProcesses;
  readonly workers: FakeWorkers;
  readonly leaving: LeavingController;
  readonly clipboard: FakeClipboard;
  readonly saveAs: FakeSaveAs;
  readonly printing: FakePrinting;
  setup(base: Setup): Setup;
  attach(orbit: Orbit): Promise<void>;
  dispose(): Promise<void>;
}

export function createTestServices(options: {
  readonly clock: Clock;
  readonly person?: string;
  readonly omit?: readonly ServiceKey[];
  readonly surroundings?: Partial<Surroundings>;
  readonly maxNetConcurrent?: number;
  readonly maxProcessConcurrent?: number;
  readonly maxWorkers?: number;
  readonly leavingBudgetMs?: number;
}): TestServicesKit {
  const omit = new Set<ServiceKey>(options.omit ?? []);
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const bridge = createSignalBridge();

  const memFiles = new MemoryFiles({
    clock: options.clock,
    emit: (sig, change) => { bridge.emit(sig, change); },
    signal,
    ...(options.person !== undefined ? { person: options.person } : {}),
  });

  const fakeSurroundings = createFakeSurroundings({
    ...(options.surroundings ? { initial: options.surroundings } : {}),
    emit: (sig, snap) => { bridge.emit(sig, snap); },
    signal,
  });

  const fakeNet = createFakeNet({
    signal,
    ...(options.maxNetConcurrent !== undefined ? { maxConcurrent: options.maxNetConcurrent } : {}),
  });

  const fakeSecrets = createFakeSecrets();
  const fakeProcesses = createFakeProcesses({
    signal,
    ...(options.maxProcessConcurrent !== undefined ? { maxConcurrent: options.maxProcessConcurrent } : {}),
  });
  const fakeWorkers = createFakeWorkers({
    signal,
    ...(options.maxWorkers !== undefined ? { maxActive: options.maxWorkers } : {}),
  });
  const fakeClipboard = createFakeClipboard();
  const fakeSaveAs = createFakeSaveAs();
  const fakePrinting = createFakePrinting();

  let attachedOrbit: Orbit | undefined;
  const leavingCtrl = createLeavingController({
    clock: options.clock,
    notify: () => attachedOrbit?.leaving(),
    drain: () => memFiles.settle(),
    onError: error => { attachedOrbit?.report("host.leaving", error); },
    signal,
    ...(options.leavingBudgetMs !== undefined ? { budgetMs: options.leavingBudgetMs } : {}),
  });

  const entries: (readonly [Service, unknown])[] = [];
  if (!omit.has("files")) entries.push(offer(files, memFiles.provider));
  if (!omit.has("surroundings")) entries.push(offer(surroundings, fakeSurroundings.service));
  if (!omit.has("net")) entries.push(offer(net, fakeNet.service));
  if (!omit.has("secrets")) entries.push(offer(secrets, fakeSecrets.service));
  if (!omit.has("processes")) entries.push(offer(processes, fakeProcesses.service));
  if (!omit.has("workers")) entries.push(offer(workers, fakeWorkers.service));
  if (!omit.has("clipboard")) entries.push(offer(clipboard, fakeClipboard.service));
  if (!omit.has("saveAs")) entries.push(offer(saveAs, fakeSaveAs.service));
  if (!omit.has("printing")) entries.push(offer(printing, fakePrinting.service));
  if (!omit.has("privateFiles")) entries.push(offer(privateFiles, createPrivateFiles(() => attachedOrbit?.store)));

  return {
    bridge,
    modules: [bridge.module],
    entries,
    files: memFiles,
    surroundings: fakeSurroundings,
    net: fakeNet,
    secrets: fakeSecrets,
    processes: fakeProcesses,
    workers: fakeWorkers,
    leaving: leavingCtrl,
    clipboard: fakeClipboard,
    saveAs: fakeSaveAs,
    printing: fakePrinting,
    setup(base) {
      return {
        ...base,
        services: [...entries, ...(base.services ?? [])],
      };
    },
    async attach(orbit) {
      attachedOrbit = orbit;
      await orbit.part(bridge.module.of.id).start();
    },
    async dispose() {
      attachedOrbit = undefined;
      lifetime.abort();
      fakeNet.dispose();
      fakeWorkers.dispose();
      leavingCtrl.dispose();
      await fakeProcesses.dispose();
    },
  };
}

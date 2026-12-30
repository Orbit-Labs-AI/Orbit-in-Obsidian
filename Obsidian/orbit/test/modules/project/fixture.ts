import type { ItemNow, Row, Step } from "../../../src/contracts/detail.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { maintainers, type Maintainers } from "../../../src/contracts/maintainers.ts";
import { projects, type ProjectKey } from "../../../src/contracts/project.ts";
import { createTask, type TaskKey } from "../../../src/contracts/task.ts";
import { contract, files, filesChanged, give, implement, offer, updateSettings, type FileChange, type Key, type Module, type Operation, type Options, type Orbit, type Stay } from "../../../src/kernel/index.ts";
import { Blank } from "../../../src/modules/detail/blank.ts";
import { Desk, type DeskPorts, type Shown } from "../../../src/modules/detail/desk.ts";
import type { Page } from "../../../src/modules/detail/page.ts";
import type { Screen } from "../../../src/modules/detail/screen.ts";
import { PageView } from "../../../src/modules/detail/view.ts";
import { modules } from "../../../src/modules/index.ts";
import { Life } from "../../../src/ui/life.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { VaultFiles } from "../document/harness.ts";

type Told = Parameters<DeskPorts["tell"]>[0];

export async function open({ team = false, person = "ada", world = new World(5), notes = {}, verified, without = [] }: { readonly verified?: ReadonlySet<string>; readonly team?: boolean; readonly person?: string; readonly world?: World; readonly notes?: Readonly<Record<string, number>>; readonly without?: readonly string[] } = {}) {
  let emit: (change: FileChange) => void = () => {};
  const vault = new VaultFiles(() => world.now, change => emit(change));
  for (const [path, changed] of Object.entries(notes)) if (path.endsWith("/")) vault.seedFolder(path.slice(0, -1)); else vault.seed(path, "", changed);
  const of = contract({ id: "test-vault", name: { zh: "测试仓库", en: "Test vault" }, fixed: true,
    gives: [give(maintainers, { id: "test-vault.roles", feature: "guard.maintainer-chain", order: -1, data: {} })],
  });
  const signals: Module = { of, load: async () => ({ default: implement(of, context => {
    emit = change => { if (!context.signal.aborted) context.emit(filesChanged, change); };
    const roles: Maintainers = {
      maintains: who => verified?.has(who) ?? null, maintained: () => null,
      people: () => [...verified ?? []], administrator: () => null, watch: () => () => {},
    };
    return { gives: { "test-vault.roles": roles } };
  }) }) };
  const loaded = modules.filter(({ of }) => !without.includes(of.id));
  const device = new Device(world, [...loaded, signals], person), setup = device.setup.bind(device);
  device.setup = () => { const one = setup(); return { ...one, ...team && { workspace: { kind: "team", name: "Press" } }, services: [...one.services ?? [], offer(files, vault.service)] }; };
  const orbit: Orbit = await device.open(), end = new AbortController(), { me } = orbit;
  for (const { of } of [...loaded.filter(({ of }) => of.id === "access"), signals]) await world.finish(orbit.part(of.id).start());
  for (const name of ["document", "project", "task", "decision", "detail", "board"].filter(name => loaded.some(({ of }) => of.id === name))) await world.finish(orbit.part(name).start());
  if (team && !me.setting(privateFolder)) {
    orbit.setRole("maintainer");
    await world.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private" } }, { press: orbit.press() }));
    orbit.setRole(null);
  }
  const told: Told[] = [], errors: unknown[] = [], calls: string[] = [], reads = new Map<string, number>();
  const during = (signal: AbortSignal): Stay => {
    const one = orbit.stay(me, signal);
    const all: Stay["all"] = of => { reads.set(of.id, (reads.get(of.id) ?? 0) + 1); return one.all(of); };
    return Object.create(one, { all: { value: all }, call: { value: (of: Operation, ...more: unknown[]) => { calls.push(of.id); return (one.call as (...all: unknown[]) => unknown)(of, ...more); } } }) as Stay;
  };
  const desk: Desk = new Desk({
    stay: during(end.signal), during: signal => during(AbortSignal.any([end.signal, signal])), pressed: () => orbit.press(), tell: note => { told.push(note); }, report: error => { errors.push(error); },
    say: () => {}, wait: (ms, run) => world.later(ms, run), random: () => String(world.below(1e9)),
  }, { leaves: async () => true, show: () => {}, close: () => { void desk.closed(desk.top!); }, back: () => { void desk.closed(desk.top!); } });
  const call = <I, O>(operation: Operation<I, O>, input: NoInfer<I>, options: Options = {}) => world.finish(me.call(operation, input, { press: orbit.press(), ...options }));
  const task = async (title: string, more: object = {}) => (await call(createTask, { title, ...more } as never)).out.tasks[0]! as TaskKey;
  const show = async (item: Key) => { await world.finish(desk.open({ item })); await world.run(); return desk.top as Page; };
  /** What `project.connect` stores, as another device wrote it. */
  const folders = async (project: ProjectKey, ...paths: readonly string[]) => {
    await world.finish(orbit.store.commit({ by: { person }, via: "window", op: "project.connect", do: [orbit.store.table(projects).change(project, Object.fromEntries(paths.map((path, at) => [`folders/f${at}`, path])))] }));
    await world.run();
  };
  return { world, device, orbit, vault, me, desk, told, errors, calls, reads, call, task, show, folders, blank: () => desk.top as Blank };
}
export type Here = Awaited<ReturnType<typeof open>>;

export async function meet(...all: readonly Here[]) {
  const { world } = all[0]!, hub = new Hub(world);
  for (let turn = 0; turn < 2; turn++) for (const { device } of all) { await world.finish(hub.meet(device, "git")); await world.run(); }
}

type Living = Extract<ItemNow, { readonly fate: "here" }>;
export const now = (page: Page) => page.now.peek() as Living;
export const step = (page: Page, id: string): Step => now(page).steps.find(one => one.id === id)!;
export const rows = (page: Page, part: string): readonly Row[] => page.rows[part]?.peek() ?? [];
export const says = (page: Page, part: string) => page.says[part]?.peek()?.en;
export const viewOf = ({ desk }: Here, page: Page) => new PageView({ desk, ui: { lines: () => [] }, say: (words: readonly string[]) => words[1] } as unknown as Screen, page, new Life({ report: (error: unknown) => { throw error; } } as never));
export type { Shown };

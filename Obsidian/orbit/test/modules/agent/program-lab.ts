import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { isActive, requests } from "../../../src/contracts/agent.ts";
import { answers } from "../../../src/contracts/answer.ts";
import { privacy } from "../../../src/contracts/context.ts";
import { connectProgram, listPrograms, programPaths, scanPrograms, type ProgramKind } from "../../../src/contracts/crew.ts";
import { transferGuard, type Guard as Transfers } from "../../../src/contracts/guard.ts";
import type { NewRequest } from "../../../src/contracts/mention.ts";
import { processes } from "../../../src/contracts/services.ts";
import { contract, give, implement, offer, Refusal, updateSettings, type Guard, type Module } from "../../../src/kernel/index.ts";
import { folderFor, piOwner } from "../../../src/modules/agent/pi-profile.ts";
import { createDesktopProcesses } from "../../../src/platform/desktop/processes.ts";
import { DeviceAccess } from "../../../src/platform/services/access.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { aboutLine, NOTE, NOW, parts, type Harbour } from "../alphaino/harbour.ts";
import { Lab } from "../alphaino/lab.ts";

const standIns: Readonly<Partial<Record<ProgramKind, string>>> = { agy: "fake-acp", pi: "fake-rpc" };
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
export const isAlive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** A rule of the module `access` that a test turns on when it needs one. */
export class Rules {
  denies: (asked: Parameters<Guard["may"]>[0]) => boolean = () => false;
  readonly part: Module;
  constructor() {
    const of = contract({ id: "access", guards: true });
    this.part = { of, load: async () => ({ default: implement(of, () => ({ guard: { may: asked => this.denies(asked) ? { yes: false, code: "not-allowed", says: { zh: "规则不允许", en: "A rule forbids it" } } : { yes: true }, sees: () => true } })) }) };
  }
}
export const SECRET = "Private/Offers.md";
const hides = contract({ id: "hides", gives: [give(privacy, { id: "hides.privacy", feature: "context.privacy", data: {} })] });
export const secrets: Module = { of: hides, load: async () => ({ default: implement(hides, () => ({ gives: { "hides.privacy": { classify: (_, path) => path === SECRET ? "private" : "shared" } } })) }) };

/** Says of every note in a team that its members share it. */
const guards = contract({ id: "guard", points: [transferGuard], gives: [give(transferGuard, { id: "guard.shares", feature: "guard.private-folder", data: null })] });
const never = (): never => { throw new Error("Nothing is carried in this test"); };
const shares: Module = { of: guards, load: async () => ({ default: implement(guards, () => ({ gives: { "guard.shares": {
  generation: 1, limit: 0, excluded: () => false, beforeWrite: async () => {}, privacy: () => "shared", ignoresChanged: () => {}, delivered: () => {}, going: never, coming: never,
} satisfies Transfers } })) }) };

interface Seen { readonly kind: ProgramKind; readonly checked?: readonly string[]; readonly pid?: number; readonly args?: readonly string[]; readonly cwd?: string; readonly beside?: readonly string[]; readonly env?: readonly string[]; readonly input?: string }
export type Desk = Harbour & {
  readonly dir: string;
  readonly programs: ReturnType<typeof createDesktopProcesses>;
  real<T>(work: PromiseLike<T>, ms?: number): Promise<T>;
  /** Puts the stand-in under the name of a program and enters its place, as somebody does in the settings. */
  install(...kinds: ProgramKind[]): Promise<void>;
  places(...entries: string[]): Promise<void>;
  /** What the next program does instead of answering. */
  acts(act: string, answer?: string): void;
  check(): Promise<void>;
  connect(...kinds: ProgramKind[]): Promise<void>;
  about(kind: ProgramKind): Promise<NonNullable<Awaited<ReturnType<Desk["listed"]>>[number]>>;
  listed(): Promise<readonly import("../../../src/contracts/crew.ts").ProgramSummary[]>;
  ask(kind: ProgramKind, key: string, more?: Partial<Pick<NewRequest["ask"], "about" | "asker">> & { readonly wish?: { readonly model: string | null; readonly thinking: string | null } }): Promise<NewRequest>;
  sends(request: NewRequest): Promise<unknown>;
  over(request: NewRequest, ms?: number): Promise<readonly [state: string | undefined, why: string | null]>;
  answer(request: NewRequest): { readonly state: string; readonly why: string | null; readonly text: string; readonly whole: boolean } | null;
  readonly note: string;
  /** Everything the stand-ins have seen, and how often one was started for an answer. */
  seen(): readonly Seen[];
  starts(): number;
};

/** A computer with real child processes behind the real admission of the host. Nothing here reaches a network. */
export async function desk(t: TestContext, { more = [], onComputer = true, isTeam = false }: { readonly more?: readonly Module[]; readonly onComputer?: boolean; readonly isTeam?: boolean } = {}): Promise<Desk> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "orbit-crew-"))), life = new AbortController();
  const programs = createDesktopProcesses({ signal: life.signal, maxConcurrent: 4, home: dir }), access = new DeviceAccess(), notes = new MemoryPages();
  notes.files.set(NOTE, NOW);
  const lab = new Lab({ notes, more: [...parts, ...more, ...isTeam ? [shares] : []] }), setup = lab.device.setup;
  lab.device.setup = () => { const base = setup.call(lab.device); return { ...base, ...isTeam && { workspace: { kind: "team", name: "Harbour" } as const }, services: [...base.services!, ...onComputer ? [offer(processes, access.processes(programs.service))] : []] }; };
  await lab.open();
  access.attach(lab.orbit);
  t.after(async () => { await lab.device.close(); life.abort(); await programs.dispose(); rmSync(dir, { recursive: true, force: true }); });
  const press = () => ({ press: lab.orbit.press() });
  const it: Desk = Object.assign(lab, {
    notes, dir, programs,
    async real<T>(work: PromiseLike<T>, ms = 8_000): Promise<T> {
      let out: { value: T } | { error: unknown } | undefined;
      work.then(value => { out = { value }; }, (error: unknown) => { out = { error }; });
      for (const end = Date.now() + ms; !out && Date.now() < end;) { await lab.world.run(lab.world.now + 5); await wait(3); }
      if (!out) throw new Error("not in time");
      if ("error" in out) throw out.error;
      return out.value;
    },
    /** Opens the device again, as after a restart; the admission of the host follows the new one. */
    async again() { await Lab.prototype.again.call(lab); access.attach(lab.orbit); },
    async places(...entries: string[]) { await it.real(lab.orbit.me.call(updateSettings, { for: "device", set: { [programPaths.id]: entries } }, press())); },
    async install(...kinds: ProgramKind[]) {
      for (const kind of kinds) copyFileSync(join(import.meta.dirname, `fixtures/${standIns[kind] ?? "program"}.mjs`), join(dir, `${kind}.mjs`));
      if (kinds.includes("pi")) {
        const folder = folderFor(piOwner({ device: lab.orbit.store.device, me: lab.orbit.person }), { slot: 0, plans: [], ready: true });
        mkdirSync(join(dir, folder.slice(2)), { recursive: true });
      }
      await it.places(...kinds.map(kind => join(dir, `${kind}.mjs`)));
    },
    acts(act: string, answer = "") { writeFileSync(join(dir, "act"), act); writeFileSync(join(dir, "answer"), answer); },
    async check() { await it.real(lab.orbit.me.call(scanPrograms, {}, press())); },
    async listed() { return (await it.real(lab.orbit.me.call(listPrograms, {}))).out.programs; },
    async about(kind: ProgramKind) { return (await it.listed()).find(one => one.kind === kind)!; },
    async connect(...kinds: ProgramKind[]) {
      for (const kind of kinds) await it.real(lab.orbit.me.call(connectProgram, { kind, notice: (await it.about(kind)).notice.id }, press()));
    },
    async ask(kind: ProgramKind, key: string, { wish = null, ...ask } = {}) {
      const { request: { ask: { about } } } = await aboutLine(lab as Harbour, key);
      return lab.request({ key, answer: "below", about, ...ask, to: [{ agent: { person: "ada", agent: kind }, wish }] });
    },
    async sends(request: NewRequest) {
      const offered = await it.real(lab.port().offer(request));
      return "cannot" in offered ? offered : await it.real(lab.port().create(request, offered.seal));
    },
    async over(request: NewRequest, ms = 8_000) {
      const row = () => lab.orbit.me.get(requests, request.ask.request);
      for (const end = Date.now() + ms; isActive(row()?.state ?? "waiting") && Date.now() < end;) { await lab.world.run(lab.world.now + 5); await wait(3); }
      await lab.pass(50);
      return [row()?.state, row()?.why ?? null] as const;
    },
    answer({ ask }: NewRequest) { const row = lab.orbit.me.get(answers, ask.request); return row ? { state: row.state, why: row.why ?? null, text: row.text, whole: row.whole } : null; },
    seen(): readonly Seen[] { return existsSync(join(dir, "seen")) ? readFileSync(join(dir, "seen"), "utf8").trim().split("\n").map(line => JSON.parse(line) as Seen) : []; },
    starts: () => it.seen().filter(one => one.pid !== undefined).length,
  }) as unknown as Desk;
  Object.defineProperty(it, "note", { get: () => notes.files.get(NOTE)! });
  return it;
}

export const refusedAs = (code: string) => (error: unknown): boolean => error instanceof Refusal && error.code === code;
export async function ready(t: TestContext, options?: Parameters<typeof desk>[1]): Promise<Desk> {
  const at = await desk(t, options);
  await at.install("claude", "codex");
  await at.check();
  await at.connect("claude", "codex");
  return at;
}
/** The process of the last program that has taken its question. */
export async function begun(at: Desk): Promise<number> {
  for (const end = Date.now() + 5_000; !at.seen().some(one => one.input !== undefined) && Date.now() < end;) await at.real(Promise.resolve());
  return at.seen().findLast(one => one.pid !== undefined)!.pid!;
}
export async function gone(pid: number): Promise<boolean> {
  for (const end = Date.now() + 3_000; isAlive(pid) && Date.now() < end;) await wait(10);
  return !isAlive(pid);
}

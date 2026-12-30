import { createPublicKey, generateKeyPairSync, sign as edSign, verify as edVerify, type KeyObject } from "node:crypto";
import type { ItemNow, Row, Step } from "../../../src/contracts/detail.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { guardGit, type GuardGit } from "../../../src/contracts/guard-team.ts";
import { identityReads, trustDevice, type IdentityReads } from "../../../src/contracts/identity.ts";
import { maintainers, type Maintainers } from "../../../src/contracts/maintainers.ts";
import { projects, type ProjectKey } from "../../../src/contracts/project.ts";
import { createTask, type TaskKey } from "../../../src/contracts/task.ts";
import { contract, files, filesChanged, give, implement, offer, updateSettings, type FileChange, type Key, type Keys, type Module, type Operation, type Options, type Orbit, type Stay } from "../../../src/kernel/index.ts";
import { Blank } from "../../../src/modules/detail/blank.ts";
import { Desk, type DeskPorts, type Shown } from "../../../src/modules/detail/desk.ts";
import type { Page } from "../../../src/modules/detail/page.ts";
import type { Screen } from "../../../src/modules/detail/screen.ts";
import { PageView } from "../../../src/modules/detail/view.ts";
import { modules } from "../../../src/modules/index.ts";
import { random as hexRandom, type ThisDevice } from "../../../src/platform/host/device.ts";
import { deviceServices } from "../../../src/platform/host/kernel.ts";
import { Life } from "../../../src/ui/life.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { VaultFiles } from "../document/harness.ts";

type Told = Parameters<DeskPorts["tell"]>[0];

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function unsignedHost(): ThisDevice {
  const id = hexRandom(32);
  return {
    id,
    key: null,
    async sign() { throw new Error("This device cannot sign"); },
    async renew() { throw new Error("This device cannot renew"); },
  };
}

function signedHost(person: string): { readonly host: ThisDevice; readonly keys: Keys } {
  const id = hexRandom(32);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const key = publicKey.export({ type: "spki", format: "der" }).subarray(-32).toString("base64url");
  const host: ThisDevice = {
    id,
    key,
    async sign(purpose, line) {
      const signature = edSign(null, Buffer.from(`orbit/${purpose}/1\n${line}`), privateKey).toString("base64url");
      return { line, key, signature };
    },
    async renew() { throw new Error("Not supported in project fixture"); },
  };
  const prefix = "orbit/log/1\n";
  const cache = new Map<string, KeyObject>();
  const keyFor = (seal: string): KeyObject => {
    let pub = cache.get(seal);
    if (!pub) {
      pub = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(seal, "base64url")]), format: "der", type: "spki" });
      cache.set(seal, pub);
    }
    return pub;
  };
  const verifySig = (text: string, seal: string, sig: string): boolean => {
    if (!/^[\w-]{43}$/.test(seal) || !/^[\w-]{86}$/.test(sig)) return false;
    try { return edVerify(null, Buffer.from(text), keyFor(seal), Buffer.from(sig, "base64url")); } catch { return false; }
  };
  const keys: Keys = {
    id: key,
    async authentic(text, { seal, sig }) {
      return text.startsWith(prefix) && verifySig(text, seal, sig);
    },
    async sign(text) {
      if (!text.startsWith(prefix)) throw new Error("Wrong log signing context");
      return edSign(null, Buffer.from(text), privateKey).toString("base64url");
    },
    async check(text, { seal, sig }, act, vouches) {
      if (seal === key ? act.device !== id || act.by.person !== person : !vouches?.(seal, act.device, act.by.person)) return false;
      return verifySig(text, seal, sig);
    },
  };
  return { host, keys };
}

export async function open({ team = false, person = "ada", world = new World(5), notes = {}, verified, unsigned = false, without = [] }: { readonly verified?: ReadonlySet<string>; readonly team?: boolean; readonly person?: string; readonly world?: World; readonly notes?: Readonly<Record<string, number>>; readonly unsigned?: boolean; readonly without?: readonly string[] } = {}) {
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
  const signed = team ? (unsigned ? { host: unsignedHost(), keys: undefined } : signedHost(person)) : undefined;
  const host = signed?.host, keys = signed?.keys;
  const teamMaintainers = [...new Set([...verified ?? [], person])];
  const git: GuardGit = {
    replayMaintainers: async () => ({ verified: true, genesis: "g0", maintainers: teamMaintainers, diverged: false, terms: [] }),
    signerStatus: async () => ({ state: "off", required: false, pinned: null, candidates: [], untrustedKeys: [], signing: { key: "", unavailable: true, retryAt: null } }),
    verifyTeamFile: async path => ({ path, trusted: true, unverifiable: false, reason: "ok", author: person, headBlob: "b0" }),
    syncPreCommitHook: async () => ({ status: "skipped" }),
    checkBinaryAttributes: async () => [],
    sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
  };
  const loaded = modules.filter(({ of }) => !without.includes(of.id));
  const device = new Device(world, [...loaded, signals], person, host ? { device: { id: host.id, ...(unsigned && { key: null }) }, ...(keys && { keys }) } : {}), setup = device.setup.bind(device);
  device.setup = () => {
    const one = setup();
    return {
      ...one,
      ...team && { workspace: { kind: "team", name: "Press" } },
      services: [
        ...one.services ?? [],
        ...host ? deviceServices(host, { name: person, form: "computer", called: person }) : [],
        ...team ? [offer(guardGit, git)] : [],
        offer(files, vault.service),
      ],
    };
  };
  const orbit: Orbit = await device.open(), end = new AbortController(), { me } = orbit;
  let idApi: IdentityReads | undefined;
  me.items(identityReads, ([item]) => { if (item?.code) idApi = item.code; });
  for (const { of } of [...loaded.filter(({ of }) => of.id === "access"), signals]) await world.finish(orbit.part(of.id).start());
  for (const name of ["document", "project", "task", "decision", "detail", "board"].filter(name => loaded.some(({ of }) => of.id === name))) await world.finish(orbit.part(name).start());
  if (team) {
    await world.finish(orbit.part("identity").start());
    await world.finish(orbit.still());
    await world.run();
  }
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
  const trusted = new Set<string>();
  return { world, device, orbit, vault, me, desk, told, errors, calls, reads, call, task, show, folders, blank: () => desk.top as Blank, team, person, host, keys, trusted, identity: () => idApi };
}
export type Here = Awaited<ReturnType<typeof open>>;

export async function sync(...all: readonly Here[]) {
  const { world } = all[0]!, hub = new Hub(world);
  for (let turn = 0; turn < 2; turn++) for (const one of all) { await world.finish(hub.meet(one.device, "git")); await world.finish(one.orbit.still()); await world.run(); }
}

export async function trust(from: Here, who: Here) {
  const key = who.host?.key;
  if (!key || from.trusted.has(key)) return;
  await from.call(trustDevice, { key, ...(who.person !== from.person ? { person: who.person } : {}) });
  from.trusted.add(key);
  await from.world.finish(from.orbit.still());
  await from.world.run();
}

export async function meet(...all: readonly Here[]) {
  await sync(...all);
  let changed = false;
  for (const a of all) for (const b of all) {
    if (a !== b && a.team && b.host?.key && !a.trusted.has(b.host.key)) {
      await trust(a, b);
      changed = true;
    }
  }
  if (changed) for (const one of all) { await one.world.finish(one.orbit.still()); await one.world.run(); }
}

type Living = Extract<ItemNow, { readonly fate: "here" }>;
export const now = (page: Page) => page.now.peek() as Living;
export const step = (page: Page, id: string): Step => now(page).steps.find(one => one.id === id)!;
export const rows = (page: Page, part: string): readonly Row[] => page.rows[part]?.peek() ?? [];
export const says = (page: Page, part: string) => page.says[part]?.peek()?.en;
export const viewOf = ({ desk }: Here, page: Page) => new PageView({ desk, ui: { lines: () => [] }, say: (words: readonly string[]) => words[1] } as unknown as Screen, page, new Life({ report: (error: unknown) => { throw error; } } as never));
export type { Shown };

import { commentModule } from "../../../../src/contracts/comment.ts";
import { detailModule, listChanges, openItem, openNew } from "../../../../src/contracts/detail.ts";
import { editorModule, fields, type FieldsService } from "../../../../src/contracts/editor.ts";
import { createProject, projectModule } from "../../../../src/contracts/project.ts";
import { anchorModule } from "../../../../src/contracts/anchor.ts";
import { createTask, submitTask, taskModule, tasks, updateTask, type TaskKey } from "../../../../src/contracts/task.ts";
import { contract, files, give, implement, offer, Orbit, type Disk, type Host as Kernel, type Module } from "../../../../src/kernel/index.ts";
import { screens, state, type Host } from "../../../../src/ui/index.ts";
import { pageHost } from "../../../ui/gallery/host.ts";
import themes from "../../../ui/host/themes.json" with { type: "json" };
import { identityReads, openIdentity, type IdentityReads, type ProofState, type RecordProof, type Wrote } from "../../../../src/contracts/identity.ts";
import { proofStandIn, type ProofStandInAnswer } from "../../../../src/shared/record-proof.ts";
import { kept, room, standIn } from "./fields.ts";
import { rights } from "./rights.ts";

export const modules: readonly Module[] = [
  { of: projectModule, load: () => import("../../../../src/modules/project/index.ts") }, { of: anchorModule, load: () => import("../../../../src/modules/anchor/index.ts") }, { of: taskModule, load: () => import("../../../../src/modules/task/index.ts") }, { of: detailModule, load: () => import("../../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../../src/modules/editor/index.ts") },
];
export function memory(): Disk {
  const files = new Map<string, string>();
  return {
    async list(folder) { return [...files.keys()].filter(name => name.startsWith(folder)).sort(); }, async read(path) { return files.get(path); }, async write(path, text) { files.set(path, text); }, async flush() {},
    async rename(from, to) { files.set(to, files.get(from)!); files.delete(from); }, async remove(path) { files.delete(path); }, watch() {},
  };
}
export const kernel = (): Kernel => ({
  disk: memory(), local: memory(),
  clock: { now: () => Date.now(), wait: (ms, signal) => new Promise(done => { const id = setTimeout(done, ms); signal.addEventListener("abort", () => { clearTimeout(id); done(); }, { once: true }); }), woke() {}, frame: () => new Promise(done => requestAnimationFrame(() => done())), idle: () => new Promise(done => setTimeout(done, 1)) },
  random: length => Array.from(crypto.getRandomValues(new Uint8Array(length)), one => "abcdefghijklmnopqrstuvwxyz0123456789"[one % 36]).join(""),
  hash: async text => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), one => one.toString(16).padStart(2, "0")).join(""),
});

export function wear(name: string, size: string) {
  document.body.className = `theme-${name.endsWith("-dark") ? "dark" : "light"} mod-macos`;
  document.body.style.cssText = Object.entries((themes as Record<string, Record<string, string>>)[name] ?? {}).map(([key, value]) => `${key}:${value}`).join(";");
  document.body.style.setProperty("--font-text-size", `${size}px`);
}

function proofIdentity(me: string, names: ReadonlyMap<string, string>, proof: (wrote: Wrote) => RecordProof, inspected: string[]): Module {
  const of = contract({ id: "identity", name: { zh: "身份", en: "Identity" }, points: [identityReads], gives: [give(identityReads, { id: "identity.reads", feature: "identity.me", data: {} })], operations: { openIdentity } });
  const byline: IdentityReads["byline"] = ({ by }) => {
    const person = by?.person ?? null, you = person === me && !by?.agent;
    return { you, name: person === me ? "" : names.get(person ?? "") ?? "", person, agent: by?.agent ? { name: names.get(by.agent.id) ?? "", model: null, mine: person === me } : null, sure: "known" };
  };
  const open = (input: { readonly source?: string | null | undefined } | undefined) => { inspected.push(input?.source ?? ""); };
  return { of, load: async () => ({ default: implement(of, () => ({ gives: { "identity.reads": { author: (input: Wrote) => input.by?.person ?? null, byline, mine: () => [me], localAgents: () => [], proof } as unknown as IdentityReads }, operations: { openIdentity: open as never } })) }) };
}

export async function start() {
  const asked = new URLSearchParams(location.search), around = pageHost((asked.get("lang") ?? "zh") as "zh" | "en"), host: Host = around.host, team = asked.get("team") !== null;
  wear(asked.get("theme") ?? "orbit-light", asked.get("size") ?? "16");
  let orbit!: Orbit, proofFn: (wrote: Wrote) => RecordProof = proofStandIn("proven");
  const inspected: string[] = [];
  const writing = ((life: Parameters<typeof standIn>[0]) => standIn(life, host.home)) as unknown as FieldsService;
  const guard = rights();
  orbit = await Orbit.open(kernel(), [...modules, ...asked.has("comments") ? [{ of: commentModule, load: () => import("../../../../src/modules/comment/wire.ts") }] : [], proofIdentity("ada", new Map([["bob", "Bob Chen"]]), wrote => proofFn(wrote), inspected), ...asked.has("rights") ? [guard.module] : []], {
    person: "ada", language: around.host.language.value, workspace: { kind: team ? "team" : "solo", name: "Spring guide" },
    services: [offer(screens, { host, here: host.home, note: state(null), notes: { picked: () => null, cursor: () => null, text: async () => null, show: async () => "shown" as const }, open: async () => {}, lines: () => [], stay: signal => orbit.stay(orbit.me, signal), again: () => {}, pressed: event => (event as Event | undefined)?.isTrusted ? orbit.press() : undefined }), offer(fields, writing), offer(files, { all: () => [], get: () => undefined, read: async () => "", bytes: async () => new Uint8Array(), write: async () => false, move: async () => false, trash: async () => {} })],
  });
  await orbit.caughtUp();
  const { me } = orbit;
  const make = async (input: object): Promise<TaskKey[]> => [...(await me.call(createTask, input as never)).out.tasks];
  const project = async (name: string) => (await me.call(createProject, { name })).out.project;
  const bench = {
    hide: (key: TaskKey) => { guard.hidden.add(key); orbit.rightsChanged(); },
    orbit, me, all: () => [...me.all(tasks)].map(row => row.key), make, project, wear, host, kept, room, errors: around.errors, waiting: around.waiting, speak: around.speak, tasks, inspected,
    setProof: (answer: ProofStandInAnswer | Readonly<Record<string, ProofStandInAnswer>> | ((wrote: Wrote) => ProofStandInAnswer | undefined), fallback: ProofState = "proven") => { proofFn = proofStandIn(answer, fallback); },
    acts: (key: TaskKey) => { const row = me.get(tasks, key); return row ? [row.$.made.act, row.$.last.act] : []; },
    changes: (key: TaskKey) => me.call(listChanges, { item: key } as never).then(done => done.out.changes),
    open: (item: string, among?: string[], at?: string) => me.call(openItem, { item, ...(among && { among }), ...(at && { at }) } as never).then(done => done.out), openNew: (values = {}) => me.call(openNew, { by: createTask.id, with: values } as never).then(done => done.out),
    change: (key: TaskKey, set: object) => me.call(updateTask, { tasks: [key], set } as never).then(() => null), submit: (key: TaskKey, report?: string) => me.call(submitTask, { tasks: [key], ...report && { report } }).then(() => null), get: (key: TaskKey) => { const row = me.get(tasks, key); return row && { title: row.title, status: row.status, due: row.due, estimate: row.estimate, tags: row.tags, priority: row.priority, parent: row.parent, assignees: row.assignees, acceptor: row.acceptor }; },
  };
  Object.assign(window, { detail: bench });
  return bench;
}
export type Bench = Awaited<ReturnType<typeof start>>;

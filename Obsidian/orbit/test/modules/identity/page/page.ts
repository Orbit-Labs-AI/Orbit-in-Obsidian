import {
  confirmDevice, createMember, identityModule, identityReads, identitySeed, join, linkRecords, listDevices, removeDevice, renewDevice, thisDevice, trustDevice, updateAgent, updateMember,
} from "../../../../src/contracts/identity.ts";
import { offer, Orbit, views, type Disk, type Draw, type Operation } from "../../../../src/kernel/index.ts";
import { device, logKeys, person, type ThisDevice } from "../../../../src/platform/host/device.ts";
import { projection } from "../../../../src/platform/host/storage.ts";
import { screens, state, type Host } from "../../../../src/ui/index.ts";
import { retry } from "../../../../src/ui/shell/absence.ts";
import { pageHost } from "../../../ui/gallery/host.ts";
import themes from "../../../ui/host/themes.json" with { type: "json" };

type Changed = Parameters<Disk["watch"]>[0];
function memory() {
  const files = new Map<string, string>();
  let changed: Changed | undefined, hold: (() => Promise<void>) | undefined;
  const disk: Disk = {
    async list(folder) { return [...files.keys()].filter(name => name.startsWith(folder)).sort(); }, async read(path) { return files.get(path); }, async flush() {},
    async write(path, text) { await hold?.(); files.set(path, text); },
    async rename(from, to) { files.set(to, files.get(from)!); files.delete(from); }, async remove(path) { files.delete(path); }, watch(heard) { changed = heard; },
  };
  return { files, disk, tell() { (changed as (() => void) | undefined)?.(); }, set onWrite(next: typeof hold) { hold = next; } };
}
const inTeam = new URLSearchParams(location.search).has("team");
const pause = (ms = 4) => new Promise<void>(done => { setTimeout(done, ms); });

class Dev {
  readonly name: string;
  readonly form: "computer" | "phone" | "tablet";
  readonly language: "zh" | "en";
  readonly secrets = projection();
  readonly vault = memory();
  readonly local = memory();
  readonly services: readonly ReturnType<typeof offer>[];
  key!: ThisDevice;
  orbit!: Orbit;
  constructor(name: string, language: "zh" | "en", services: Dev["services"] = []) {
    this.name = name;
    this.language = language;
    this.services = services;
    this.form = name === "iPad" ? "tablet" : name === "iPhone" ? "phone" : "computer";
  }
  async open(renewOnCopy = false): Promise<this> {
    this.key = await device(this.secrets) as ThisDevice;
    const opened = this.key.key;
    const { id } = await person(this.secrets, undefined, this.language), keys = logKeys(this.key, id);
    this.orbit = await Orbit.open({
      disk: this.vault.disk, local: this.local.disk, device: renewOnCopy ? this.key : { id: this.key.id }, ...(keys && { keys }),
      clock: { now: () => Date.now(), wait: (ms, signal) => new Promise(done => { const timer = setTimeout(done, ms); signal.addEventListener("abort", () => { clearTimeout(timer); done(); }, { once: true }); }), woke() {}, frame: () => new Promise(done => requestAnimationFrame(() => done())), idle: () => new Promise(done => setTimeout(done, 0)) },
      random: length => Array.from(crypto.getRandomValues(new Uint8Array(length)), one => "abcdefghijklmnopqrstuvwxyz0123456789"[one % 36]).join(""),
      hash: async text => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), one => one.toString(16).padStart(2, "0")).join(""),
    }, [{ of: identityModule, load: () => import("../../../../src/modules/identity/index.ts") }], {
      person: id, language: this.language, workspace: { kind: inTeam ? "team" : "solo", name: "Harbour" },
      services: [offer(thisDevice, this.key), offer(identitySeed, { name: this.name, form: this.form, called: "" }), ...this.services],
    });
    await this.orbit.caughtUp();
    await new Promise<void>(done => { this.orbit.me.items(identityReads, ([item]) => { if (item?.code) done(); }); });
    await this.rest();
    if (this.key.key === opened) return this;
    await this.orbit.close();
    return this.open();
  }
  async rest() { for (let turn = 0; turn < 4; turn += 1) { await this.orbit.still(); await pause(); } }
  async press<I>(operation: Operation<I, any, never>, input: I) { await this.orbit.me.call(operation, input, { press: this.orbit.press() }); await this.rest(); }
}

export async function start() {
  const asked = new URLSearchParams(location.search), language = (asked.get("lang") ?? "zh") as "zh" | "en", around = pageHost(language), host: Host = around.host;
  const wear = (name: string) => {
    document.body.className = `theme-${name.endsWith("-dark") ? "dark" : "light"} mod-macos`;
    document.body.style.cssText = Object.entries((themes as Record<string, Record<string, string>>)[name] ?? {}).map(([key, value]) => `${key}:${value}`).join(";");
    document.body.style.setProperty("--font-text-size", "16px");
  };
  wear(asked.get("theme") ?? "orbit-light");
  const pressed = (event: unknown) => (event as Event | undefined)?.isTrusted ? mac.orbit.press() : undefined;
  const mac = new Dev("Mac", language, [offer(screens, { host, here: host.home, note: state(null), notes: { picked: () => null, cursor: () => null, text: async () => null, show: async () => "shown" as const }, open: async () => {}, lines: () => [], stay: signal => mac.orbit.stay(mac.orbit.me, signal), again: module => retry(mac.orbit, module), pressed })]);
  await mac.open();
  const others = new Map<string, Dev>(), all = () => [mac, ...others.values()];
  const the = (name: string) => name === "Mac" ? mac : others.get(name)!;

  const meet = async (...names: string[]) => {
    const met = names.length ? names.map(the) : all();
    for (let round = 0; round < 3; round += 1) {
      const files = new Map(met.flatMap(one => [...one.vault.files]));
      for (const one of met) {
        for (const [path, text] of files) if (!one.vault.files.has(path)) one.vault.files.set(path, text);
        one.vault.tell();
        await one.rest();
      }
    }
  };
  const does = { add: createMember, change: updateMember, join, trust: trustDevice, remove: removeDevice, confirm: confirmDevice, link: linkRecords, renew: renewDevice, agent: updateAgent } as const;

  let view: AbortController | undefined;
  const show = async (input?: object) => {
    view?.abort();
    view = new AbortController();
    const el = document.querySelector<HTMLElement>("#view")!, { signal } = view, stay = mac.orbit.stay(mac.orbit.me, signal);
    el.replaceChildren();
    const draw = await new Promise<Draw>(done => { stay.items(views, items => { const one = items.find(item => item.id === "identity.page"); if (one) void Promise.resolve(one.code ?? one.load()).then(code => done(code as Draw)); }); });
    void draw({ el, signal, input, host, title() {}, close() {}, pressed } as never, stay as never);
  };
  await show();
  const bench = {
    wear, meet, show, errors: around.errors, waiting: around.waiting, mac: mac.local,
    async bring(...names: string[]) { for (const name of names) others.set(name, await new Dev(name, language).open()); await meet(); },
    async press(name: string, act: keyof typeof does, input: Record<string, unknown> = {}, of?: string) { await the(name).press(does[act] as unknown as Operation<object, any, never>, { ...input, ...of && { key: the(of).key.key } }); },
    async pair(...names: string[]) { for (const at of names) for (const of of names) if (at !== of) await bench.press(at, "trust", {}, of); await meet(); },
    async rows(name: string) { return (await the(name).orbit.me.call(listDevices, {})).out; },
    kept: () => new Map(mac.local.files),
    async again(local?: ReadonlyMap<string, string>, renewOnCopy = false) {
      view?.abort();
      await mac.orbit.close();
      if (local) { mac.local.files.clear(); for (const [path, text] of local) mac.local.files.set(path, text); }
      await mac.open(renewOnCopy);
      await show();
    },
    problems: () => all().flatMap(one => one.orbit.problems.map(problem => String(problem.error))),
  };
  Object.assign(window, { identity: bench });
  return bench;
}
export type Bench = Awaited<ReturnType<typeof start>>;

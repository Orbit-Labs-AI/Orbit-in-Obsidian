import type { Plugin } from "obsidian";
import { ways, type Contract, type Orbit, type Way } from "../../kernel/index.ts";
import { bounded, readLink, safe, short, type Params } from "../../contracts/links.ts";
import { pair, type Words } from "../words.ts";
import { absence, deviceNotice } from "./absence.ts";
import { commandLine } from "../../contracts/platform.ts";
import { fromLink, takeOutside } from "./external.ts";

export { linkAddress, readLink } from "../../contracts/links.ts";

const unavailable: Words = ["无法打开这个链接。", "This link can't be opened."];
const MAX_PENDING = 2;
const MAX_RESTARTS = 10;
type Receiver = Pick<Plugin, "registerObsidianProtocolHandler"> & { readonly ready?: Promise<void> | undefined };
type Declared = { module: string; id: string; data: Way };
type Queued = { readonly key: string; readonly run: () => Promise<boolean>; readonly done: Promise<void>; readonly resolve: () => void };

async function waitReady(plugin: Receiver) {
  for (let step = 0, waiting = plugin.ready; waiting && step < MAX_RESTARTS; step++) {
    try { await waiting; } catch {}
    waiting = plugin.ready !== waiting ? plugin.ready : undefined;
  }
}

const canonical = (action: string, vault: string | undefined, params: Params) =>
  bounded(params) ? JSON.stringify([action, vault?.toLowerCase() ?? "", Object.entries(params).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)]) : "";

export function registerLinks(plugin: Receiver, contracts: Iterable<Contract>, live: () => Orbit | null, say: (text: Words) => void) {
  const links: Declared[] = [], old = new Map<string, Declared>();
  for (const module of contracts) for (const gift of module.gives ?? []) if (gift.to === ways && "kind" in gift && gift.kind === "link") {
    const way = { module: module.id, id: gift.id, data: gift.data as Way };
    links.push(way);
    for (const key of [...gift.replaces ?? [], ...way.data.invokes.replaces ?? []]) {
      const action = /\/link\/obsidian:\/\/([\w-]+)$/.exec(key)?.[1];
      if (action && action !== "orbit") old.set(action, way);
    }
  }

  let active: { readonly key: string; readonly done: Promise<void> } | null = null;
  const pending: Queued[] = [];

  const execute = async (action: string, vault: string | undefined, params: Params): Promise<boolean> => {
    try {
      await waitReady(plugin);
      const orbit = live();
      if (!orbit) { say(unavailable); return false; }
      if (vault !== undefined && (!vault || !safe(vault) || vault.toLowerCase() !== orbit.me.workspace.name.toLowerCase()) || !bounded(params)) { say(unavailable); return true; }
      if (action === "orbit" && Object.hasOwn(params, "operation")) {
        const request = vault && fromLink(params);
        if (!request) { say(unavailable); return true; }
        const answer = await takeOutside(orbit, "link", request, crypto.randomUUID(), orbit.me.signal);
        if (!answer.ok) say(answer.code === "tool-off" ? [commandLine.disabled.zh, commandLine.disabled.en] : unavailable);
        return true;
      }
      let target: Params | null = params;
      if (action === "orbit" && !target.open) {
        for (const kind of ["task", "decision", "review", "project", "thread", "message"]) {
          const val = target[kind];
          if (val) {
            target = { open: "item", item: val.includes(":") ? val : `${kind}:${val}`, ...(target.at && { at: target.at }) };
            break;
          }
        }
      }
      if (action !== "orbit") {
        const owner = old.get(action);
        const ownerAbsent = owner ? absence(orbit, owner.module, owner.data.when) ?? absence(orbit, owner.module, owner.data.invokes.when) : undefined;
        if (owner && ownerAbsent?.is === "elsewhere" && ownerAbsent.unmet === "device") {
          say(deviceNotice(pair(owner.data.name ?? owner.data.invokes.name), ownerAbsent.on ?? "computer", owner.data.invokes.feature));
          return true;
        }
        if (!owner || ownerAbsent || !safe(params) || Object.hasOwn(params, "open")) { say(unavailable); return true; }
        target = owner.data.readOld ? owner.data.readOld(params, orbit.me.workspace.kind) : { open: short(owner.id), ...params };
      }
      const [way, other] = links.filter(one => short(one.id) === target?.open);
      const wayAbsent = way && !other ? absence(orbit, way.module, way.data.when) ?? absence(orbit, way.module, way.data.invokes.when) : undefined;
      if (way && !other && wayAbsent?.is === "elsewhere" && wayAbsent.unmet === "device") {
        say(deviceNotice(pair(way.data.name ?? way.data.invokes.name), wayAbsent.on ?? "computer", way.data.invokes.feature));
        return true;
      }
      if (!target || !way || other || wayAbsent) { say(unavailable); return true; }
      const input = readLink(way, target);
      if (input === null) { say(unavailable); return true; }
      await orbit.me.call(way.data.invokes, input);
      return true;
    } catch {
      say(unavailable);
      return true;
    }
  };

  const start = (entry: Queued) => {
    active = { key: entry.key, done: entry.done };
    void Promise.resolve().then(entry.run).then(stood => {
      entry.resolve();
      if (!stood) {
        while (pending.length) pending.shift()!.resolve();
        active = null;
        return;
      }
      const next = pending.shift();
      if (next) start(next);
      else active = null;
    });
  };

  for (const action of ["orbit", ...old.keys()]) plugin.registerObsidianProtocolHandler(action, ({ action: _, vault, ...params }) => {
    const key = canonical(action, vault, params);
    if (active && active.key === key) return active.done;
    const same = pending.find(one => one.key === key);
    if (same) return same.done;
    if (active && pending.length >= MAX_PENDING) return Promise.resolve();
    const { promise, resolve } = Promise.withResolvers<void>();
    const entry: Queued = { key, run: () => execute(action, vault, params), done: promise, resolve };
    if (active) pending.push(entry);
    else start(entry);
    return promise;
  });
}

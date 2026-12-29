import type { Plugin } from "obsidian";
import { Refusal, ways, type Contract, type Json, type Orbit, type Type, type Way } from "../../kernel/index.ts";
import type { Words } from "../words.ts";
import { absence } from "./absence.ts";

type Params = Readonly<Record<string, string>>;
type Link<T> = { readonly id: string; readonly data: { readonly kind: string; readonly invokes: { readonly does: string; readonly input: Type<T> }; readonly input?: Json } };
const prefix = "obsidian://orbit?";
const unavailable: Words = ["无法打开这个链接。", "This link can't be opened."];
const MAX_PENDING = 2;
const MAX_RESTARTS = 10;
const short = (id: string) => id.replace(/\.link$/, "");
const unsafe = /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}\u00AD\u180E\u200B\u2060-\u2064\u206A-\u206F\uFEFF\uFFF9-\uFFFB\uFFFD<>\\]|^(?:\/|[a-z]:|[a-z][\w+.-]*:\/\/)|(?:^|\/)\.\.(?:\/|$)/iu;
const safe = (value: unknown): boolean => typeof value === "string"
  ? !unsafe.test(value)
  : !value || typeof value !== "object" || Object.entries(value).every(([key, item]) => !["__proto__", "prototype", "constructor"].includes(key) && safe(key) && safe(item));

function bounded(params: Params) {
  const entries = Object.entries(params);
  return entries.length <= 32 && entries.every(([key, value]) => /^[a-z][\w.-]{0,79}$/i.test(key) && typeof value === "string" && value.length <= (key === "view" ? 8000 : 1024));
}

function parseQuery(address: string): Params | null {
  if (!address.startsWith(prefix) || address.length > 100_000 || /#|%(?![\da-f]{2})/i.test(address)) return null;
  const query = address.slice(prefix.length);
  if (!query) return null;
  const parsed: Record<string, string> = Object.create(null);
  for (const part of query.split("&")) {
    const eq = part.indexOf("=");
    if (eq <= 0) return null;
    const key = decodeURIComponent(part.slice(0, eq)), value = decodeURIComponent(part.slice(eq + 1));
    if (Object.hasOwn(parsed, key)) return null;
    parsed[key] = value;
  }
  return parsed;
}

export function readLink<T>(way: Link<T>, address: string | Params): T | null {
  try {
    const params = typeof address === "string" ? parseQuery(address) : address;
    if (!params) return null;
    const { open, vault, ...fields } = params, { invokes, input, kind } = way.data;
    if (kind !== "link" || invokes.does !== "read" || !bounded(params) || !open || open !== short(way.id) || vault !== undefined && (!vault || !safe(vault))) return null;
    const given = Object.fromEntries(Object.entries(fields).map(([key, raw]) => [key, key !== "view" && invokes.input.fields?.[key]?.check(raw).ok ? raw : JSON.parse(raw)]));
    if (!safe(given)) return null;
    const found = invokes.input.check({ ...given, ...input as object });
    return found.ok ? found.value : null;
  } catch { return null; }
}

export function linkAddress<T>(way: Link<T>, input: T, vault: string): string {
  const pairs: [string, string][] = [["open", short(way.id)]];
  for (const [key, value] of Object.entries(input as object)) {
    if (value !== undefined) pairs.push([key, key !== "view" && typeof value === "string" ? value : JSON.stringify(value)]);
  }
  pairs.push(["vault", vault]);
  const address = prefix + pairs.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join("&");
  if (readLink(way, address) === null) throw new Refusal("invalid", { zh: "无法创建这个链接。", en: "This link can't be created." });
  return address;
}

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
      let target: Params | null = params;
      if (action !== "orbit") {
        const owner = old.get(action);
        if (!owner || absence(orbit, owner.module, owner.data.when) || !safe(params) || Object.hasOwn(params, "open")) { say(unavailable); return true; }
        target = owner.data.readOld ? owner.data.readOld(params, orbit.me.workspace.kind) : { open: short(owner.id), ...params };
      }
      const [way, other] = links.filter(one => short(one.id) === target?.open);
      if (!target || !way || other || absence(orbit, way.module, way.data.when)) { say(unavailable); return true; }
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

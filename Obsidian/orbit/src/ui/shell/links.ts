import type { Plugin } from "obsidian";
import { Refusal, ways, type Contract, type Json, type Orbit, type Type, type Way } from "../../kernel/index.ts";
import type { Words } from "../words.ts";
import { absence } from "./absence.ts";

type Params = Readonly<Record<string, string>>;
type Link<T> = { readonly id: string; readonly data: { readonly kind: string; readonly invokes: { readonly does: string; readonly input: Type<T> }; readonly input?: Json } };
const prefix = "obsidian://orbit?";
const unavailable: Words = ["无法打开这个链接。", "This link can't be opened."];
const short = (id: string) => id.replace(/\.link$/, "");
const safe = (value: unknown): boolean => typeof value === "string"
  ? !/[\p{Cc}\uFFFD<>\\]|^(?:\/|[a-z]:|[a-z][\w+.-]*:\/\/)|(?:^|\/)\.\.(?:\/|$)/iu.test(value)
  : !value || typeof value !== "object" || Object.entries(value).every(([key, item]) => !["__proto__", "prototype", "constructor"].includes(key) && safe(key) && safe(item));

function bounded(params: Params) {
  const entries = Object.entries(params);
  return entries.length <= 32 && entries.every(([key, value]) => /^[a-z][\w.-]{0,79}$/i.test(key) && typeof value === "string" && value.length <= (key === "view" ? 8000 : 1024));
}

export function readLink<T>(way: Link<T>, address: string | Params): T | null {
  try {
    let params: Params;
    if (typeof address === "string") {
      if (!address.startsWith(prefix) || address.length > 100_000 || /#|%(?![\da-f]{2})/i.test(address)) return null;
      const pairs = new URLSearchParams(address.slice(prefix.length));
      params = Object.fromEntries(pairs);
      if (pairs.size !== Object.keys(params).length) return null;
    } else params = address;
    const { open, vault, ...fields } = params, { invokes, input, kind } = way.data;
    if (kind !== "link" || invokes.does !== "read" || !bounded(params) || !open || open !== short(way.id) || vault !== undefined && (!vault || !safe(vault))) return null;
    const given = Object.fromEntries(Object.entries(fields).map(([key, raw]) => [key, key !== "view" && invokes.input.fields?.[key]?.check(raw).ok ? raw : JSON.parse(raw)]));
    if (!safe(given)) return null;
    const found = invokes.input.check({ ...given, ...input as object });
    return found.ok ? found.value : null;
  } catch { return null; }
}

export function linkAddress<T>(way: Link<T>, input: T, vault: string): string {
  const params = new URLSearchParams({ open: short(way.id) });
  for (const [key, value] of Object.entries(input as object)) if (value !== undefined) params.append(key, key !== "view" && typeof value === "string" ? value : JSON.stringify(value));
  params.append("vault", vault);
  const address = prefix + params.toString();
  if (readLink(way, address) === null) throw new Refusal("invalid", { zh: "无法创建这个链接。", en: "This link can't be created." });
  return address;
}

type Receiver = Pick<Plugin, "app" | "registerObsidianProtocolHandler"> & { readonly ready?: Promise<void> | undefined };
type Declared = { module: string; id: string; data: Way };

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
  for (const action of ["orbit", ...old.keys()]) plugin.registerObsidianProtocolHandler(action, async ({ action: _, vault, ...params }) => {
    try {
      await plugin.ready;
      const orbit = live();
      if (!orbit || vault !== undefined && vault !== orbit.me.workspace.name || !bounded(params)) return say(unavailable);
      let target: Params | null = params;
      if (action !== "orbit") {
        const owner = old.get(action);
        if (!owner || absence(orbit, owner.module, owner.data.when) || !safe(params) || Object.hasOwn(params, "open")) return say(unavailable);
        target = owner.data.readOld ? owner.data.readOld(params, orbit.me.workspace.kind) : { open: short(owner.id), ...params };
        if (target?.note && !target.open) {
          const file = plugin.app.vault.getFileByPath(target.note);
          if (file?.extension !== "md") return say(unavailable);
          await plugin.app.workspace.getLeaf(false).openFile(file);
          return;
        }
      }
      const [way, other] = links.filter(one => short(one.id) === target?.open);
      if (!target || !way || other || absence(orbit, way.module, way.data.when)) return say(unavailable);
      const input = readLink(way, target);
      if (input === null) return say(unavailable);
      await orbit.me.call(way.data.invokes, input);
    } catch { say(unavailable); }
  });
}

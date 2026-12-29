import { fetchOnline, loadCard, namedLinks, setCache, showInArchive, type CardData, type CardRef, type CardResult } from "../../contracts/card.ts";
import type { Web } from "../../contracts/services.ts";
import { leaving, type Context } from "../../kernel/index.ts";
import { state, type State } from "../../ui/component.ts";
import { screens } from "../../ui/host.ts";
import { picturesOf } from "./draw/media.ts";
import type { CardDesk, CardFace } from "./parts.ts";
import type { Pictures } from "./pictures.ts";
import { resolveCard } from "./sources.ts";
import type { CardStore } from "./store.ts";

export const NEAR_PX = 600;
export const REST_MS = 300;
const WRITE_MS = 30_000;

interface Size { refId: string; width: number; height: number }
interface DeskPorts {
  context: Context;
  store: CardStore;
  web: Web;
  pictures: Pictures;
  skipped(path: string): boolean;
  readHeight(refId: string, width: number): number | undefined;
  load(ref: CardRef, force: boolean, allowed: () => boolean): Promise<CardResult>;
}

export function makeDesk({ context, store, web, pictures, skipped, readHeight, load }: DeskPorts) {
  const faces = new Map<string, State<CardFace>>();
  const listeners = new Set<() => void>();
  const visible = new Map<string, Set<() => boolean>>();
  const pending = new Map<string, Size>();
  let sequence = 0;
  let scheduled = false;
  const automatic = () => web.online && !web.needsPress && context.setting(fetchOnline);
  const changed = () => { for (const tell of listeners) tell(); };
  const show = (result: CardResult): CardFace => {
    if (result.state === "ok") return { is: "card", data: result.data, isOld: Boolean(result.stale), isRenewing: false };
    if (result.state === "press") return { is: "press" };
    return { is: "problem", why: result.state === "refused" ? result.reason ?? "blocked-address" : result.state };
  };
  const face = (ref: CardRef) => {
    let value = faces.get(ref.id);
    if (!value) {
      const kept = store.peek(ref);
      value = state<CardFace>(kept ? show(kept) : !web.online ? { is: "problem", why: "offline" } :
        automatic() ? { is: "loading" } : { is: "press" });
      faces.set(ref.id, value);
    }
    return value;
  };
  const present = (ref: CardRef): CardData | undefined => {
    const value = faces.get(ref.id)?.peek();
    return value?.is === "card" ? value.data : undefined;
  };
  const begin = (ref: CardRef) => {
    const live = faces.get(ref.id);
    if (!live) return;
    const current = live.peek();
    live.value = current.is === "card" ? { ...current, isRenewing: true } : { is: "loading" };
  };
  const finish = (ref: CardRef, result: CardResult) => {
    const live = faces.get(ref.id);
    if (!live) return;
    const current = live.peek();
    if (current.is === "card" && result.state !== "ok" && result.state !== "gone") {
      live.value = { ...current, isRenewing: false, isOld: true };
    } else {
      live.value = show(result);
    }
    if (result.state === "ok" && automatic() && [...visible.get(ref.id) ?? []].some(check => check())) {
      for (const url of picturesOf(result.data)) void pictures.load(url, web);
    }
  };
  const flush = async () => {
    if (!pending.size) return;
    context.work.forget("card:heights");
    scheduled = false;
    const rows = [...pending.values()];
    pending.clear();
    for (let start = 0; start < rows.length; start += 200) {
      await context.own.call(setCache, { heights: rows.slice(start, start + 200) });
    }
  };
  context.hear(leaving, flush);
  context.defer(context.settings([fetchOnline, showInArchive, namedLinks], changed));
  context.defer(() => { faces.clear(); visible.clear(); pending.clear(); listeners.clear(); });
  const desk: CardDesk = {
    ref(url, title, isBare, path) {
      if (skipped(path) || title === "nocard" || (title !== "card" && !isBare && !context.setting(namedLinks))) return null;
      return resolveCard(url, title === "card");
    },
    face,
    picture: url => pictures.view(url),
    rests(ref, path) {
      const key = "card:rest:" + ++sequence;
      let active = true;
      const allowed = () => active && !skipped(path);
      context.work.after(REST_MS, key, async () => {
        if (!allowed()) return;
        let uses = visible.get(ref.id);
        if (!uses) visible.set(ref.id, uses = new Set());
        uses.add(allowed);
        const result = await load(ref, false, allowed);
        if (allowed() && !store.loading.has(ref.id)) finish(ref, result);
      });
      return () => {
        active = false;
        context.work.forget(key);
        const uses = visible.get(ref.id);
        uses?.delete(allowed);
        if (!uses?.size) visible.delete(ref.id);
      };
    },
    async load(stay, ref, path, from, picture) {
      const press = context.use(screens).pressed(from.event);
      const { out } = await stay.call(loadCard, { url: ref.url, titled: true, path, ...(picture !== undefined && { picture }) }, { press });
      return out.state;
    },
    height(ref, width) {
      return store.heights.get(`${ref.id}:${width}`) ?? readHeight(ref.id, width);
    },
    measured(ref, width, height) {
      width = Math.round(width);
      height = Math.round(height);
      if (!Number.isFinite(width) || !Number.isFinite(height) || width < 10 || width > 9_999 || height < 1 || height > 30_000) return;
      if (desk.height(ref, width) === height) return;
      const key = `${ref.id}:${width}`;
      store.recordHeight(key, height);
      pending.set(key, { refId: ref.id, width, height });
      if (!scheduled) {
        scheduled = true;
        context.work.after(WRITE_MS, "card:heights", flush);
      }
    },
    onChange(tell) {
      listeners.add(tell);
      return () => { listeners.delete(tell); };
    },
  };
  return { desk, begin, finish, changed, present };
}

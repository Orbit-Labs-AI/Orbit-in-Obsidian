import { kinds, type KindCode, type KindData } from "../../contracts/component.ts";
import { items as detailItems, openItem, type ItemCode, type ItemData, type ItemNow, type Line, type Said } from "../../contracts/detail.ts";
import { linkedKinds, type LinkedCode, type LinkedKind, type LinkedNow, type LinkForm } from "../../contracts/embed.ts";
import { identityChanged } from "../../contracts/identity.ts";
import { Refusal, type Context, type Item, type Key, type Look, type Name, type Stay, type Stop } from "../../kernel/index.ts";
import { kindsFor, read, type Knows } from "../../shared/block/read.ts";
import { write } from "../../shared/block/write.ts";
import { localDay } from "../../shared/day.ts";
import { itemTitle, kindOfItem, writeItemMarkdown } from "../../shared/item-link.ts";
import { dress } from "../../shared/markdown/units.ts";
import { formatDay, personNames, type PersonNames } from "../../ui/index.ts";

export interface KnownEntry {
  readonly item: Key;
  readonly now: LinkedNow;
  readonly title: string;
  readonly state: string | null;
  readonly says: string | null;
  readonly is: "here" | "deleted" | "on-its-way" | "unknown";
}

type Called = (person: string, agent?: string) => Name;

function formatSaid(value: Said, language: "zh" | "en", called: Called): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if ("zh" in value) return value[language];
  if ("title" in value) return value.title;
  if ("person" in value) return called(value.person, value.agent)[language];
  return formatDay("day" in value ? value.day : localDay(value.at), language, { relative: false });
}

function formatLine(line: Line | undefined, language: "zh" | "en", called: Called): string | null {
  if (!line) return null;
  const tpl = line.words[language];
  const filled = tpl.replace(/\{([a-zA-Z0-9_-]+)\}/g, (whole, key: string) => {
    const val = line.with?.[key];
    return val === undefined ? whole : formatSaid(val, language, called);
  });
  return filled.trim() || null;
}

const readOnly = { yes: false, code: "read-only", says: { zh: "读取条目时不能执行操作。", en: "An item snapshot cannot run an action." } } as const;

const SNAPSHOT_WAIT_MS = 200;

function mayOf(eye: Look): Stay["may"] | undefined {
  return "may" in eye && typeof eye.may === "function" ? eye.may.bind(eye) : undefined;
}

export function sharedEye<T extends Look>(eye: T): T {
  const may = mayOf(eye);
  return Object.create(eye, {
    readPrivate: { value: () => false },
    nameOf: { value: (key: string) => eye.nameOf(key) },
    ...(may ? { may: { value: may } } : {}),
    get: {
      value: (of: Parameters<Look["get"]>[0], key: Parameters<Look["get"]>[1]) => {
        const rec = eye.get(of, key);
        return rec && !rec.$.private ? rec : undefined;
      },
    },
    deleted: {
      value: (of: Parameters<Look["deleted"]>[0], key: Parameters<Look["deleted"]>[1]) => {
        const rec = eye.deleted(of, key);
        return rec && !rec.$.private ? rec : undefined;
      },
    },
    deletedOf: {
      value: (of: Parameters<Look["deletedOf"]>[0]) => [...eye.deletedOf(of)].filter(rec => !rec.$.private),
    },
    all: {
      value: (of: Parameters<Look["all"]>[0]) => eye.all(of, "shared"),
    },
    fate: {
      value: (of: Parameters<Look["fate"]>[0], key: Parameters<Look["fate"]>[1]) => {
        if (eye.get(of, key)?.$.private || eye.deleted(of, key)?.$.private) return "unknown";
        return eye.fate(of, key);
      },
    },
    wrote: {
      value: (of: Parameters<Look["wrote"]>[0], key: Parameters<Look["wrote"]>[1], field: Parameters<Look["wrote"]>[2], member?: string) => {
        if (eye.get(of, key)?.$.private || eye.deleted(of, key)?.$.private) return null;
        return eye.wrote(of, key, field, member);
      },
    },
  }) as T;
}

function itemNowToLinked(now: ItemNow, allowPrivate = true): LinkedNow {
  if (!allowPrivate && "private" in now && now.private) return { is: "unknown" };
  if (now.fate === "deleted") return { is: "deleted", title: now.item.title };
  if (now.fate === "damaged") return { is: "here", title: now.item.title, state: now.state, ...(now.lines[0] && { says: now.lines[0] }), steps: [] };
  if (now.fate !== "here") return { is: now.fate };
  return {
    is: "here",
    title: now.item.title,
    state: now.state,
    ...(now.lines[0] && { says: now.lines[0] }),
    steps: now.steps,
    ...(now.next && { next: now.next }),
  };
}

interface Sub {
  readonly listeners: Set<(now: LinkedNow) => void>;
  latest?: LinkedNow;
  stop: Stop;
}

export class KnownItems {
  readonly #context: Context;
  readonly #subs = new Map<Key, Sub>();
  #detailItems: readonly Item<ItemData, ItemCode>[] = [];
  #linkedKinds: readonly Item<LinkedKind, LinkedCode>[] = [];
  #blocks: readonly Item<KindData, KindCode>[] = [];
  readonly #names: PersonNames;
  #disposed = false;
  #waitSeq = 0;

  constructor(context: Context) {
    this.#context = context;
    context.defer(context.items(detailItems, all => { this.#detailItems = all; }));
    context.defer(context.items(linkedKinds, all => { this.#linkedKinds = all; }));
    context.defer(context.items(kinds, all => { this.#blocks = all; }));
    this.#names = personNames(context);
    context.defer(this.#names.follow(this.#stayFor(context), () => this.#showAgain()));
    context.hear(identityChanged, () => this.#showAgain());
    context.defer(() => this.dispose());
  }

  get blocks(): Knows {
    const workspace = this.#context.workspace.kind === "solo" ? "alone" : "team";
    const all = this.#blocks.flatMap(({ data, code }) => code?.lines["id"] ? [{ ...data, ...code }] : []);
    return { kinds: kindsFor(all, workspace), workspace, acts: () => [], act: () => null };
  }

  format(item: Key, title: string, form: LinkForm, prefix = ""): string | Name {
    if (form !== "block") return writeItemMarkdown(item, title, form);
    const blocks = this.blocks;
    const kind = blocks.kinds.find(one => one.name === kindOfItem(item));
    const id = kind?.lines["id"]?.takes.read(item);
    if (!kind || !id || !("value" in id) || id.value !== item) return { zh: "这种条目没有实时块。", en: "This kind of item has no live block." };
    const body = write({ kind, title: itemTitle(title), values: { id: item }, inputs: {}, at: {} }, null);
    return read(body, blocks).findings[0]?.says ?? dress("```orbit\n" + body + "\n```", prefix);
  }

  markdown(item: Key, title: string, form: LinkForm, prefix = ""): string {
    const result = this.format(item, title, form, prefix);
    if (typeof result !== "string") throw new Refusal("no-block", result);
    return result;
  }

  #say(name: Name): string {
    return this.#context.say(name);
  }

  #language(): "zh" | "en" {
    return this.#say({ zh: "zh", en: "en" }) === "zh" ? "zh" : "en";
  }

  describe(item: Key, now: LinkedNow): KnownEntry {
    if (now.is === "deleted") {
      return { item, now, title: now.title, state: null, says: null, is: "deleted" };
    }
    if (now.is !== "here") {
      return { item, now, title: "", state: null, says: null, is: now.is };
    }
    return {
      item,
      now,
      title: now.title,
      state: now.state ? this.#say(now.state.words) : null,
      says: formatLine(now.says, this.#language(), (person, agent) => this.#names.name(person, this.#stayFor(this.#context), agent)),
      is: "here",
    };
  }

  async #findProvider(kind: string): Promise<{ readonly type: "detail"; readonly code: ItemCode } | { readonly type: "linked"; readonly code: LinkedCode } | null> {
    const linked = this.#linkedKinds.find(one => one.data.kind === kind);
    if (linked) return { type: "linked", code: linked.code ?? await linked.load() };
    const detail = this.#detailItems.find(one => one.data.kind === kind);
    if (detail) return { type: "detail", code: detail.code ?? await detail.load() };
    return null;
  }

  #stayFor(eye: Look): Stay {
    return Object.create(eye, {
      on: { value: () => {} },
      leaving: { value: () => {} },
      signal: { value: "signal" in eye ? (eye as { readonly signal: AbortSignal }).signal : this.#context.signal },
      me: { value: this.#context.me },
      workspace: { value: this.#context.workspace },
      role: { value: () => this.#context.role() },
      say: { value: (w: Name, v?: Readonly<Record<string, string | number>>) => this.#context.say(w, v) },
      setting: { value: (s: Parameters<Context["setting"]>[0]) => this.#context.setting(s) },
      isOn: { value: (m: Parameters<Context["isOn"]>[0]) => this.#context.isOn(m) },
      live: { value: (...args: Parameters<Context["live"]>) => this.#context.live(...args) },
      items: { value: (...args: Parameters<Context["items"]>) => (this.#context.items as (...a: unknown[]) => Stop)(...args) },
      settings: { value: (...args: Parameters<Context["settings"]>) => this.#context.settings(...args) },
      rights: { value: (...args: Parameters<Context["rights"]>) => this.#context.rights(...args) },
      modules: { value: (...args: Parameters<Context["modules"]>) => this.#context.modules(...args) },
      answer: { value: (...args: Parameters<Context["answer"]>) => this.#context.answer(...args) },
      may: { value: mayOf(eye) ?? (() => readOnly) },
      call: { value: () => { throw new Refusal(readOnly.code, readOnly.says); } },
    }) as Stay;
  }

  #isHiddenPrivate(code: ItemCode, item: Key, eye: Look): boolean {
    if (eye.readPrivate() || !code.isPrivate) return false;
    try { return code.isPrivate(item, this.#stayFor(this.#context)); } catch { return true; }
  }

  snapshotSync(item: Key, eye: Look): KnownEntry | null {
    const kind = kindOfItem(item);
    const allowPrivate = eye.readPrivate();
    const stay = this.#stayFor(eye);
    const linked = this.#linkedKinds.find(one => one.data.kind === kind);
    if (linked?.code) {
      let emitted: LinkedNow | undefined;
      let stop: Stop | undefined;
      try {
        stop = linked.code.watch(item, stay, v => { emitted = v; });
      } catch {
        return this.describe(item, { is: "unknown" });
      } finally {
        stop?.();
      }
      if (emitted) return this.describe(item, emitted);
    }
    const detail = this.#detailItems.find(one => one.data.kind === kind);
    if (detail?.code) {
      if (this.#isHiddenPrivate(detail.code, item, eye)) return this.describe(item, { is: "unknown" });
      if (detail.code.now) {
        try { return this.describe(item, itemNowToLinked(detail.code.now(item, stay), allowPrivate)); } catch { return this.describe(item, { is: "unknown" }); }
      }
    }
    if (allowPrivate) {
      const latest = this.#subs.get(item)?.latest;
      if (latest) return this.describe(item, latest);
    }
    return null;
  }

  async snapshot(item: Key, eye: Look): Promise<KnownEntry> {
    const kind = kindOfItem(item);
    const provider = await this.#findProvider(kind);
    if (!provider) return this.describe(item, { is: "unknown" });

    const allowPrivate = eye.readPrivate();
    if (provider.type === "detail" && this.#isHiddenPrivate(provider.code, item, eye)) {
      return this.describe(item, { is: "unknown" });
    }
    const stay = this.#stayFor(eye);

    if (provider.type === "detail" && provider.code.now) {
      try {
        return this.describe(item, itemNowToLinked(provider.code.now(item, stay), allowPrivate));
      } catch {
        return this.describe(item, { is: "unknown" });
      }
    }

    let now: LinkedNow | undefined;
    const arrived = Promise.withResolvers<void>();
    const first = (value: LinkedNow) => {
      if (now) return;
      now = value;
      arrived.resolve();
    };
    let stop: Stop | undefined;
    const wait = new AbortController();
    try {
      stop = provider.type === "detail"
        ? provider.code.watch(item, stay, value => first(itemNowToLinked(value, allowPrivate)))
        : provider.code.watch(item, stay, first);
      if (!now) await Promise.race([arrived.promise, this.#wait(SNAPSHOT_WAIT_MS, AbortSignal.any([stay.signal, wait.signal]))]);
    } catch {
      first({ is: "unknown" });
    } finally {
      wait.abort();
      stop?.();
    }
    return this.describe(item, now ?? { is: "unknown" });
  }

  #wait(ms: number, signal: AbortSignal): Promise<void> {
    const key = `embed.snapshot:${++this.#waitSeq}`;
    const done = Promise.withResolvers<void>();
    const finish = () => {
      this.#context.work.forget(key);
      done.resolve();
    };
    if (signal.aborted) finish();
    else {
      const link = AbortSignal.any([signal]);
      link.onabort = finish;
      this.#context.work.after(ms, key, finish);
    }
    return done.promise;
  }

  watch(item: Key, stay: Stay, show: (now: LinkedNow) => void): Stop {
    if (this.#disposed) return () => {};
    let sub = this.#subs.get(item);
    if (!sub) {
      let stopInner: Stop = () => {};
      let stopped = false;
      const listeners = new Set<(now: LinkedNow) => void>();
      sub = {
        listeners,
        stop: () => {
          stopped = true;
          stopInner();
        },
      };
      this.#subs.set(item, sub);
      const notify = (now: LinkedNow) => {
        if (stopped || this.#disposed) return;
        sub!.latest = now;
        for (const fn of [...listeners]) fn(now);
      };
      void this.#findProvider(kindOfItem(item)).then(provider => {
        if (stopped || this.#disposed) return;
        if (!provider) {
          notify({ is: "unknown" });
          return;
        }
        try {
          stopInner = provider.type === "detail"
            ? provider.code.watch(item, stay, v => notify(itemNowToLinked(v)))
            : provider.code.watch(item, stay, notify);
        } catch {
          notify({ is: "unknown" });
        }
      });
    }
    sub.listeners.add(show);
    if (sub.latest) show(sub.latest);
    return () => {
      const current = this.#subs.get(item);
      if (!current) return;
      current.listeners.delete(show);
      if (!current.listeners.size) {
        this.#subs.delete(item);
        current.stop();
      }
    };
  }

  /** Names arrive and change on their own, also for an item that stays as it is. */
  #showAgain(): void {
    for (const { latest, listeners } of this.#subs.values()) {
      if (latest) for (const show of [...listeners]) show(latest);
    }
  }

  openAction(item: Key) {
    const kind = kindOfItem(item);
    const linked = this.#linkedKinds.find(one => one.data.kind === kind);
    if (linked) return linked.data.opens(item);
    return { by: openItem, input: { item } };
  }

  subscriptionCount(): number {
    return this.#subs.size;
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const sub of this.#subs.values()) sub.stop();
    this.#subs.clear();
  }
}

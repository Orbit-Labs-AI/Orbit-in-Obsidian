import { signal, type Signal } from "@preact/signals";
import type { DraftKey, DraftRecord, EditorDraftPort } from "../contracts/editor.ts";
import type { Clock, Held, Keep, Plain } from "./draft.ts";
import type { Unsent } from "./frame.ts";
import type { Host } from "./host.ts";

type Content = Pick<DraftRecord, "text" | "base">;
const active = new WeakMap<object, DeviceWords>();

export function deviceWords(app: object): Unsent | undefined {
  return active.get(app);
}

export class DeviceWords implements Unsent {
  readonly ready: Promise<void>;
  readonly #port: EditorDraftPort;
  readonly #clock: Clock;
  readonly #latest = new Map<string, DraftRecord>();
  readonly #writing = new Map<string, Promise<void>>();
  #loaded = false;

  constructor(port: EditorDraftPort, clock: Clock) {
    this.#port = port;
    this.#clock = clock;
    this.ready = port.list().then(rows => {
      for (const row of rows) {
        const id = JSON.stringify(row.key);
        if (!this.#writing.has(id)) this.#latest.set(id, row);
      }
      this.#loaded = true;
    });
  }

  attach(app: object) {
    active.set(app, this);
    return () => { if (active.get(app) === this) active.delete(app); };
  }

  read(key: DraftKey) { return this.#latest.get(JSON.stringify(key)); }
  writing(key: DraftKey) { return this.#writing.has(JSON.stringify(key)); }

  write(key: DraftKey, words: Content | null): Promise<void> {
    const id = JSON.stringify(key);
    if (words) this.#latest.set(id, { ...words, key, at: new Date(this.#clock.now()).toISOString() });
    else this.#latest.delete(id);
    const busy = this.#writing.get(id);
    if (busy) return busy;
    const work = this.#save(id, key);
    this.#writing.set(id, work);
    return work;
  }

  async #save(id: string, key: DraftKey) {
    try {
      if (!this.#loaded) await this.ready;
      for (;;) {
        const sent = this.#latest.get(id);
        try {
          if (sent) await this.#port.put(sent, { replace: false });
          else await this.#port.delete(key);
        } catch (error) {
          if (this.#latest.get(id) === sent) throw error;
        }
        if (this.#latest.get(id) === sent) return;
      }
    } finally { this.#writing.delete(id); }
  }

  async flush() {
    await this.ready;
    for (const receipt of receipts.get(this)?.values() ?? []) receipt.retry();
    while (this.#writing.size) await Promise.all(this.#writing.values());
  }
}

type Receipt = {
  readonly state: Signal<"waiting" | "failed" | "kept">;
  flight?: Promise<void>;
  waiting: Promise<void>;
  wait(): Promise<void>;
  retry(): void;
};
const receipts = new WeakMap<Unsent, Map<string, Receipt>>();

function without(held: Held, secret: readonly string[]): Held | null {
  const safe = (part: Record<string, Plain>) => Object.fromEntries(Object.entries(part).filter(([name]) => !secret.includes(name)));
  const values = safe(held.values);
  return Object.keys(values).length ? { values, since: safe(held.since), sent: safe(held.sent ?? {}) } : null;
}

function encode(held: Held | null, dialog: boolean): Content | null {
  if (!held) return null;
  if (dialog) return {
    text: JSON.stringify(held.values),
    base: { text: JSON.stringify({ since: held.since, sent: held.sent }), revision: "dialog" },
  };
  return {
    text: String(held.values.value),
    base: { text: String(held.since.value), revision: JSON.stringify(held.sent.value ?? []) },
  };
}

function decode({ text, base }: DraftRecord, dialog: boolean): Held {
  if (dialog) return { values: JSON.parse(text), ...JSON.parse(base!.text) };
  return { values: { value: text }, since: { value: base?.text ?? "" }, sent: { value: base?.revision ? JSON.parse(base.revision) : [] } };
}

export function keepWords(
  host: Pick<Host, "keep" | "unsent">, key: DraftKey,
  { dialog = false, legacy, secret = [] }: { dialog?: boolean; legacy?: string; secret?: readonly string[] } = {},
): Keep {
  const { unsent, keep } = host, id = JSON.stringify(key);
  const safe = (value: unknown) => value ? without(value as Held, secret) : null;
  if (!unsent && "unsent" in host) return { read: () => legacy ? safe(keep.read(legacy)) : null, write: () => false };
  if (!unsent) return {
    read: () => safe(keep.read(legacy ?? id)),
    write: (_, held) => keep.write(legacy ?? id, safe(held)),
  };
  let states = receipts.get(unsent);
  if (!states) receipts.set(unsent, states = new Map());
  const receipt: Receipt = states.get(id) ?? {
    state: signal("kept"), waiting: Promise.resolve(), wait() { return this.waiting; },
    retry() { if (this.state.peek() === "failed") send(unsent!.read(key) ?? null); },
  };
  let old = legacy && keep.read(legacy);
  const send = (words: Content | null) => {
    receipt.state.value = "waiting";
    states.set(id, receipt);
    const work = unsent.write(key, words);
    if (receipt.flight === work) return true;
    receipt.flight = work;
    const done = work.then(() => {
      if (receipt.waiting !== done) return;
      if (old && legacy && keep.write(legacy, null)) old = undefined;
      receipt.state.value = "kept";
      if (states.get(id) === receipt) states.delete(id);
    }, () => { if (receipt.waiting === done) receipt.state.value = "failed"; });
    receipt.waiting = done;
    return true;
  };
  const write = (_: string, held: unknown) => send(encode(safe(held), dialog));
  if (old && legacy) {
    if (!unsent.read(key)) write(legacy, old);
    else if (receipt.state.peek() === "kept" && keep.write(legacy, null)) old = undefined;
  }
  return { receipt, read: () => {
    const row = unsent.read(key);
    return row ? safe(decode(row, dialog)) : null;
  }, write };
}

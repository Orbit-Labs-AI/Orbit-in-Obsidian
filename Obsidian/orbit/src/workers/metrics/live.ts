import type { Daily, DeviceDay, DeviceReading, Inventory, Observation, PastDay } from "../../contracts/metrics.ts";
import type { Day } from "../../kernel/index.ts";
import { changeOf, linesOf, wordsIn } from "../../shared/writing/change.ts";
import { termsOfDay } from "../../shared/writing/terms.ts";
import { agentNote, edited, writer, type Detail } from "./words.ts";
import { Store, type Batch } from "./store.ts";

interface Baseline { bytes: number; changed: number; words: number; agent: boolean }
interface Vault {
  ready: boolean; notes: number; words: number; mark: number;
  began?: { day: Day; apart: boolean; at: string };
}
interface Tally {
  day: Day;
  apart: boolean;
  since?: string;
  changes?: number;
  attachments?: number;
  arrived?: { notes: number; words: number; cut: number };
  hours: number[];
}
interface Rhythm { day: Day; hours: number[]; details: Detail[] }
const bucket = (day: Day, apart: boolean) => day + (apart ? "/p" : "/s");
const empty = (day: Day, apart: boolean): Tally => ({ day, apart, hours: Array<number>(24).fill(0) });

export class Live {
  readonly #store: Store;
  readonly #lines = new Map<string, readonly string[]>();
  readonly #limits: { bulk: number; keywords: number };

  constructor(store: Store, limits: { bulk: number; keywords: number }) {
    this.#store = store;
    this.#limits = limits;
  }

  async #vault(): Promise<Vault> {
    return { ready: false, notes: 0, words: 0, mark: 0, ...await this.#store.get<Vault>("vault") };
  }

  async compare(notes: Inventory) {
    const known = await this.#store.range<Baseline>("note/"), wants: string[] = [];
    for (const [key, bytes, changed] of notes) {
      const prior = known.get("note/" + key);
      if (!prior || prior.bytes !== bytes || prior.changed !== changed) wants.push(key);
      known.delete("note/" + key);
    }
    return { wants, gone: [...known.keys()].map(key => key.slice(5)) };
  }

  async #tally(day: Day, apart: boolean, batch: Batch, vault: Vault) {
    const id = bucket(day, apart), key = "day/" + id;
    let tally = batch.get(key) as Tally | undefined;
    if (!tally) {
      tally = structuredClone(await this.#store.get<Tally>(key) ?? empty(day, apart));
      if (vault.began?.day === day && vault.began.apart === apart) tally.since ??= vault.began.at;
      batch.set(key, tally);
      batch.set("dirty/" + id, ++vault.mark);
    }
    return tally;
  }

  async begin(day: Day, at: string, apart: boolean) {
    const vault = await this.#vault(), batch: Batch = new Map([["vault", vault]]);
    if (vault.ready) return;
    vault.ready = true;
    vault.began = { day, apart, at };
    await this.#store.write(batch);
  }

  async attach(day: Day, apart: boolean, count: number) {
    const vault = await this.#vault(), batch: Batch = new Map([["vault", vault]]);
    const tally = await this.#tally(day, apart, batch, vault);
    tally.attachments = (tally.attachments ?? 0) + count;
    await this.#store.write(batch);
    return true;
  }

  async observe(seen: readonly Observation[], baseline = false) {
    const vault = await this.#vault(), mark = vault.mark, batch: Batch = new Map([["vault", vault]]);
    const before = await Promise.all(seen.map(item => this.#store.get<Baseline>("note/" + item.note)));
    for (const [index, item] of seen.entries()) {
      const { note, bytes, changed, text, day, hour, by, apart } = item, id = "note/" + note;
      const old = batch.has(id) ? batch.get(id) as Baseline | undefined : before[index];
      const known = this.#lines.get(note), lines = text === null ? [] : linesOf(text);
      const words = wordsIn(lines), agent = text === null ? old?.agent ?? false : agentNote(text);
      vault.notes += Number(text !== null) - Number(!!old);
      vault.words += words - (old?.words ?? 0);
      batch.set(id, text === null ? undefined : { bytes, changed, words, agent });
      this.#lines.delete(note);
      if (text !== null) {
        this.#lines.set(note, lines);
        if (this.#lines.size > 64) this.#lines.delete(this.#lines.keys().next().value!);
      }
      if (baseline) continue;
      const net = words - (old?.words ?? 0);
      const change = known || !old ? changeOf(known ?? [], lines)
        : { plus: Math.max(0, net), minus: Math.max(0, -net), touched: !!net, text: "" };
      if (!change.touched && !change.plus && !change.minus && (old || !text)) continue;
      const tally = await this.#tally(day, apart, batch, vault);
      if (by === "carrier") {
        const arrived = tally.arrived ??= { notes: 0, words: 0, cut: 0 };
        arrived.notes++;
        arrived.words += change.plus;
        arrived.cut += change.minus;
        continue;
      }
      const key = "detail/" + bucket(day, apart) + "/" + note;
      const prior = batch.get(key) as Detail | undefined ?? await this.#store.get<Detail>(key);
      const hours = prior?.hours ?? 0, bit = 1 << hour;
      if (!(hours & bit)) {
        tally.changes = (tally.changes ?? 0) + 1;
        tally.hours[hour] = tally.hours[hour]! + 1;
      }
      const kind = writer(by, agent, change, this.#limits.bulk);
      const detail = edited(prior, note, item.title, change, kind, !old ? "new" : text === null ? "deleted" : undefined);
      batch.set(key, { ...detail, hours: hours | bit });
    }
    await this.#store.write(batch);
    return vault.mark !== mark;
  }

  async move(from: string, to: string, title: string, day: Day, apart: boolean) {
    if (from === to) return false;
    const old = await this.#store.get<Baseline>("note/" + from);
    if (!old) return false;
    const vault = await this.#vault(), mark = vault.mark, batch: Batch = new Map([["vault", vault]]);
    batch.set("note/" + from, undefined);
    batch.set("note/" + to, old);
    const lines = this.#lines.get(from);
    this.#lines.delete(from);
    if (lines) this.#lines.set(to, lines);
    for (const wasPrivate of [false, true]) {
      const prefix = "detail/" + bucket(day, wasPrivate) + "/";
      const detail = await this.#store.get<Detail>(prefix + from);
      if (!detail) continue;
      const staysPrivate = wasPrivate || apart;
      await this.#tally(day, wasPrivate, batch, vault);
      await this.#tally(day, staysPrivate, batch, vault);
      batch.set(prefix + from, undefined);
      batch.set("detail/" + bucket(day, staysPrivate) + "/" + to, { ...detail, note: to, title });
    }
    await this.#store.write(batch);
    return vault.mark !== mark;
  }

  async pending() {
    const rows: Daily[] = [], vault = await this.#vault();
    for (const key of (await this.#store.range<number>("dirty/")).keys()) {
      const id = key.slice(6), tally = await this.#store.get<Tally>("day/" + id);
      if (!tally) continue;
      const { hours: _, ...totals } = tally;
      const details = await this.#store.range<Detail>("detail/" + id + "/");
      rows.push({ ...totals, from: "counted", notes: Object.fromEntries([...details.values()].map(d => [d.note, d.numbers])) });
    }
    return { rows, mark: vault.mark };
  }

  async kept(mark: number, shared = true) {
    const batch: Batch = new Map();
    for (const [key, at] of await this.#store.range<number>("dirty/")) if (at <= mark && (shared || key.endsWith("/p"))) batch.set(key, undefined);
    if (batch.size) await this.#store.write(batch);
  }

  async read(from: Day, to: Day): Promise<DeviceReading> {
    const days = new Map<Day, DeviceDay>(), rhythm = new Map<Day, Rhythm>();
    const include = ({ day, hours, details }: Rhythm) => {
      const old = rhythm.get(day);
      if (!old) rhythm.set(day, { day, hours: [...hours], details });
      else {
        for (const [i, n] of hours.entries()) old.hours[i] = old.hours[i]! + n;
        for (const d of details) old.details.push(d);
      }
    };
    const details = await this.#store.range<Detail>("detail/", from, to);
    for (const tally of (await this.#store.range<Tally>("day/", from, to)).values()) include({ ...tally, details: [] });
    const shared = new Map<Day, Detail[]>();
    for (const [key, detail] of details) {
      const day = key.slice(7, 17) as Day;
      rhythm.get(day)?.details.push(detail);
      if (key.startsWith("detail/" + day + "/s/")) {
        const group = shared.get(day) ?? [];
        group.push(detail);
        shared.set(day, group);
      }
    }
    for (const entry of (await this.#store.range<Rhythm>("rhythm/", from, to)).values()) if (!rhythm.get(entry.day)?.hours.some(Boolean)) include(entry);
    for (const [day, entry] of rhythm) days.set(day, { hours: entry.hours, terms: termsOfDay(entry.details, this.#limits.keywords), sharedTerms: termsOfDay(shared.get(day) ?? [], this.#limits.keywords) });
    const { ready, notes, words, began } = await this.#vault();
    const past = [...(await this.#store.range<PastDay>("past/", from, to)).values()];
    const open = (await this.pending()).rows.filter(row => row.day >= from && row.day <= to);
    if (began && began.day >= from && began.day <= to && !await this.#store.get("day/" + bucket(began.day, began.apart))) {
      open.push({ day: began.day, apart: began.apart, since: began.at, from: "counted", notes: {} });
    }
    return { vault: ready ? { notes, words } : null, days, past, open };
  }
}

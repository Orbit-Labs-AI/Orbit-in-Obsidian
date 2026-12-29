import { start } from "../../contracts/config.ts";
import { net, surroundings, surroundingsChanged } from "../../contracts/services.ts";
import { days, messages, save, send, telemetryModule } from "../../contracts/telemetry.ts";
import { files, implement, leaving, operationEnded, thrown, type Context, type Tx, type Values } from "../../kernel/index.ts";
import { check, classOf, firstOf, floors, limits, reaction, route, waits, type Build, type Message } from "../../shared/usage.ts";
import { answered, cleared, counts, flagged, isOn, nothing, taken, type Counted } from "./rules.ts";
import { call, empty, fault, grouped, totals, type Sums } from "./tally.ts";

type Row = Omit<Values<typeof days>["days"][number], "sums"> & { readonly sums: Sums | null };
const hour = 3_600_000, day = hour * 24;
const iso = (ms: number) => new Date(ms).toISOString();
const date = (ms: number) => iso(ms).slice(0, 10);
const jitter = (ms: number) => crypto.getRandomValues(new Uint32Array(1))[0]! % ms;
const id = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");

class Sender {
  readonly #context: Context;
  readonly #build: Build;
  readonly #url: string;
  #rows: Row[];
  #counted: Counted;
  #request: AbortController | undefined;
  #writing: Promise<void> | undefined;
  #on = false;
  #ready = false;
  #dirty = false;

  constructor(context: Context, build: Build, to: string) {
    this.#context = context;
    this.#build = build;
    this.#url = to + route;
    const journal = context.own.get(days, "here");
    this.#rows = structuredClone(journal?.days ?? []) as Row[];
    this.#counted = journal?.counted ?? nothing;
    context.defer(() => this.#request?.abort());
    context.settings([send], () => this.refresh());
    context.live(start, {}, () => this.refresh());
    context.hear(surroundingsChanged, () => this.refresh());
    context.hear(operationEnded, event => {
      if (event.op.startsWith("telemetry.") || !build.operations.includes(event.op)) return;
      const sums = this.#today();
      if (!sums) return;
      call(sums, event, build);
      this.#changed();
    });
    context.hear(thrown, ({ where, error }) => {
      if (where.startsWith("telemetry")) return;
      const sums = this.#today();
      if (sums) this.#changed(fault(sums, where, error, build));
    });
    context.hear(leaving, () => this.#flush());
  }

  #enabled() {
    const choice = this.#context.setting(send);
    return isOn(typeof choice === "boolean" ? { value: choice, locked: false } : choice);
  }

  #canSend() {
    const c = this.#context;
    return this.#on && !c.signal.aborted && this.#enabled() && c.get(start, "here")?.told.includes(send.id)
      && c.has(surroundings) && c.use(surroundings).online && c.has(net) && c.use(net).online;
  }

  #changed(now = false) {
    const work = this.#context.work;
    if (now) work.once("write", "now", () => this.#flush());
    else if (!this.#dirty) work.after(300_000, "save", () => this.#flush());
    this.#dirty = true;
  }

  async #flush() {
    const c = this.#context;
    while (this.#writing) await this.#writing;
    if (c.signal.aborted) return;
    c.work.forget("save");
    this.#dirty = false;
    this.#writing = c.own.call(save, {}).then(() => {});
    try { await this.#writing; }
    finally { this.#writing = undefined; }
  }

  save(tx: Tx) {
    const journal = tx.get(days, "here");
    if (!journal && !this.#rows.length && this.#counted === nothing) return;
    const snapshot = { days: structuredClone(this.#rows), counted: this.#counted === nothing ? null : this.#counted };
    if (journal) tx.change(days, "here", snapshot);
    else tx.create(days, snapshot, { key: "here" });
  }

  list() {
    return this.#rows.map(({ day, version, state, settled, body, sums }) => ({
      day, version, state, body, ...(settled && { settled }), ...totals(sums ?? empty()),
    })).reverse();
  }

  #today() {
    if (!this.#on || !this.#enabled() || !counts(this.#build.version, this.#counted)) return;
    const today = date(this.#context.now());
    if (!this.#rows.some(row => row.state === "counting" && row.day === today)) this.refresh();
    return this.#rows.find(row => row.state === "counting")?.sums;
  }

  #waiting() {
    const today = date(this.#context.now());
    return this.#rows.find(row => row.state === "waiting" && row.day <= today);
  }

  #schedule(immediately = false) {
    const c = this.#context;
    c.work.forget("day");
    if (!this.#on || c.signal.aborted || this.#request) return;
    const now = c.now(), next = Date.parse(date(now)) + day + jitter(hour);
    const waiting = this.#canSend() && this.#waiting();
    if (!waiting && !counts(this.#build.version, this.#counted)) return;
    const attempt = waiting ? Math.max(now + (immediately ? 0 : 15_000 + jitter(45_000)), waiting.next ? Date.parse(waiting.next) : 0) : next;
    c.work.at(iso(Math.min(next, attempt)), "day", () => this.#ring());
  }

  refresh(begin = false) {
    if (begin) this.#ready = true;
    if (!this.#ready || this.#context.signal.aborted) return;
    const now = this.#context.now(), today = date(now), version = this.#build.version;
    this.#on = this.#enabled();
    const before = this.#rows;
    this.#rows = before.filter(row => row.settled ? Date.parse(row.settled) > now - 30 * day : Date.parse(row.day) >= Date.parse(today) - limits.keeps * day);
    let changed = before.length !== this.#rows.length;
    if (!this.#on) {
      this.#request?.abort();
      this.#context.work.forget("save");
      changed ||= this.#counted !== nothing || this.#rows.some(row => row.state === "waiting" || row.state === "counting");
      this.#counted = nothing;
      this.#rows = cleared(this.#rows).map(row => row.state === "unsure" && !row.settled ? { ...row, settled: iso(now) } : row);
    } else {
      this.#rows = this.#rows.map(row => {
        if (row.state !== "counting" || row.day === today && row.version === version) return row;
        changed = true;
        return { ...row, state: "waiting" };
      });
      if (counts(version, this.#counted) && !this.#rows.some(row => row.state === "counting")) {
        this.#rows.push({ day: today, version, state: "counting", sums: empty(), body: "", tries: 0 });
        this.#rows.sort((a, b) => a.day.localeCompare(b.day));
        this.#rows = this.#rows.slice(-90);
      }
    }
    if (changed) this.#changed(true);
    this.#schedule();
  }

  async #body(row: Row) {
    const c = this.#context, { app, system, carrier } = c.use(surroundings);
    let notes = 0, scanned = 0;
    if (c.has(files)) for (const file of c.use(files).all()) {
      if (!file.folder && /\.md$/i.test(file.path) && ++notes >= floors.notes.at(-1)!) break;
      if (++scanned % 1000 === 0) await c.work.breathe();
    }
    return JSON.stringify(flagged({
      v: 1, id: id(), day: row.day, version: row.version, app, system, carrier: carrier ?? "none",
      workspace: c.workspace.kind, notes: classOf(notes, floors.notes) as Message["notes"],
      first: firstOf(row.day, null), ...grouped(row.sums!, this.#build),
    }, this.#counted));
  }

  async #ring() {
    this.refresh();
    const c = this.#context, waiting = this.#waiting();
    if (!waiting || this.#request || !this.#canSend() || waiting.next && Date.parse(waiting.next) > c.now()) return;
    const request = this.#request = new AbortController();
    c.work.forget("day");
    let next = false;
    try {
      const body = waiting.body || await this.#body(waiting);
      if (request.signal.aborted || !this.#rows.includes(waiting)) return;
      const checked = check(body, version => version === waiting.version ? { ...this.#build, version } : undefined, date(c.now()));
      const row: Row = { ...waiting, body: checked.ok ? body : "", sums: null };
      this.#rows[this.#rows.indexOf(waiting)] = row;
      let status: number | null = 400;
      if (checked.ok) {
        await this.#flush();
        if (request.signal.aborted || !this.#canSend() || !this.#rows.includes(row)) return;
        c.work.after(30_000, "timeout", () => request.abort());
        try {
          const response = await c.use(net).fetch({
            url: this.#url, method: "POST", headers: { "content-type": "text/plain;charset=UTF-8" },
            body, most: 1024, why: send.id,
          }, request.signal);
          status = response.status;
        } catch {
          status = null;
        } finally {
          if (!c.signal.aborted) c.work.forget("timeout");
        }
        if (c.signal.aborted || !this.#on || !this.#enabled() || !this.#rows.includes(row)) return;
      }
      const answer = reaction(status), now = c.now();
      if (answer === "later") {
        this.#rows[this.#rows.indexOf(row)] = { ...row, tries: row.tries + 1, next: iso(now + (waits[row.tries] ?? 24) * hour) };
      } else {
        if (answer === "sent" && checked.ok) this.#counted = taken(this.#counted, checked.message);
        if (answer === "ended") this.#counted = { ...this.#counted, ended: row.version };
        this.#rows = answered(this.#rows, row, answer).map(item => item.body === row.body && !item.settled && item.state === answer ? { ...item, settled: iso(now) } : item);
        next = true;
      }
      await this.#flush();
    } finally {
      this.#request = undefined;
      if (!c.signal.aborted) this.#schedule(next);
    }
  }
}

export const sender = (build: Build, to: string) => implement(telemetryModule, context => {
  const client = new Sender(context, build, to);
  return {
    alarms: () => client.refresh(true),
    operations: { save: tx => client.save(tx), listMessages: (_, eye) => { eye.get(days, "here"); return client.list(); } },
    gives: {
      "telemetry.sent": (_, show) => show([{ kind: "act", id: "telemetry.sent", act: { opens: messages, name: telemetryModule.gives[1].name } }]),
      "telemetry.messages": async (screen, stay) => (await import("./view.ts")).draw(screen, stay),
    },
  };
});

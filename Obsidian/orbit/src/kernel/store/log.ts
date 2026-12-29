import { readLine, splitId, type Act, type ActId, type Seal } from "./act.ts";
import { writeWhole, type Host } from "./host.ts";
import type { Archive, Health } from "./record.ts";
import { Refusal } from "./schema.ts";
import { Seen } from "./seen.ts";

const NAME = /^log\/([a-z0-9-]{1,40})\/(?:([a-z0-9]{12,64})-([1-9]\d*)-([1-9]\d*)|joined)\.([0-9a-f]{20})\.jsonl$/;
async function discard(disk: Host["disk"], name: string): Promise<void> {
  if (await disk.read(name) !== undefined) await disk.remove(name);
}
const MANY = 16;
const ORIGIN = "kernel/origin.";
const FULL = 512 * 1024;
const LIMIT = 5_000_000;
const bytes = (text: string): number => new TextEncoder().encode(text).byteLength;
const size = (length: number): number => length < 8192 ? 0 : length < 65536 ? 1 : length < FULL ? 2 : 3;

interface File { readonly holds: Seen; readonly length: number; readonly joined?: number }
type Pending = Omit<Act, "act" | "after">;
const PURPOSE = "orbit/log/1\n";
interface Content { readonly acts: Act[]; readonly warning: string; readonly text: string }

export class Log {
  readonly #host: Host;
  readonly #device: string;
  readonly #stop: AbortSignal;
  readonly #nudge: () => void;
  #writer: string;
  #stored = 0;
  get writer(): string { return this.#writer; }
  get #limit(): number { return Math.min(LIMIT, this.#host.carrier?.most ?? LIMIT); }
  readonly files = new Map<string, File>();
  readonly unread = new Map<string, string>();
  readonly #queue: { draft: Pending; signal: AbortSignal | undefined; done(act: Act): void; fail(error: unknown): void }[] = [];
  readonly #joined = new Set<string>();
  readonly changed = new Set<string>();
  mine: ActId | undefined;
  #recoveredN = 0;
  copied = false;
  #staging = "";
  origins = new Seen();
  readonly #markers = new Set<string>();
  readonly captured = new Set<string>();
  #writing: Promise<void> | undefined;

  constructor(host: Host, device: string, stop: AbortSignal, nudge: () => void) {
    this.#host = host;
    this.#device = device;
    this.#stop = stop;
    this.#writer = host.random(12);
    this.#nudge = nudge;
  }

  owns(act: Act): boolean { return this.origins.has(act.act); }

  async retire(sums: readonly string[]): Promise<void> {
    for (const sum of sums) {
      await this.#host.local.remove(ORIGIN + sum);
      this.captured.delete(sum);
      this.#markers.delete(sum);
    }
  }

  get waiting(): number { return this.#queue.length; }

  append(draft: Pending, signal?: AbortSignal): Promise<Act> {
    const { promise, resolve, reject } = Promise.withResolvers<Act>();
    this.#queue.push({ draft, signal, done: resolve, fail: reject });
    this.#writing ??= this.#write();
    return promise;
  }
  async settle(): Promise<void> { while (this.#writing) await this.#writing; }

  async #write(): Promise<void> {
    await null;
    while (this.#queue.length && !this.#stop.aborted && !this.copied) {
      if (this.#queue[0]!.signal?.aborted) {
        this.#queue.shift()!.fail(new Refusal("cancelled", "cancelled before writing"));
        continue;
      }
      const from = this.#stored + 1, batch: Act[] = [], raw: string[] = [];
      let size = 0;
      try {
        for (const { draft, signal } of this.#queue) {
          if (signal?.aborted) break;
          const number = from + batch.length;
          const { v, ...rest } = draft;
          const act = { v, act: this.writer + "." + number, ...rest, ...(!this.#stored && !batch.length && this.mine && { after: this.mine }) };
          const line = JSON.stringify(act) + "\n";
          size += bytes(line);
          if (batch.length && size > Math.min(FULL, this.#limit)) break;
          if (typeof readLine(line) === "string") throw new Refusal("invalid", "this act could not be read again");
          batch.push(act);
          raw.push(line);
        }
        const { keys, disk, local } = this.#host;
        let sum: string, text: string, length: number;
        for (;;) {
          const lines = raw.join("");
          sum = await this.#hash(lines);
          const seal: Seal = { seal: keys?.id ?? "", of: batch.length, sum, ...(keys && { sig: await keys.sign(PURPOSE + lines) }) };
          text = lines + JSON.stringify(seal) + "\n";
          length = bytes(text);
          if (length <= this.#limit) break;
          if (batch.length === 1) throw new Refusal("too-large", "one signed act must fit in a carrier file");
          batch.pop(); raw.pop();
        }
        const to = from + batch.length - 1;
        const name = `log/${this.#device}/${this.writer}-${from}-${to}.${await this.#hash(text)}.jsonl`;
        this.#staging = name;
        await writeWhole(local, ORIGIN + sum, this.#device);
        if (batch.some((_, i) => this.#queue[i]!.signal?.aborted)) {
          await local.remove(ORIGIN + sum);
          continue;
        }
        try { await writeWhole(disk, name, text); } catch (error) {
          await discard(disk, name);
          await local.remove(ORIGIN + sum);
          throw error;
        }
        const holds = new Seen();
        holds.add(this.writer, from, to);
        this.origins.add(this.writer, from, to);
        this.captured.add(sum);
        this.files.set(name, { holds, length });
        this.changed.add(name);
        this.#stored = to;
        this.mine = batch.at(-1)!.act;
        this.#queue.splice(0, batch.length).forEach((item, i) => item.done(batch[i]!));
        void Promise.resolve().then(this.#nudge);
      } catch (error) {
        if (!(error instanceof Refusal)) { this.#writer = this.#host.random(12); this.#stored = 0; }
        for (const item of this.#queue.splice(0, Math.max(1, batch.length))) item.fail(error instanceof Refusal ? error : new Refusal("failed", String(error)));
      } finally { this.#staging = ""; }
    }
    for (const item of this.#queue.splice(0)) item.fail(new Refusal(this.copied ? "read-only" : "cancelled", "the store stopped"));
    this.#writing = undefined;
  }

  async #hash(text: string): Promise<string> { return (await this.#host.hash(text)).slice(0, 20); }

  async #read(name: string): Promise<Content | string> {
    let raw: string | undefined;
    try { raw = await this.#host.disk.read(name); } catch (error) { return `cannot be read: ${error instanceof Error ? error.message : String(error)}`; }
    if (raw === undefined) return "missing file";
    return this.#decode(name, raw, true);
  }

  async covered(removed: ReadonlyMap<string, string>, kept: ReadonlyMap<string, string>, signal: AbortSignal) {
    const covered = new Set<string>(), acts = new Set<string>();
    for (const files of [kept, removed]) for (const [path, raw] of files) {
      signal.throwIfAborted();
      if (!path.startsWith("Orbit/log/") || files === kept && removed.has(path)) continue;
      const content = await this.#decode(path.slice(6), raw, false);
      if (content.warning || !content.acts.length) continue;
      const device = path.split("/")[2]!;
      const keys = content.acts.map(act => device + ":" + JSON.stringify(act));
      if (files === kept) for (const key of keys) acts.add(key);
      else if (keys.every(key => acts.has(key))) covered.add(path);
    }
    return covered;
  }

  async #decode(name: string, raw: string, learn: boolean): Promise<Content> {
    const text = raw.replaceAll("\r\n", "\n"), sum = NAME.exec(name)?.[5];
    const damaged = !sum || await this.#hash(text) !== sum;
    const acts: Act[] = [], lines = text.split("\n"), broken = new Set<number>();
    let newer = 0, start = 0;
    const decoded = lines.map(readLine);
    for (const [i, seal] of decoded.entries()) {
      if (seal === "newer") newer++;
      if (typeof seal === "string" || !("seal" in seal)) continue;
      const begin = i - seal.of;
      if (begin < start || await this.#hash(lines.slice(begin, i).join("\n") + "\n") !== seal.sum) continue;
      for (let j = start; j < begin; j++) broken.add(j + 1);
      for (let j = begin; j < i; j++) {
        const entry = decoded[j]!;
        if (typeof entry !== "object" || !("act" in entry)) { if (entry !== "newer") broken.add(j + 1); continue; }
        acts.push(entry);
        if (learn && seal.sum && this.#markers.has(seal.sum)) {
          if (!this.owns(entry) && entry.n > this.#recoveredN) { this.mine = entry.act; this.#recoveredN = entry.n; }
          this.origins.add(...splitId(entry.act));
          this.captured.add(seal.sum);
        }
      }
      start = i + 1;
    }
    for (let j = start; j < lines.length - Number(text.endsWith("\n")); j++) broken.add(j + 1);
    const warning = [damaged && (sum ? "is cut or was changed" : "unrecognised log name"), broken.size && `invalid lines: ${[...broken].join(", ")}`,
      newer && `holds ${newer} acts of a newer Orbit`, !text.endsWith("\n") && "missing final line break"].filter(Boolean).join("; ");
    return { acts, warning, text };
  }

  #keep(name: string, content: Content | string): void {
    const warning = typeof content === "string" ? content : content.warning;
    if (warning) this.unread.set(name, warning); else this.unread.delete(name);
    if (typeof content === "string") { if (this.files.delete(name)) this.changed.add(name); return; }
    const holds = new Seen();
    for (const act of content.acts) holds.add(...splitId(act.act));
    const previous = this.files.get(name), length = bytes(content.text);
    if (!previous || previous.length !== length || holds.toString() !== previous.holds.toString()) this.changed.add(name);
    this.files.set(name, { holds, length, ...(name.includes("/joined.") && { joined: previous?.joined ?? this.#host.clock.now() }) });
  }

  async *look(changed?: Iterable<string>, audit = false): AsyncIterable<[string, Act[]]> {
    const names = new Set(changed ?? await this.#host.disk.list("log"));
    if (!changed) {
      for (const name of this.files.keys()) if (!names.has(name)) {
        if (name.startsWith(`log/${this.#device}/`)) {
          const found = await this.#read(name);
          if (found !== "missing file") {
            if (typeof found === "string") this.unread.set(name, found);
            continue;
          }
        }
        this.files.delete(name);
        this.changed.add(name);
      }
      for (const name of this.unread.keys()) if (!names.has(name)) this.unread.delete(name);
    }
    const fresh: string[] = [];
    for (const name of names) {
      if (name === this.#staging || !/\.jsonl$/i.test(name)) continue;
      if (!name.startsWith("log/") || name.split("/").some(part => !part || part === "." || part === ".." || /[\\\0]/.test(part))) { this.unread.set(name, "unrecognised log name"); continue; }
      if (changed || audit || !this.files.has(name) || this.unread.has(name)) fresh.push(name);
    }
    for (let i = 0; i < fresh.length; i += MANY) {
      const some = fresh.slice(i, i + MANY);
      const contents = await Promise.all(some.map(name => this.#read(name)));
      for (const [k, content] of contents.entries()) {
        const name = some[k]!;
        if (changed && content === "missing file") { if (this.files.delete(name)) this.changed.add(name); this.unread.delete(name); continue; }
        if (this.#host.device?.renew && !this.copied && name.startsWith(`log/${this.#device}/`) && typeof content !== "string"
          && content.acts.some(a => a.device === this.#device && !this.owns(a))) {
          this.copied = true;
          await this.#host.device.renew("copied");
        }
        this.#keep(name, content);
        if (typeof content !== "string") yield [name, content.acts];
      }
    }
  }

  async *all(failed?: () => void): AsyncIterable<readonly Act[]> {
    for (const name of [...this.files.keys()]) {
      const content = await this.#read(name);
      if (typeof content === "string") { this.unread.set(name, content); failed?.(); }
      else { if (!content.warning) this.unread.delete(name); yield content.acts; }
    }
  }

  async find(id: ActId): Promise<Act | undefined> { return (await this.findAll(new Set([id]))).get(id); }

  async findAll(ids: ReadonlySet<ActId>): Promise<Map<ActId, Act>> {
    const found = new Map<ActId, Act>();
    for (const [name, file] of [...this.files]) {
      if (found.size === ids.size) break;
      if (![...ids].some(id => !found.has(id) && file.holds.has(id))) continue;
      const content = await this.#read(name);
      if (typeof content !== "string") for (const act of content.acts) if (ids.has(act.act)) found.set(act.act, act);
    }
    return found;
  }

  async proven(id: ActId): Promise<boolean> {
    const { keys } = this.#host;
    for (const [name, file] of keys ? this.files : []) {
      if (!file.holds.has(id)) continue;
      const content = await this.#read(name);
      if (typeof content === "string") continue;
      const lines = content.text.split("\n"), found = lines.map(line => line ? readLine(line) : "broken");
      for (const [end, seal] of found.entries()) {
        if (typeof seal !== "object" || !("seal" in seal) || !seal.sig || end < seal.of) continue;
        const start = end - seal.of, act = content.acts.find(one => one.act === id);
        if (!act || !found.slice(start, end).some(one => typeof one === "object" && "act" in one && one.act === id)) continue;
        const group = lines.slice(start, end).join("\n") + "\n";
        if (await this.#hash(group) === seal.sum && await keys!.check(PURPOSE + group, { ...seal, sig: seal.sig }, act)) return true;
      }
    }
    return false;
  }

  #arrived(path: string, file: File): boolean {
    const sum = NAME.exec(path)?.[5];
    return !!sum && this.#host.carrier?.arrived({ path, bytes: file.length, sum }) === "yes";
  }

  held(): Health["held"] {
    return this.#own().flatMap(([path, file]) => {
      if (this.#arrived(path, file)) return [];
      const can = this.#host.carrier?.carries(path, file.length);
      return can?.yes === false ? [{ path, why: can.why, says: can.says }] : [];
    });
  }

  travel(id: ActId): Awaited<ReturnType<Archive["travel"]>> {
    const here = [...this.files].filter(([, file]) => file.holds.has(id));
    if (this.#host.carrier?.kind === "none") return { is: "only-here", says: { en: "No sync service is connected", zh: "尚未连接同步服务" } };
    if (here.some(([name, file]) => this.#arrived(name, file))) return { is: "elsewhere", says: { en: "Delivery confirmed", zh: "已确认送达" } };
    const held = this.held().find(item => here.some(([path]) => path === item.path));
    if (held) return { is: "held", says: held.says };
    return here.length && this.#host.carrier ? { is: "on-its-way", says: { en: "Awaiting confirmation", zh: "等待确认" } } : { is: "only-here", says: { en: "No delivery confirmed", zh: "尚未确认送达" } };
  }

  #own(): [string, File][] { return [...this.files].filter(([name]) => name.startsWith(`log/${this.#device}/`) && !this.unread.has(name)); }

  async tidy(): Promise<void> {
    const { carrier, disk, clock } = this.#host;
    if (!carrier || this.copied) return;
    const own = this.#own(), joined = own.filter(([name]) => name.includes("/joined."));
    const loose = own.filter(([, file]) => !joined.some(([, whole]) => whole.length > file.length && file.holds.within(whole.holds)));
    for (const [kind, files] of Map.groupBy(loose, ([, file]) => size(file.length))) {
      if (kind === 3 || files.length < MANY || (carrier.kind !== "none" && files.every(([path, file]) =>
        carrier.arrived({ path, bytes: file.length, sum: NAME.exec(path)![5]! }) === "never"))) continue;
      const parts: string[] = [];
      let length = 0;
      for (const [name, file] of files.sort(([a], [b]) => a < b ? -1 : 1)) {
        if (length + file.length > Math.min(2 * FULL, this.#limit)) continue;
        const content = await this.#read(name);
        if (typeof content === "string" || content.warning) { this.#keep(name, content); continue; }
        parts.push(content.text);
        length += file.length;
      }
      if (parts.length < 2) continue;
      const text = parts.join("");
      const name = `log/${this.#device}/joined.${await this.#hash(text)}.jsonl`;
      if (this.files.has(name) || this.unread.has(name)) continue;
      if (carrier.kind !== "none" && !carrier.carries(name, length).yes) continue;
      this.#joined.add(name);
      try { await writeWhole(disk, name, text); }
      catch (error) { await discard(disk, name); throw error; }
      this.#keep(name, await this.#read(name));
      if (!this.unread.has(name)) void Promise.resolve().then(this.#nudge);
    }
    for (const [name, whole] of this.#own()) {
      if (!name.includes("/joined.") || (carrier.kind !== "none" && !this.#arrived(name, whole))) continue;
      if (disk.keeps === "app" && (this.#joined.has(name) || clock.now() - (whole.joined ?? clock.now()) < 3600000)) continue;
      const held = this.#own().filter(([, file]) => file.length < whole.length && file.holds.within(whole.holds));
      if (!held.length) continue;
      const copy = await this.#read(name);
      if (typeof copy === "string" || copy.warning) { this.#keep(name, copy); continue; }
      for (const [old] of held) {
        const source = await this.#read(old);
        if (typeof source === "string" || source.warning || !copy.text.includes(source.text)) continue;
        await this.#host.disk.remove(old);
        this.files.delete(old);
        this.changed.add(old);
      }
    }
  }

  async clean(): Promise<void> {
    for (const path of await this.#host.local.list("kernel")) {
      if (path.startsWith(ORIGIN)) this.#markers.add(path.slice(ORIGIN.length));
      else if (path.startsWith("kernel/.origin.") && path.endsWith(".part")) await this.#host.local.remove(path);
    }
    if (this.#host.disk.writeWhole) return;
    const own = `log/${this.#device}/.`;
    for (const name of await this.#host.disk.list("log")) if (name.startsWith(own) && name.endsWith(".part")) await this.#host.disk.remove(name);
  }
}

import { readLine, splitId, type Act, type ActId, type Seal } from "./act.ts";
import { writeWhole, type Host } from "./host.ts";
import type { Archive, Health } from "./record.ts";
import { Refusal } from "./schema.ts";
import { Seen } from "./seen.ts";

const NAME = /^log\/([a-z0-9-]{1,40})\/(?:([a-z0-9]{12,64})-([1-9]\d*)-([1-9]\d*)|joined)\.([0-9a-f]{20})\.jsonl$/;
const MANY = 16;
const ORIGIN = "kernel/origin.";
const FULL = 512 * 1024;
const LIMIT = 5_000_000;
const bytes = (text: string): number => new TextEncoder().encode(text).byteLength;
const size = (length: number): number => length < 8192 ? 0 : length < 65536 ? 1 : length < FULL ? 2 : 3;

interface File { readonly holds: Seen; readonly length: number }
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
  readonly #queue: { act: Act; line: string; length: number; signal: AbortSignal | undefined; done(): void; fail(error: unknown): void }[] = [];
  #staging = "";
  #number = 0;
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

  nextId(): ActId { return `${this.writer}.${this.#number + 1}`; }

  append(act: Act, line: string, signal?: AbortSignal): Promise<void> {
    const length = bytes(line) + 1;
    if (length + 48 > this.#limit) throw new Refusal("invalid", "an act must fit in one carrier file");
    if (!act.key) this.#number++;
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    this.#queue.push({ act, line: `${line}\n`, length, signal, done: resolve, fail: reject });
    this.#writing ??= this.#write();
    return promise;
  }

  async settle(): Promise<void> { while (this.#writing) await this.#writing; }

  async #write(): Promise<void> {
    await null;
    while (this.#queue.length > 0 && !this.#stop.aborted) {
      if (this.#queue[0]!.signal?.aborted) {
        this.#queue.shift()!.fail(new Refusal("cancelled", "cancelled before writing"));
        continue;
      }
      let length = 0, count = 0;
      while (count < this.#queue.length && !this.#queue[count]!.signal?.aborted && (count === 0 || length + this.#queue[count]!.length + 64 <= Math.min(FULL, this.#limit))) length += this.#queue[count++]!.length;
      const batch = this.#queue.slice(0, count);
      try {
        const lines = batch.map(item => item.line).join("");
        const { keys } = this.#host;
        const sum = await this.#hash(lines);
        const seal: Seal = { seal: keys?.id ?? "", of: count, sum, ...(keys && { sig: await keys.sign(lines) }) };
        const text = `${lines}${JSON.stringify(seal)}\n`;
        const from = this.#stored + 1, to = this.#stored + count;
        const name = `log/${this.#device}/${this.writer}-${from}-${to}.${await this.#hash(text)}.jsonl`;
        const length = bytes(text);
        if (length > this.#limit) throw new Refusal("invalid", "the signed act is too large for sync");
        this.#staging = name;
        await writeWhole(this.#host.local, ORIGIN + sum, this.#device);
        await writeWhole(this.#host.disk, name, text);
        const holds = new Seen();
        for (const item of batch) { holds.add(...splitId(item.act.act)); this.origins.add(...splitId(item.act.act)); }
        this.captured.add(sum);
        this.files.set(name, { holds, length });
        this.#stored = to;
        this.#queue.splice(0, count);
        for (const item of batch) item.done();
        void Promise.resolve().then(this.#nudge);
      } catch (error) {
        this.#writer = this.#host.random(12);
        this.#number = this.#stored = 0;
        for (const item of this.#queue.splice(0)) item.fail(error instanceof Refusal ? error : new Refusal("failed", String(error)));
      } finally { this.#staging = ""; }
    }
    for (const item of this.#queue.splice(0)) item.fail(new Refusal("cancelled", "the store stopped"));
    this.#writing = undefined;
  }

  async #hash(text: string): Promise<string> { return (await this.#host.hash(text)).slice(0, 20); }

  async #read(name: string): Promise<Content | string> {
    let text: string;
    try { text = await this.#host.disk.read(name); } catch (error) { return `cannot be read: ${error instanceof Error ? error.message : String(error)}`; }
    if (text.includes("\r")) text = text.replaceAll("\r\n", "\n");
    const damaged = await this.#hash(text) !== NAME.exec(name)![5];
    if (damaged && !name.includes("/joined.")) return "is cut or was changed";
    const acts: Act[] = [], lines = text.split("\n"), broken: number[] = [];
    let newer = 0;
    for (const [i, line] of lines.entries()) {
      if (!line) continue;
      const found = readLine(line);
      if (found === "newer") newer++;
      else if (found === "broken") broken.push(i + 1);
      else if ("act" in found) { if (!damaged) acts.push(found); }
      else if (found.sum && (damaged || this.#markers.has(found.sum)) && found.of <= i) {
        const group = lines.slice(i - found.of, i);
        if (await this.#hash(group.join("\n") + "\n") === found.sum) {
          for (const entry of group.map(readLine)) if (typeof entry === "object" && "act" in entry) {
            if (damaged) acts.push(entry);
            if (this.#markers.has(found.sum)) { this.origins.add(...splitId(entry.act)); this.captured.add(found.sum); }
          }
        }
      }
    }
    const warning = [damaged && "is cut or was changed", broken.length && `invalid lines: ${broken.join(", ")}`, newer && `holds ${newer} acts of a newer Orbit`, !text.endsWith("\n") && "missing final line break"].filter(Boolean).join("; ");
    return { acts, warning, text };
  }

  #keep(name: string, content: Content | string): void {
    const warning = typeof content === "string" ? content : content.warning;
    if (warning) this.unread.set(name, warning); else this.unread.delete(name);
    if (typeof content === "string") { this.files.delete(name); return; }
    const holds = new Seen();
    for (const act of content.acts) holds.add(...splitId(act.act));
    this.files.set(name, { holds, length: bytes(content.text) });
  }

  async *look(changed?: Iterable<string>, audit = false): AsyncIterable<[string, Act[]]> {
    const names = new Set(changed ?? await this.#host.disk.list("log"));
    if (!changed) {
      for (const name of this.files.keys()) if (!names.has(name)) this.files.delete(name);
      for (const name of this.unread.keys()) if (!names.has(name)) this.unread.delete(name);
    }
    const fresh: string[] = [];
    for (const name of names) {
      if (name === this.#staging || !/\.jsonl$/i.test(name)) continue;
      if (!NAME.test(name)) { this.unread.set(name, "unrecognised log name"); continue; }
      if (changed || audit || !this.files.has(name) || this.unread.has(name)) fresh.push(name);
    }
    for (let i = 0; i < fresh.length; i += MANY) {
      const some = fresh.slice(i, i + MANY);
      const contents = await Promise.all(some.map(name => this.#read(name)));
      for (const [k, content] of contents.entries()) {
        const name = some[k]!;
        if (changed && typeof content === "string" && content.includes("ENOENT")) { this.files.delete(name); this.unread.delete(name); continue; }
        this.#keep(name, content);
        if (typeof content !== "string") yield [name, content.acts];
      }
    }
  }

  async *all(): AsyncIterable<readonly Act[]> {
    const names = [...this.files.keys()];
    for (const name of names) {
      const content = await this.#read(name);
      if (typeof content !== "string") yield content.acts;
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
      const at = found.findIndex(one => typeof one === "object" && "act" in one && one.act === id);
      const end = found.findIndex((one, i) => i > at && typeof one === "object" && "seal" in one);
      const seal = found[end] as Seal | undefined;
      if (at < 0 || !seal?.sig || end - seal.of > at || seal.of > end) continue;
      return keys!.check(`${lines.slice(end - seal.of, end).join("\n")}\n`, { ...seal, sig: seal.sig }, found[at] as Act);
    }
    return false;
  }

  #arrived(path: string, file: File): boolean {
    return this.#host.carrier?.arrived({ path, bytes: file.length, sum: NAME.exec(path)![5]! }) === "yes";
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
    const own = this.#own(), joined = own.filter(([name]) => name.includes("/joined."));
    const loose = own.filter(([, file]) => !joined.some(([, whole]) => whole.length > file.length && file.holds.within(whole.holds)));
    for (const [kind, files] of Map.groupBy(loose, ([, file]) => size(file.length))) {
      if (kind === 3 || files.length < MANY) continue;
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
      await writeWhole(this.#host.disk, name, text);
      this.#keep(name, await this.#read(name));
      if (!this.unread.has(name)) void Promise.resolve().then(this.#nudge);
    }
    for (const [name, whole] of this.#own()) {
      if (!name.includes("/joined.") || !this.#arrived(name, whole)) continue;
      const held = this.#own().filter(([, file]) => file.length < whole.length && file.holds.within(whole.holds));
      if (!held.length) continue;
      const copy = await this.#read(name);
      if (typeof copy === "string" || copy.warning) { this.#keep(name, copy); continue; }
      for (const [old] of held) {
        const source = await this.#read(old);
        if (typeof source === "string" || source.warning || !copy.text.includes(source.text)) continue;
        await this.#host.disk.remove(old);
        this.files.delete(old);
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

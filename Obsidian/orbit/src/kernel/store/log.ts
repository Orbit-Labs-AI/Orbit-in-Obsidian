import { readLine, splitId, type Act, type ActId, type Seal } from "./act.ts";
import { writeWhole, type Host } from "./host.ts";
import { Seen } from "./seen.ts";

const NAME = /^log\/([a-z0-9-]{1,40})\/(?:([a-z0-9]{12,64})-([1-9]\d*)-([1-9]\d*)|joined)\.([0-9a-f]{20})\.jsonl$/;
const MANY = 16;
const FULL = 512 * 1024;
const size = (length: number): number => length < 8192 ? 0 : length < 65536 ? 1 : length < FULL ? 2 : 3;

interface File { readonly holds: Seen; length: number }
interface Content { readonly acts: Act[]; readonly newer: number; readonly text: string }
export interface Joined { readonly name: string; readonly at: number }

export class Log {
  readonly #host: Host;
  readonly #device: string;
  readonly #stop: AbortSignal;
  readonly writer: string;
  readonly files = new Map<string, File>();
  readonly unread = new Map<string, string>();
  readonly joined = new Map<string, number>();
  readonly #queue: { readonly act: Act; readonly line: string; done(): void }[] = [];
  #number = 0;
  #writing: Promise<void> | undefined;
  failing: unknown;

  constructor(host: Host, device: string, stop: AbortSignal) {
    this.#host = host;
    this.#device = device;
    this.#stop = stop;
    this.writer = host.random(12);
  }

  get waiting(): number { return this.#queue.length; }

  nextId(): ActId { return `${this.writer}.${++this.#number}`; }

  append(act: Act, line: string): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    this.#queue.push({ act, line: `${line}\n`, done: resolve });
    this.#writing ??= this.#write();
    return promise;
  }

  async settle(): Promise<void> { while (this.#writing) await this.#writing; }

  async #write(): Promise<void> {
    await null;
    for (let tries = 0; this.#queue.length > 0 && !this.#stop.aborted;) {
      let length = 0, count = 0;
      while (count < this.#queue.length && (count === 0 || length + this.#queue[count]!.line.length <= FULL)) length += this.#queue[count++]!.line.length;
      const batch = this.#queue.slice(0, count);
      try {
        const lines = batch.map(item => item.line).join("");
        const { keys } = this.#host;
        const text = keys ? `${lines}${JSON.stringify({ seal: keys.id, of: count, sig: await keys.sign(lines) } satisfies Seal)}\n` : lines;
        const from = splitId(batch[0]!.act.act)[1], to = splitId(batch.at(-1)!.act.act)[1];
        const name = `log/${this.#device}/${this.writer}-${from}-${to}.${await this.#hash(text)}.jsonl`;
        await writeWhole(this.#host.disk, name, text);
        const holds = new Seen();
        holds.add(this.writer, from, to);
        this.files.set(name, { holds, length: text.length });
        this.failing = undefined;
        tries = 0;
        this.#queue.splice(0, count);
        for (const item of batch) item.done();
      } catch (error) {
        this.failing = error;
        await this.#host.clock.wait(Math.min(1000 * 2 ** tries++, 60_000), this.#stop);
      }
    }
    this.#writing = undefined;
  }

  async #hash(text: string): Promise<string> { return (await this.#host.hash(text)).slice(0, 20); }

  async #read(name: string): Promise<Content | string> {
    let text: string;
    try { text = await this.#host.disk.read(name); } catch (error) { return `cannot be read: ${error instanceof Error ? error.message : String(error)}`; }
    if (text.includes("\r")) text = text.replaceAll("\r\n", "\n");
    if (await this.#hash(text) !== NAME.exec(name)![5]) return "is cut or was changed";
    const acts: Act[] = [];
    let newer = 0;
    for (const line of text.split("\n")) {
      if (line === "") continue;
      const found = readLine(line);
      if (found === "newer") newer++;
      else if (found === "broken") return "holds a line that is no act";
      else if ("act" in found) acts.push(found);
    }
    return { acts, newer, text };
  }

  #keep(name: string, content: Content): void {
    const holds = new Seen();
    for (const act of content.acts) holds.add(...splitId(act.act));
    this.files.set(name, { holds, length: content.text.length });
  }

  async *look(seen: Seen): AsyncIterable<readonly Act[]> {
    const names = new Set((await this.#host.disk.list("log")).filter(name => NAME.test(name)));
    for (const name of this.files.keys()) if (!names.has(name)) this.files.delete(name);
    for (const name of this.unread.keys()) if (!names.has(name)) this.unread.delete(name);
    const fresh: string[] = [];
    for (const name of names) {
      if (this.files.has(name)) continue;
      const [, , writer, from, to] = NAME.exec(name)!;
      if (writer && seen.covers(writer, Number(from), Number(to))) {
        const holds = new Seen();
        holds.add(writer, Number(from), Number(to));
        this.files.set(name, { holds, length: 0 });
      } else fresh.push(name);
    }
    for (let i = 0; i < fresh.length; i += MANY) {
      const some = fresh.slice(i, i + MANY);
      const contents = await Promise.all(some.map(name => this.#read(name)));
      for (const [k, content] of contents.entries()) {
        if (typeof content === "string") { this.unread.set(some[k]!, content); continue; }
        if (content.newer) this.unread.set(some[k]!, `holds ${content.newer} acts of a newer Orbit`);
        else { this.unread.delete(some[k]!); this.#keep(some[k]!, content); }
        yield content.acts;
      }
    }
  }

  async *all(): AsyncIterable<readonly Act[]> {
    const names = [...this.files.keys(), ...this.unread.keys()], waiting = this.#queue.map(item => item.act);
    for (const name of names) {
      const content = await this.#read(name);
      if (typeof content !== "string") yield content.acts;
    }
    yield waiting;
  }

  async find(id: ActId): Promise<Act | undefined> { return (await this.findAll(new Set([id]))).get(id); }

  async findAll(ids: ReadonlySet<ActId>): Promise<Map<ActId, Act>> {
    const found = new Map(this.#queue.filter(item => ids.has(item.act.act)).map(item => [item.act.act, item.act]));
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
      if (at < 0 || !seal || end - seal.of > at) return false;
      return keys!.check(`${lines.slice(end - seal.of, end).join("\n")}\n`, seal, found[at] as Act);
    }
    return false;
  }

  #own(): [string, File][] { return [...this.files].filter(([name]) => name.startsWith(`log/${this.#device}/`)); }

  #loose(): [string, File][] {
    const own = this.#own();
    return own.filter(([name, file]) => !own.some(([other, whole]) => other !== name && whole.length > file.length && file.holds.within(whole.holds)));
  }

  async tidy(): Promise<void> {
    for (const [name, file] of this.#own()) if (!file.length) {
      const content = await this.#read(name);
      if (typeof content === "string") this.files.delete(name); else file.length = content.text.length;
    }
    for (const [kind, files] of Map.groupBy(this.#loose(), ([, file]) => size(file.length))) {
      if (kind === 3 || files.length < MANY) continue;
      const parts: string[] = [];
      let length = 0;
      for (const [name, file] of files.sort(([a], [b]) => a < b ? -1 : 1)) {
        const content = await this.#read(name);
        if (typeof content === "string" || length + file.length > 2 * FULL) continue;
        parts.push(content.text);
        length += content.text.length;
      }
      const text = parts.join("");
      const name = `log/${this.#device}/joined.${await this.#hash(text)}.jsonl`;
      if (this.files.has(name)) continue;
      await writeWhole(this.#host.disk, name, text);
      const content = await this.#read(name);
      if (typeof content === "string") { this.unread.set(name, content); continue; }
      this.#keep(name, content);
    }
    for (const [name] of this.#own()) if (name.includes("/joined.") && !this.joined.has(name)) this.joined.set(name, this.#host.clock.now());
    await this.#clear();
  }

  // Only a device removes its own files, and only when the joined file that holds them has gone out.
  async #clear(): Promise<void> {
    const DAY = 86_400_000;
    for (const [name, at] of this.joined) {
      const whole = this.files.get(name);
      if (!whole || !(this.#host.sent ? this.#host.sent(name) : Math.abs(this.#host.clock.now() - at) > DAY)) continue;
      const held = this.#own().filter(([old, file]) => old !== name && file.length < whole.length && file.holds.within(whole.holds));
      if (!held.length || typeof await this.#read(name) === "string") continue;
      for (const [old] of held) {
        await this.#host.disk.remove(old);
        this.files.delete(old);
        this.joined.delete(old);
      }
    }
  }

  async clean(): Promise<void> {
    const own = `log/${this.#device}/.`;
    for (const name of await this.#host.disk.list("log")) if (name.startsWith(own) && name.endsWith(".part")) await this.#host.disk.remove(name);
  }
}

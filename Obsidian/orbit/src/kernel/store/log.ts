import { readLine, splitId, type Act, type ActId, type Seal } from "./act.ts";
import { anonymous, wasUnpublished, writeWhole, type Host } from "./host.ts";
import { PrivateFolder } from "./private.ts";
import type { Archive, Health } from "./record.ts";
import { Refusal } from "./schema.ts";
import { Seen } from "./seen.ts";
import { Directory } from "./directory.ts";

const NAME = /^(?:private\/)?log\/([a-z0-9-]{1,40})\/(?:([a-z0-9]{12,64})-([1-9]\d*)-([1-9]\d*)|joined)\.([0-9a-f]{20})\.jsonl$/;
async function publish(disk: Host["disk"], name: string, text: string): Promise<void> {
  try { await writeWhole(disk, name, text); }
  catch (error) {
    if (error instanceof Refusal || wasUnpublished(error)) throw error;
    let saved;
    try { saved = await disk.read(name); }
    catch {
      throw new Refusal("uncertain", {
        en: "Orbit could not check whether the change was saved. Check the record before trying again.",
        zh: "Orbit 无法确认更改是否已保存。请先核对记录，再决定是否重试。",
      });
    }
    if (saved === text) return;
    if (saved !== undefined && text.startsWith(saved)) await disk.remove(name);
    throw error;
  }
}
const HIDDEN = "not-allowed: another person’s private work";
const MANY = 16;
const ORIGIN = "kernel/origin.";
const FULL = 512 * 1024;
const LIMIT = 5_000_000;
const bytes = (text: string): number => new TextEncoder().encode(text).byteLength;
const size = (length: number): number => length < 8192 ? 0 : length < 65536 ? 1 : length < FULL ? 2 : 3;

interface File { readonly directory?: Directory; readonly holds: Seen; readonly length: number; readonly joined?: number }
type Pending = Omit<Act, "act" | "after">;
const PURPOSE = "orbit/log/1\n";
interface Content { readonly acts: Act[]; readonly warning: string; readonly text: string }

class Writer {
  readonly folder: string;
  name: string;
  stored = 0;
  mine: ActId | undefined;
  recovered = 0;
  staging = "";
  writing: Promise<void> | undefined;
  readonly queue: { draft: Pending; signal: AbortSignal | undefined; done(act: Act): void; fail(error: unknown): void }[] = [];
  constructor(folder: string, name: string) { this.folder = folder; this.name = name; }
}

export class Log {
  readonly #host: Host;
  readonly #device: string;
  readonly #stop: AbortSignal;
  readonly #nudge: () => void;
  readonly shared: Writer;
  readonly personal = new Writer("private/log", "");
  readonly privacy: PrivateFolder;
  readonly groups = new Set<string>();
  linked: string | undefined;
  #warned = false;

  soloGroup(): string {
    if (!this.groups.size) this.groups.add(this.#host.random(24));
    return this.groups.values().next().value!;
  }

  #otherOnDevice(act: Act): boolean {
    const blocked = this.#host.profile?.others;
    if (!blocked) return false;
    return blocked.persons.includes(act.by.person)
      || (!!act.solo && blocked.groups.includes(act.solo))
      || !!act.link?.groups?.some(group => blocked.groups.includes(group));
  }

  #belongs(act: Act): boolean {
    if (this.#otherOnDevice(act)) return false;
    const owner = this.privacy.owner;
    if (owner === undefined || act.by.person === owner || act.by.person === this.linked) {
      if (act.solo) this.groups.add(act.solo);
      for (const group of act.link?.groups ?? []) this.groups.add(group);
      return true;
    }
    return !!act.solo && this.groups.has(act.solo);
  }
  #writer(path: string): Writer { return path.startsWith("private/") ? this.personal : this.shared; }
  #local = new Set<string>();
  #carried(writer: Writer): boolean { return writer !== this.personal || this.privacy.carried; }
  readonly files = new Map<string, File>();
  readonly unread = new Map<string, string>();
  get reported() { return [...this.unread].filter(([, reason]) => !reason.startsWith(HIDDEN)); }
  readonly #joined = new Set<string>();
  readonly changed = new Set<string>();
  copied = false;
  origins = new Seen();
  readonly #markers = new Set<string>();
  readonly captured = new Set<string>();

  constructor(host: Host, device: string, stop: AbortSignal, nudge: () => void, owner: string | undefined) {
    this.#host = host;
    this.#device = device;
    this.#stop = stop;
    this.shared = new Writer("log", host.random(12));
    this.privacy = new PrivateFolder(host, owner);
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

  get waiting(): number { return this.shared.queue.length + this.personal.queue.length; }

  append(draft: Pending, writer: Writer, signal?: AbortSignal): Promise<Act> {
    const { promise, resolve, reject } = Promise.withResolvers<Act>();
    writer.queue.push({ draft, signal, done: resolve, fail: reject });
    writer.writing ??= this.#write(writer);
    return promise;
  }
  async settle(): Promise<void> { while (this.shared.writing || this.personal.writing) await Promise.all([this.shared.writing, this.personal.writing]); }

  async #write(writer: Writer): Promise<void> {
    await null;
    while (writer.queue.length && !this.#stop.aborted && !this.copied) {
      if (writer.queue[0]!.signal?.aborted) {
        writer.queue.shift()!.fail(new Refusal("cancelled", "cancelled before writing"));
        continue;
      }
      const limit = Math.min(LIMIT, this.#carried(writer) ? this.#host.carrier?.most ?? LIMIT : LIMIT);
      writer.name ||= this.#host.random(12);
      const from = writer.stored + 1, batch: Act[] = [], raw: string[] = [];
      let size = 0;
      try {
        for (const { draft, signal } of writer.queue) {
          if (signal?.aborted) break;
          const number = from + batch.length;
          const { v, ...rest } = draft;
          const act = { v, act: writer.name + "." + number, ...rest, ...(!writer.stored && !batch.length && writer.mine && { after: writer.mine }) };
          const line = JSON.stringify(act) + "\n";
          size += bytes(line);
          if (batch.length && size > Math.min(FULL, limit)) break;
          if (typeof readLine(line) === "string") throw new Refusal("invalid", "this act could not be read again");
          batch.push(act);
          raw.push(line);
        }
        const { keys, local } = this.#host;
        let sum: string, text: string, length: number;
        for (;;) {
          const lines = raw.join("");
          sum = await this.#hash(lines);
          const seal: Seal = { seal: keys?.id ?? "", of: batch.length, sum, ...(keys && { sig: await keys.sign(PURPOSE + lines) }) };
          text = lines + JSON.stringify(seal) + "\n";
          length = bytes(text);
          if (length <= limit) break;
          if (batch.length === 1) throw new Refusal("too-large", "one signed act must fit in a carrier file");
          batch.pop(); raw.pop();
        }
        const to = from + batch.length - 1;
        const name = `${writer.folder}/${this.#device}/${writer.name}-${from}-${to}.${await this.#hash(text)}.jsonl`;
        if (this.#stop.aborted || writer.queue.slice(0, batch.length).some(item => item.signal?.aborted)) continue;
        writer.staging = name;
        await writeWhole(local, ORIGIN + sum, this.#device);
        let disk: Host["disk"] | undefined;
        try {
          disk = writer === this.personal ? await this.privacy.destination() : this.#host.disk;
          if (this.#stop.aborted || writer.queue.slice(0, batch.length).some(item => item.signal?.aborted)) {
            await local.remove(ORIGIN + sum);
            continue;
          }
          await publish(disk, name, text);
        } catch (error) {
          if (error instanceof Refusal && error.code === "uncertain") this.#markers.add(sum);
          else await local.remove(ORIGIN + sum);
          throw error;
        }
        const holds = new Seen();
        holds.add(writer.name, from, to);
        this.origins.add(writer.name, from, to);
        this.captured.add(sum);
        if (disk === local) this.#local.add(name);
        this.files.set(name, { holds, length, directory: Directory.of(batch) });
        this.changed.add(name);
        writer.stored = to;
        writer.mine = batch.at(-1)!.act;
        writer.queue.splice(0, batch.length).forEach((item, i) => item.done(batch[i]!));
        if (this.#carried(writer)) void Promise.resolve().then(this.#nudge);
      } catch (error) {
        if (!(error instanceof Refusal) || error.code === "uncertain") { writer.name = this.#host.random(12); writer.stored = 0; }
        for (const item of writer.queue.splice(0, Math.max(1, batch.length))) item.fail(error instanceof Refusal ? error : new Refusal("failed", writer === this.personal ? "the private change could not be saved" : String(error)));
      } finally { writer.staging = ""; }
    }
    for (const item of writer.queue.splice(0)) item.fail(new Refusal(this.copied ? "read-only" : "cancelled", "the store stopped"));
    writer.writing = undefined;
  }

  async #hash(text: string): Promise<string> { return (await this.#host.hash(text)).slice(0, 20); }

  async #read(name: string): Promise<Content | string> {
    let raw: string | undefined;
    const writer = this.#writer(name);
    try {
      if (writer === this.personal) raw = await this.#host.local.read(name);
      raw ??= await this.#host.disk.read(name);
    } catch (error) { return writer === this.personal ? "private file cannot be read" : `cannot be read: ${error instanceof Error ? error.message : String(error)}`; }
    return raw === undefined ? "missing file" : this.decode(name, raw, true);
  }
  async decode(name: string, raw: string, learn = false): Promise<Content> {
    const writer = this.#writer(name);
    const text = raw.replaceAll("\r\n", "\n"), sum = NAME.exec(name)?.[5];
    const damaged = !sum || await this.#hash(text) !== sum;
    const acts: Act[] = [], lines = text.split("\n"), broken = new Set<number>();
    let newer = 0, start = 0, foreign = "";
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
        if (writer === this.personal && !this.#belongs(entry)) { foreign = !this.#otherOnDevice(entry) && !this.#host.profile?.other && anonymous(entry.by.person) ? "not-allowed: unclaimed" : foreign || HIDDEN; continue; }
        acts.push(entry);
        if (learn && seal.sum && this.#markers.has(seal.sum)) {
          if (!this.owns(entry) && entry.n > writer.recovered) { writer.mine = entry.act; writer.recovered = entry.n; }
          this.origins.add(...splitId(entry.act));
          this.captured.add(seal.sum);
        }
      }
      start = i + 1;
    }
    for (let j = start; j < lines.length - Number(text.endsWith("\n")); j++) broken.add(j + 1);
    const warning = [foreign, damaged && (sum ? "is cut or was changed" : "unrecognised log name"), broken.size && `invalid lines: ${[...broken].join(", ")}`,
      newer && `holds ${newer} acts of a newer Orbit`, !text.endsWith("\n") && "missing final line break"].filter(Boolean).join("; ");
    return { acts, warning, text };
  }

  #report(name: string, content: Content | string): void {
    const warning = typeof content === "string" ? content : content.warning;
    if (warning) this.unread.set(name, warning); else this.unread.delete(name);
  }

  #keep(name: string, content: Content | string): void {
    this.#report(name, content);
    if (typeof content === "string") { if (this.files.delete(name)) this.changed.add(name); return; }
    const holds = new Seen();
    for (const act of content.acts) holds.add(...splitId(act.act));
    const previous = this.files.get(name), length = bytes(content.text);
    if (previous?.directory && previous.length === length && holds.toString() === previous.holds.toString() && !content.warning) return;
    this.changed.add(name);
    this.files.set(name, { holds, length, directory: Directory.of(content.acts), ...(name.includes("/joined.") && { joined: previous?.joined ?? this.#host.clock.now() }) });
  }

  async #list(skipped?: (path: string) => void): Promise<string[]> {
    const { disk, local } = this.#host;
    const vault = disk.logs ? [disk.logs(skipped)] : [disk.list(this.shared.folder), disk.list(this.personal.folder)];
    const [here, ...folders] = await Promise.all([local.list(this.personal.folder), ...vault]);
    this.#local = new Set(here);
    return [here, ...folders].flat();
  }

  async *look(changed?: Iterable<string>, audit = false): AsyncIterable<[string, Act[]]> {
    const skipped: string[] = [];
    const before = this.groups.size, names = new Set(changed ?? await this.#list(path => skipped.push(path)));
    const omitted = (name: string) => skipped.some(prefix => !prefix || name === prefix || name.startsWith(prefix + "/"));
    if (!changed) {
      for (const name of this.files.keys()) if (!names.has(name)) {
        if (omitted(name)) {
          if (!this.unread.has(name)) this.unread.set(name, "cannot be read");
          continue;
        }
        if (name.startsWith(`${this.#writer(name).folder}/${this.#device}/`)) {
          const found = await this.#read(name);
          if (found !== "missing file") {
            this.#report(name, found);
            continue;
          }
        }
        this.files.delete(name);
        this.changed.add(name);
      }
      for (const name of this.unread.keys()) if (!names.has(name) && !this.files.has(name) && !omitted(name)) this.unread.delete(name);
    }
    const fresh: string[] = [];
    for (const name of names) {
      if (name === this.#writer(name).staging || !/\.jsonl$/i.test(name)) continue;
      if (!name.startsWith(this.#writer(name).folder + "/") || name.split("/").some(part => !part || part === "." || part === ".." || /[\\\0]/.test(part))) { this.unread.set(name, "unrecognised log name"); continue; }
      if (changed || audit || !this.files.get(name)?.directory || this.unread.has(name)) fresh.push(name);
    }
    for (let i = 0; i < fresh.length; i += MANY) {
      const some = fresh.slice(i, i + MANY);
      const contents = await Promise.all(some.map(name => this.#read(name)));
      for (const [k, content] of contents.entries()) {
        const name = some[k]!;
        if (changed && content === "missing file") { if (this.files.delete(name)) this.changed.add(name); this.unread.delete(name); continue; }
        if (this.#host.device?.renew && !this.copied && name.startsWith(`${this.#writer(name).folder}/${this.#device}/`) && typeof content !== "string"
          && content.acts.some(a => a.device === this.#device && !this.owns(a))) {
          this.copied = true;
          await this.#host.device.renew("copied");
        }
        this.#keep(name, content);
        if (typeof content !== "string") yield [name, content.acts];
      }
    }
    if (this.privacy.owner === undefined || !this.unread.size) return;
    const unknown = [...this.unread].filter(([, why]) => why.startsWith("not-allowed:")).map(([path]) => path);
    if (!unknown.length) return;
    if (before !== this.groups.size) yield* this.look(unknown);
    else if (!this.#warned && unknown.some(path => !this.unread.get(path)!.startsWith(HIDDEN))) {
      this.#warned = true;
      this.#host.privacy?.tell?.({
        en: "Some work in Orbit/private/ is hidden because Orbit cannot confirm it belongs to you. The files are unchanged.",
        zh: "Orbit 无法确认 Orbit/private/ 中的部分内容归你所有，已将其隐藏。文件未作更改。",
      });
    }
  }

  async reindex(name: string): Promise<Directory | undefined> {
    const file = this.files.get(name);
    if (!file) return;
    const content = await this.#read(name);
    if (typeof content === "string" || this.files.get(name) !== file) return;
    const directory = Directory.of(content.acts);
    this.files.set(name, { ...file, directory });
    this.changed.add(name);
    return directory;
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
    return !!sum && this.#carried(this.#writer(path)) && this.#host.carrier?.arrived({ path, bytes: file.length, sum }) === "yes";
  }

  held(): Health["held"] {
    return [this.shared, this.personal].flatMap(w => this.#carried(w) ? this.#own(w) : []).flatMap(([path, file]) => {
      if (this.#arrived(path, file)) return [];
      const can = this.privacy.carries(path, file.length);
      return can?.yes === false ? [{ path, why: can.why, says: can.says }] : [];
    });
  }

  travel(id: ActId): Awaited<ReturnType<Archive["travel"]>> {
    const here = [...this.files].filter(([, file]) => file.holds.has(id));
    if (here.some(([name]) => this.#local.has(name) || !this.#carried(this.#writer(name)))) return { is: "only-here", says: { en: "Private on this device", zh: "仅保存在这台设备上" } };
    if (this.#host.carrier?.kind === "none") return { is: "only-here", says: { en: "No sync service is connected", zh: "尚未连接同步服务" } };
    if (here.some(([name, file]) => this.#arrived(name, file))) return { is: "elsewhere", says: { en: "Delivery confirmed", zh: "已确认送达" } };
    const held = this.held().find(item => here.some(([path]) => path === item.path));
    if (held) return { is: "held", says: held.says };
    return here.length && this.#host.carrier ? { is: "on-its-way", says: { en: "Awaiting confirmation", zh: "等待确认" } } : { is: "only-here", says: { en: "No delivery confirmed", zh: "尚未确认送达" } };
  }

  #own(writer: Writer): [string, File][] { return [...this.files].filter(([name]) => name.startsWith(`${writer.folder}/${this.#device}/`) && !this.unread.has(name) && !this.#local.has(name)); }

  async tidy(): Promise<void> {
    for (const writer of [this.shared, this.personal]) await this.#tidy(writer);
  }
  async #tidy(writer: Writer): Promise<void> {
    const { carrier, clock, disk } = this.#host;
    if (!carrier || this.copied || !this.#carried(writer)) return;
    const own = this.#own(writer), joined = own.filter(([name]) => name.includes("/joined."));
    const loose = own.filter(([, file]) => !joined.some(([, whole]) => whole.length > file.length && file.holds.within(whole.holds)));
    for (const [kind, files] of Map.groupBy(loose, ([, file]) => size(file.length))) {
      if (kind === 3 || files.length < MANY || (carrier.kind !== "none" && files.every(([path, file]) =>
        carrier.arrived({ path, bytes: file.length, sum: NAME.exec(path)![5]! }) === "never"))) continue;
      const parts: string[] = [];
      let length = 0;
      for (const [name, file] of files.sort(([a], [b]) => a < b ? -1 : 1)) {
        if (length + file.length > Math.min(2 * FULL, Math.min(LIMIT, carrier.most))) continue;
        const content = await this.#read(name);
        if (typeof content === "string" || content.warning) { this.#keep(name, content); continue; }
        parts.push(content.text);
        length += file.length;
      }
      if (parts.length < 2) continue;
      const text = parts.join("");
      const name = `${writer.folder}/${this.#device}/joined.${await this.#hash(text)}.jsonl`;
      if (this.files.has(name) || this.unread.has(name)) continue;
      if (carrier.kind !== "none" && !carrier.carries(name, length).yes) continue;
      this.#joined.add(name);
      await publish(disk, name, text);
      this.#keep(name, await this.#read(name));
      if (!this.unread.has(name)) void Promise.resolve().then(this.#nudge);
    }
    for (const [name, whole] of this.#own(writer)) {
      if (!name.includes("/joined.") || (carrier.kind !== "none" && !this.#arrived(name, whole))) continue;
      if (disk.keeps === "app" && (this.#joined.has(name) || clock.now() - (whole.joined ?? clock.now()) < 3600000)) continue;
      const held = this.#own(writer).filter(([, file]) => file.length < whole.length && file.holds.within(whole.holds));
      if (!held.length) continue;
      const copy = await this.#read(name);
      if (typeof copy === "string" || copy.warning) { this.#keep(name, copy); continue; }
      for (const [old] of held) {
        const source = await this.#read(old);
        if (typeof source === "string" || source.warning || !copy.text.includes(source.text)) continue;
        await disk.remove(old);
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
    if (this.#host.disk.writeWhole && this.#host.local.writeWhole) return;
    for (const name of await this.#list()) {
      const writer = this.#writer(name);
      if (name.startsWith(`${writer.folder}/${this.#device}/.`) && name.endsWith(".part")) await (this.#local.has(name) ? this.#host.local : this.#host.disk).remove(name);
    }
  }
}

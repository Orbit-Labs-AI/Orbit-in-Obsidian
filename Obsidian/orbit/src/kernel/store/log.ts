import { privateFolder } from "../../shared/orbit-root.ts";
import { readLine, splitId, type Act, type ActId, type Seal } from "./act.ts";
import { targetKey, type PendingEraseDeviceInfo, type RedactResult } from "./erase.ts";
import { ATTEST_OPS, type EraseRights, type KeyVouch } from "./erase-auth.ts";
import { anonymous, wasUnpublished, writeWhole, type Host } from "./host.ts";
import { PrivateFolder } from "./private.ts";
import type { Archive, Health } from "./record.ts";
import { Refusal } from "./schema.ts";
import { Seen } from "./seen.ts";
import { Directory } from "./directory.ts";
import { rewriteLog, SCRUBBED, withoutCollections, type Reseal } from "./scrub-legacy.ts";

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
        zh: "Orbit 无法确认修改是否已保存。请先核对记录，再决定是否重试。",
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
interface Content {
  readonly acts: Act[];
  readonly warning: string;
  readonly text: string;
  readonly checksum: string | undefined;
  readonly damaged: boolean;
}

export const logChecksum = (path: string) => NAME.exec(path)?.[5];

export async function decodeLog(
  name: string,
  raw: string,
  hash: Host["hash"],
  accept?: (act: Act, seal: Seal, previous: string, group: string, damaged: boolean, groupHash?: string) => Promise<string | undefined> | string | undefined,
): Promise<Content> {
  const shortHash = async (text: string) => (await hash(text)).slice(0, 20);
  const text = raw.replaceAll("\r\n", "\n"), sum = logChecksum(name);
  const damaged = !sum || await shortHash(text) !== sum;
  const acts: Act[] = [], lines = text.split("\n"), broken = new Set<number>();
  let newer = 0, start = 0, foreign = "";
  const decoded = lines.map(readLine);
  for (const [i, seal] of decoded.entries()) {
    if (seal === "newer") newer++;
    if (typeof seal === "string" || !("seal" in seal)) continue;
    const begin = i - seal.of;
    if (begin < start) continue;
    const group = lines.slice(begin, i).join("\n") + "\n";
    const groupHash = await hash(group);
    if (groupHash.slice(0, 20) !== seal.sum) continue;
    for (let j = start; j < begin; j++) broken.add(j + 1);
    for (let j = begin; j < i; j++) {
      const entry = decoded[j]!;
      if (typeof entry !== "object" || !("act" in entry)) { if (entry !== "newer") broken.add(j + 1); continue; }
      const checked = accept?.(entry, seal, foreign, group, damaged, groupHash);
      const denied = typeof checked === "object" && checked !== null ? await checked : checked;
      if (denied) { foreign = denied; continue; }
      acts.push(entry);
    }
    start = i + 1;
  }
  for (let j = start; j < lines.length - Number(text.endsWith("\n")); j++) broken.add(j + 1);
  const warning = [foreign, damaged && (sum ? "is cut or was changed" : "unrecognised log name"), broken.size && `invalid lines: ${[...broken].join(", ")}`,
    newer && `holds ${newer} acts of a newer Orbit`, !text.endsWith("\n") && "missing final line break"].filter(Boolean).join("; ");
  return { acts, warning, text, checksum: sum, damaged };
}

class Writer {
  readonly folder: string;
  name: string;
  stored = 0;
  mine: ActId | undefined;
  recovered = 0;
  readonly staging = new Set<string>();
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
  readonly pendingRemovals = new Set<string>();
  readonly signed = new WeakSet<Act>();
  rights: EraseRights | undefined;
  readonly changed = new Set<string>();
  copied = false;
  origins = new Seen();
  readonly #markers = new Set<string>();
  readonly captured = new Set<string>();

  readonly signers = new WeakMap<Act, string>();
  readonly groupSums = new WeakMap<Act, string>();
  readonly #internedKeys = new Map<string, string>();
  readonly #verifiedSeals = new Map<string, boolean>();
  readonly justWritten = new WeakSet<Act>();
  checkWriter?: (act: Act) => boolean;
  /** Ranks copies of one act that share an ID: an admitted or proven copy never loses to an unproven or refused one. */
  admit?: (act: Act) => boolean | number;
  taken?: (id: ActId) => boolean;
  #internKey(key: string): string {
    const kept = this.#internedKeys.get(key);
    if (kept !== undefined) return kept;
    if (this.#internedKeys.size < 2000) this.#internedKeys.set(key, key);
    return key;
  }
  syncSettingOff?: () => boolean;
  readonly #view: (act: Act, mine: boolean) => Act | undefined;
  constructor(host: Host, device: string, stop: AbortSignal, nudge: () => void, owner: string | undefined, view: (act: Act, mine: boolean) => Act | undefined) {
    this.#view = view;
    this.#host = host;
    this.#device = device;
    this.#stop = stop;
    this.shared = new Writer("log", host.random(12));
    this.privacy = new PrivateFolder(host, owner);
    this.#nudge = nudge;
  }

  owns(act: Act): boolean { return this.origins.has(act.act); }

  /** Whether another installation with this device's identity wrote this act. In a team anybody can put a file into the shared folder, so there only this device's own key shows it. */
  #fromCopy(name: string, act: Act): boolean {
    if (act.device !== this.#device || this.owns(act)) return false;
    if (this.#writer(name) === this.personal || !this.checkWriter) return true;
    const key = this.#host.keys?.id;
    return key !== undefined && this.signers.get(act) === key;
  }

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
      for (let turn = 0; turn < 32 && this.taken?.(writer.name + "." + (writer.stored + 1)); turn++) {
        writer.name = this.#host.random(12);
        writer.stored = 0;
      }
      const from = writer.stored + 1, batch: Act[] = [], raw: string[] = [];
      let size = 0, staged = "";
      try {
        for (let i = 0; i < writer.queue.length; i++) {
          const item = writer.queue[i]!;
          if (item.signal?.aborted) break;
          const number = from + batch.length;
          const { v, ...rest } = item.draft;
          const act = { v, act: writer.name + "." + number, ...rest, ...(!writer.stored && !batch.length && writer.mine && { after: writer.mine }) };
          let line: string;
          try { line = JSON.stringify(act) + "\n"; }
          catch { writer.queue.splice(i--, 1); item.fail(new Refusal("invalid", "this act could not be read again")); continue; }
          if (typeof readLine(line) === "string") {
            writer.queue.splice(i--, 1);
            item.fail(new Refusal("invalid", "this act could not be read again"));
            continue;
          }
          const next = size + bytes(line);
          if (batch.length && next > Math.min(FULL, limit)) break;
          size = next;
          batch.push(act);
          raw.push(line);
        }
        if (!batch.length) continue;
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
        writer.staging.add(staged = name);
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
        for (const act of batch) {
          this.justWritten.add(act);
          if (keys) this.signers.set(act, this.#internKey(keys.id));
          else if (writer === this.shared) this.groupSums.set(act, sum);
        }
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
      } finally { writer.staging.delete(staged); }
    }
    for (const item of writer.queue.splice(0)) item.fail(new Refusal(this.copied ? "read-only" : "cancelled", "the store stopped"));
    writer.writing = undefined;
  }

  async #hash(text: string): Promise<string> { return (await this.#host.hash(text)).slice(0, 20); }
  fullHash(text: string): Promise<string> { return this.#host.hash(text); }

  async *sharedChanges(targets: ReadonlyMap<string, unknown>, handovers?: Act[], vouches?: KeyVouch, signed: WeakSet<Act> = this.signed): AsyncIterable<Act> {
    for (const name of this.files.keys()) {
      if (!name.startsWith("log/")) continue;
      const content = await this.#read(name, targets, vouches, signed);
      if (typeof content === "string" || content.warning) continue;
      for (const act of content.acts) {
        if (handovers && ATTEST_OPS.has(act.op) && !act.by.agent && signed.has(act)) handovers.push(act);
        if (!act.erase && (!act.redacted || signed.has(act)) &&
          act.do.some(change => targets.has(targetKey(change)))) yield act;
      }
    }
  }

  async sharedMarkers(ids: ReadonlySet<ActId>, vouches?: KeyVouch, signed: WeakSet<Act> = this.signed): Promise<Act[]> {
    const found = new Map<ActId, Act>();
    for (const [name, file] of [...this.files]) {
      if (!name.startsWith("log/")) continue;
      if (found.size === ids.size) break;
      if (![...ids].some(id => !found.has(id) && file.holds.has(id))) continue;
      const content = await this.#read(name, undefined, vouches, signed);
      if (typeof content === "string" || content.warning) continue;
      for (const act of content.acts) if (act.erase && ids.has(act.act)) found.set(act.act, act);
    }
    return [...found.values()];
  }

  /** The shared acts of a device that this key has signed, as far as they are here. No number stands for one that is missing. */
  async signedBy(device: string, key: string): Promise<Seen> {
    const held = new Seen();
    for (const name of [...this.files.keys()]) if (name.startsWith(`${this.shared.folder}/${device}/`)) {
      const content = await this.#read(name, undefined, undefined, undefined, true);
      if (typeof content !== "string") for (const act of content.acts) if (act.device === device && this.signers.get(act) === key) held.add(...splitId(act.act));
    }
    return held;
  }

  async #read(name: string, verify?: ReadonlyMap<string, unknown> | true, vouches?: KeyVouch, signed?: WeakSet<Act>, every?: true): Promise<Content | string> {
    let raw: string | undefined;
    const writer = this.#writer(name);
    try {
      if (writer === this.personal) raw = await this.#host.local.read(name);
      raw ??= await this.#host.disk.read(name);
    } catch (error) { return writer === this.personal ? "private file cannot be read" : `cannot be read: ${error instanceof Error ? error.message : String(error)}`; }
    return raw === undefined ? "missing file" : this.decode(name, raw, true, verify, vouches, signed, every);
  }
  async decode(name: string, raw: string, learn = false, verify?: ReadonlyMap<string, unknown> | true, vouches: KeyVouch | undefined = this.rights?.vouches, signed: WeakSet<Act> = this.signed, every?: true): Promise<Content> {
    const writer = this.#writer(name), fileDevice = NAME.exec(name)?.[1];
    const checks = new Map<Seal, Promise<boolean>>(), pending: Promise<void>[] = [];
    const content = await decodeLog(name, raw, text => this.#host.hash(text), (entry, seal, previous, group, damaged, groupHash) => {
      const keys = this.#host.keys;
      if (learn && writer === this.shared) {
        if (keys && seal.sig && (every || this.checkWriter?.(entry))) {
          const sealKey = keys.authentic && groupHash ? `${seal.seal}|${seal.sig}|${groupHash}` : undefined;
          const cached = sealKey !== undefined ? this.#verifiedSeals.get(sealKey) : undefined;
          if (cached !== undefined) {
            if (cached) this.signers.set(entry, this.#internKey(seal.seal));
          } else {
            const proof = { ...seal, sig: seal.sig };
            let valid = keys.authentic ? checks.get(seal) : undefined;
            if (!valid) {
              valid = (keys.authentic ? keys.authentic(PURPOSE + group, proof) : keys.check(PURPOSE + group, proof, entry)).catch(() => false);
              if (keys.authentic) {
                checks.set(seal, valid);
                if (sealKey !== undefined) {
                  void valid.then(ok => {
                    if (this.#verifiedSeals.size >= 100_000) this.#verifiedSeals.clear();
                    this.#verifiedSeals.set(sealKey, ok);
                  });
                }
              }
            }
            pending.push(valid.then(ok => { if (ok) this.signers.set(entry, this.#internKey(seal.seal)); }));
          }
        } else if (!seal.sig && seal.sum) {
          this.groupSums.set(entry, seal.sum);
        }
      }
      if (writer === this.personal && !this.#belongs(entry)) return !this.#otherOnDevice(entry) && !this.#host.profile?.other && anonymous(entry.by.person) ? "not-allowed: unclaimed" : previous || HIDDEN;
      const finish = (): undefined => {
        if (learn && seal.sum && this.#markers.has(seal.sum)) {
          if (!this.owns(entry) && entry.n > writer.recovered) { writer.mine = entry.act; writer.recovered = entry.n; }
          this.origins.add(...splitId(entry.act));
          this.captured.add(seal.sum);
        }
        return undefined;
      };
      if (!damaged && writer === this.shared && seal.seal && seal.sig && entry.device === fileDevice && this.#host.keys &&
        (entry.erase || entry.redacted || verify === true || verify && (ATTEST_OPS.has(entry.op) || entry.do.some(c => c.made && verify.has(targetKey(c)))))) {
        return this.#host.keys.check(PURPOSE + group, { ...seal, sig: seal.sig }, entry, vouches).then(ok => {
          if (ok) signed.add(entry);
          return finish();
        });
      }
      return finish();
    });
    await Promise.all(pending);
    return content;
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
      if (this.#writer(name).staging.has(name) || !/\.jsonl$/i.test(name)) continue;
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
          && content.acts.some(act => this.#fromCopy(name, act))) {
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
        en: `Some work in ${privateFolder} is hidden because Orbit cannot confirm it belongs to you. The files are unchanged.`,
        zh: `Orbit 无法确认 ${privateFolder} 中的部分内容归你所有，已将其隐藏。文件未作更改。`,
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
    for await (const [acts, mine] of this.#contents(failed)) yield acts.flatMap(act => this.#view(act, mine) ?? []);
  }
  /** What was written into one collection of the team, also twice under one ID, with who may answer for it: a private act needs nobody. */
  async *written(collection: string, failed: () => void): AsyncIterable<readonly [act: Act, mine: boolean][]> {
    for await (const [acts, mine] of this.#contents(failed, collection)) yield acts.flatMap(act => {
      const shown = !act.do.some(change => change.in === collection) ? undefined : mine ? this.#view(act, true) : act;
      return shown ? [[shown, mine] as [Act, boolean]] : [];
    });
  }
  async *#contents(failed?: () => void, collection?: string): AsyncIterable<readonly [acts: readonly Act[], mine: boolean]> {
    for (const name of [...this.files.keys()]) {
      const directory = this.files.get(name)?.directory;
      if (collection && directory) {
        const rows = await directory.select(this.#host.local, undefined, () => this.reindex(name));
        if (!rows.some(([, records]) => records.some(([of]) => of === collection))) continue;
      }
      const content = await this.#read(name);
      if (typeof content === "string") {
        if (this.files.has(name)) this.unread.set(name, content);
        failed?.();
      } else {
        if (!content.warning) this.unread.delete(name);
        yield [content.acts, this.#writer(name) === this.personal];
      }
    }
  }

  async find(id: ActId): Promise<Act | undefined> { return (await this.findAll(new Set([id]))).get(id); }

  async ownUnsignedGroups(person: string): Promise<readonly string[]> {
    const sums = new Set<string>();
    for (const name of [...this.files.keys()]) {
      if (!name.startsWith(`${this.shared.folder}/`)) continue;
      const fileDevice = NAME.exec(name)?.[1];
      if (!fileDevice) continue;
      let raw: string | undefined;
      try { raw = await this.#host.disk.read(name); } catch { continue; }
      if (raw === undefined) continue;
      const bySeal = new Map<Seal, Act[]>();
      await decodeLog(name, raw, text => this.#host.hash(text), (entry, seal) => {
        if (seal.sig || !seal.sum) return undefined;
        let list = bySeal.get(seal);
        if (!list) bySeal.set(seal, list = []);
        list.push(entry);
        return undefined;
      });
      for (const [seal, groupActs] of bySeal) {
        if (!groupActs.length || !seal.sum) continue;
        const owned = groupActs.every(act => {
          if (act.by.person !== person && act.by.person !== "me") return false;
          if (act.device !== fileDevice) return false;
          return this.owns(act);
        });
        if (owned) sums.add(seal.sum);
      }
    }
    return [...sums].sort();
  }

  async findAll(ids: ReadonlySet<ActId>, prefer?: (act: Act) => boolean | number): Promise<Map<ActId, Act>> {
    const score = (act: Act): number => {
      if (!admit) return 1;
      const value = admit(act);
      return typeof value === "number" ? value : value ? 1 : 0;
    };
    const found = new Map<ActId, Act>(), rank = new Map<ActId, number>(), partial = new Set<ActId>(), admit = prefer ?? this.admit;
    const need = (id: ActId) => !found.has(id) || partial.has(id) || (admit !== undefined && (rank.get(id) ?? 0) < 3);
    for (const [name, file] of [...this.files]) {
      if (![...ids].some(need)) break;
      if (![...ids].some(id => need(id) && file.holds.has(id))) continue;
      const content = await this.#read(name);
      if (typeof content !== "string") for (const act of content.acts) if (ids.has(act.act)) {
        const seen = this.#view(act, this.#writer(name) === this.personal);
        if (!seen) continue;
        const prev = found.get(act.act), ok = score(seen), prevOk = rank.get(act.act) ?? -1;
        if (!prev || ok > prevOk || ok === prevOk && seen.do.length > prev.do.length) { found.set(act.act, seen); rank.set(act.act, ok); }
        if (seen.do.length < act.do.length) { if (!prev || prev.do.length < act.do.length) partial.add(act.act); }
        else partial.delete(act.act);
      }
    }
    return found;
  }

  async findEvery(ids: ReadonlySet<ActId>): Promise<Act[]> {
    const found: Act[] = [];
    for (const [name, file] of [...this.files]) {
      if (![...ids].some(id => file.holds.has(id))) continue;
      const content = await this.#read(name);
      if (typeof content !== "string") for (const act of content.acts) if (ids.has(act.act)) {
        const seen = this.#view(act, this.#writer(name) === this.personal);
        if (seen) found.push(seen);
      }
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
    const sum = logChecksum(path);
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

  #own(writer: Writer): [string, File][] { return [...this.files].filter(([name]) => name.startsWith(`${writer.folder}/${this.#device}/`) && !this.unread.has(name) && !this.#local.has(name) && !this.pendingRemovals.has(name)); }
  #ownAll(writer: Writer): [string, File][] { return [...this.files].filter(([name]) => name.startsWith(`${writer.folder}/${this.#device}/`) && !this.unread.has(name)); }

  otherDevices(): boolean {
    for (const name of this.files.keys()) {
      const device = NAME.exec(name)?.[1];
      if (device && device !== this.#device) return true;
    }
    return false;
  }

  #replacementName(oldName: string, hash20: string): string | undefined {
    const match = NAME.exec(oldName);
    if (!match) return;
    const prefix = oldName.slice(0, oldName.length - (match[5]!.length + ".jsonl".length));
    return `${prefix}${hash20}.jsonl`;
  }

  async #findReplacement(
    oldName: string,
    preferredName: string,
    preferredText: string,
    sourceActs: readonly Act[],
    isLocal: boolean,
    redactAct: (act: Act) => Act,
  ): Promise<string | undefined> {
    const targetDisk = isLocal ? this.#host.local : this.#host.disk;
    const direct = await targetDisk.read(preferredName);
    if (direct !== undefined) {
      const decoded = await this.decode(preferredName, direct, true);
      if (!decoded.warning && decoded.text === preferredText) {
        if (isLocal) this.#local.add(preferredName);
        this.#keep(preferredName, decoded);
        return preferredName;
      }
    }
    if (this.#writer(oldName) === this.shared) return;
    const wanted = new Set(sourceActs.map(act => act.act));
    for (const [name, file] of this.#ownAll(this.personal)) {
      if (name === oldName || this.#local.has(name) !== isLocal) continue;
      if (!sourceActs.every(act => file.holds.has(act.act))) continue;
      const content = await this.#read(name);
      if (typeof content === "string" || content.warning || content.acts.length !== wanted.size) continue;
      if (content.acts.every(act => wanted.has(act.act) && redactAct(act) === act)) return name;
    }
    return undefined;
  }

  #needsArrival(writer: Writer, isLocal: boolean): boolean {
    if (isLocal || !this.#carried(writer)) return false;
    const carrier = this.#host.carrier;
    if (!carrier || carrier.kind === "none") return false;
    if (carrier.kind === "folder" && carrier.configured === false && this.syncSettingOff?.() === true) return false;
    return true;
  }

  async #markersArrived(ids: ReadonlySet<ActId>): Promise<boolean> {
    const missing = new Set(ids);
    for (const [name, file] of this.files) {
      if (!missing.size) break;
      if (!name.startsWith("log/") || ![...missing].some(id => file.holds.has(id)) || !this.#arrived(name, file)) continue;
      const content = await this.#read(name);
      if (typeof content === "string" || content.warning) continue;
      for (const act of content.acts) if (act.erase && this.#view(act, false)) missing.delete(act.act);
    }
    return !missing.size;
  }

  async redactOwn(
    redactAct: (act: Act, mine: boolean) => Act,
    scopes: { readonly private: boolean; readonly shared: boolean },
    signal?: AbortSignal,
  ): Promise<RedactResult> {
    for (const pending of [...this.pendingRemovals]) if (!this.files.has(pending)) this.pendingRemovals.delete(pending);
    if (this.copied) return { rewrittenFiles: 0, removedFiles: 0, pendingRemovals: this.pendingRemovals.size };
    let rewrittenFiles = 0, removedFiles = 0;
    const writers = [...(scopes.private ? [this.personal] : []), ...(scopes.shared ? [this.shared] : [])];
    for (const writer of writers) for (const [oldName] of this.#ownAll(writer)) {
      if (signal?.aborted || this.#stop.aborted) break;
      const mine = writer === this.personal;
      const content = await this.#read(oldName, writer === this.shared ? true : undefined);
      if (typeof content === "string" || content.warning) { this.#keep(oldName, content); continue; }
      if (!content.acts.length || !content.acts.every(act => this.owns(act) && (writer === this.personal || this.signed.has(act)))) continue;
      const lines = content.text.split("\n");
      const parsed = lines.map(readLine);
      const outGroups: string[] = [];
      const newOriginSums: string[] = [];
      const markers = new Set<ActId>();
      let start = 0, fileChanged = false, invalid = false;
      for (let i = 0; i < parsed.length; i++) {
        const seal = parsed[i];
        if (typeof seal !== "object" || !("seal" in seal)) continue;
        const begin = i - seal.of;
        if (begin !== start) { invalid = true; break; }
        const rawBody = lines.slice(begin, i).join("\n") + "\n";
        if (await this.#hash(rawBody) !== seal.sum) { invalid = true; break; }
        const groupActs: Act[] = [];
        for (let j = begin; j < i; j++) {
          const entry = parsed[j];
          if (typeof entry !== "object" || !("act" in entry)) { invalid = true; break; }
          groupActs.push(entry);
        }
        if (invalid) break;
        let groupChanged = false;
        const nextActs = groupActs.map(act => {
          const next = redactAct(act, mine);
          if (next !== act) {
            groupChanged = true;
            for (const id of next.redacted?.by ?? []) markers.add(id);
          }
          return next;
        });
        if (!groupChanged) {
          outGroups.push(lines.slice(begin, i + 1).join("\n") + "\n");
        } else {
          fileChanged = true;
          const rawLines: string[] = [];
          for (const next of nextActs) {
            const line = JSON.stringify(next) + "\n";
            if (typeof readLine(line) === "string") { invalid = true; break; }
            rawLines.push(line);
          }
          if (invalid) break;
          const body = rawLines.join("");
          const sum = await this.#hash(body);
          const { keys } = this.#host;
          const nextSeal: Seal = {
            seal: keys?.id ?? "",
            of: nextActs.length,
            sum,
            ...(keys && { sig: await keys.sign(PURPOSE + body) }),
          };
          outGroups.push(body + JSON.stringify(nextSeal) + "\n");
          newOriginSums.push(sum);
        }
        start = i + 1;
      }
      if (invalid || !fileChanged || start !== lines.length - Number(content.text.endsWith("\n"))) {
        if (!fileChanged) this.pendingRemovals.delete(oldName);
        continue;
      }
      const newText = outGroups.join("");
      const newHash = await this.#hash(newText);
      const newName = this.#replacementName(oldName, newHash);
      if (!newName || newName === oldName) continue;
      const isLocal = this.#local.has(oldName);
      const targetDisk = isLocal ? this.#host.local : this.#host.disk;
      let replacement = await this.#findReplacement(oldName, newName, newText, content.acts, isLocal, act => redactAct(act, mine));
      if (!replacement) {
        if (signal?.aborted || this.#stop.aborted) break;
        const writtenMarkers: string[] = [];
        writer.staging.add(newName);
        try {
          for (const sum of newOriginSums) {
            if (!this.#markers.has(sum) && !this.captured.has(sum)) {
              await writeWhole(this.#host.local, ORIGIN + sum, this.#device);
              writtenMarkers.push(sum);
            }
          }
          if (signal?.aborted || this.#stop.aborted) {
            for (const sum of writtenMarkers) await this.#host.local.remove(ORIGIN + sum);
            break;
          }
          await publish(targetDisk, newName, newText);
        } catch (error) {
          for (const sum of writtenMarkers) {
            if (error instanceof Refusal && error.code === "uncertain") this.#markers.add(sum);
            else await this.#host.local.remove(ORIGIN + sum);
          }
          throw error;
        } finally {
          writer.staging.delete(newName);
        }
        const readBack = await targetDisk.read(newName);
        const verified = readBack !== undefined ? await this.decode(newName, readBack, true) : undefined;
        if (!verified || verified.warning || verified.text !== newText) {
          if (readBack !== undefined && newText.startsWith(readBack)) await targetDisk.remove(newName);
          for (const sum of writtenMarkers) await this.#host.local.remove(ORIGIN + sum);
          throw new Refusal("failed", "redacted log file verification failed");
        }
        if (isLocal) this.#local.add(newName);
        this.#keep(newName, verified);
        for (const sum of writtenMarkers) this.captured.add(sum);
        rewrittenFiles++;
        replacement = newName;
        if (!isLocal && this.#carried(writer)) void Promise.resolve().then(this.#nudge);
      }
      const carried = this.#needsArrival(writer, isLocal);
      const replacementFile = this.files.get(replacement);
      const canRemove = !!replacementFile && (!carried || this.#arrived(replacement, replacementFile)
        && (writer === this.personal || await this.#markersArrived(markers)));
      if (canRemove) {
        await targetDisk.remove(oldName);
        this.files.delete(oldName);
        this.#local.delete(oldName);
        this.pendingRemovals.delete(oldName);
        this.changed.add(oldName);
        removedFiles++;
      } else {
        this.pendingRemovals.add(oldName);
      }
    }
    return { rewrittenFiles, removedFiles, pendingRemovals: this.pendingRemovals.size };
  }

  async scrubShared(never: ReadonlySet<string>, signal?: AbortSignal): Promise<number> {
    if (this.copied || !never.size) return 0;
    const { disk, local, keys } = this.#host, keep = withoutCollections(never), marks = [...never].map(id => JSON.stringify(id));
    const reseal: Reseal = async (body, of, sum, acts, was) => {
      const { sig } = was.seal;
      if (!sig) return { seal: "", of, sum };
      if (keys && was.seal.seal === keys.id) {
        const genuine = await Promise.all(was.acts.map(act => keys.check(PURPOSE + was.body, { ...was.seal, sig }, act)));
        if (!genuine.every(Boolean)) throw new Refusal("not-allowed", "a log group claims this device's key without its signature");
        return { seal: keys.id, of, sum, sig: await keys.sign(PURPOSE + body) };
      }
      return acts.every(act => act.op === SCRUBBED) ? { seal: "", of, sum } : undefined;
    };
    let scrubbed = 0;
    for (const oldName of new Set([...this.files.keys(), ...await disk.list(this.shared.folder)])) {
      signal?.throwIfAborted();
      if (this.#writer(oldName) !== this.shared || !/\.jsonl$/i.test(oldName) || this.shared.staging.has(oldName)) continue;
      const entries = this.unread.has(oldName) ? undefined : this.files.get(oldName)?.directory?.entries;
      if (entries && !entries.some(([, targets]) => targets.some(([of]) => never.has(of)))) continue;
      const raw = await disk.read(oldName);
      if (raw === undefined || !marks.some(mark => raw.includes(mark))) continue;
      const result = await rewriteLog(raw.replaceAll("\r\n", "\n"), keep, text => this.#hash(text), reseal);
      if (result === "unchanged") continue;
      if (result === "signed" && this.#host.carrier?.kind === "git") {
        const file = this.files.get(oldName);
        if (file && !this.unread.has(oldName) && file.length === bytes(raw) && this.#arrived(oldName, file)
          && !(await this.decode(oldName, raw)).warning) continue;
      }
      const newName = typeof result === "string" ? undefined : this.#replacementName(oldName, await this.#hash(result.text));
      if (typeof result === "string" || !newName) throw new Refusal("failed", `${oldName} holds open tabs that cannot be removed safely`);
      const mine = (await this.decode(oldName, raw)).acts.every(act => this.owns(act));
      if (await disk.read(newName) !== result.text) {
        if (mine) for (const sum of result.sums) if (!this.captured.has(sum)) await writeWhole(local, ORIGIN + sum, this.#device);
        this.shared.staging.add(newName);
        try { await publish(disk, newName, result.text); }
        finally { this.shared.staging.delete(newName); }
      }
      const verified = await this.decode(newName, await disk.read(newName) ?? "", true);
      if (verified.warning || verified.text !== result.text) throw new Refusal("failed", "the shared log could not be rewritten safely");
      if (mine) for (const sum of result.sums) this.captured.add(sum);
      this.#keep(newName, verified);
      await disk.remove(oldName);
      this.files.delete(oldName);
      this.pendingRemovals.delete(oldName);
      this.changed.add(oldName);
      scrubbed++;
    }
    if (scrubbed) void Promise.resolve().then(this.#nudge);
    return scrubbed;
  }

  async eraseStatus(
    needsRedact: (act: Act, mine: boolean) => boolean,
    eraseAtOf: (act: Act, mine: boolean) => string,
  ): Promise<{ readonly pendingOwnRemovals: number; readonly pendingDevices: readonly PendingEraseDeviceInfo[]; readonly restoredBackupFiles: number }> {
    let pendingOwnRemovals = 0;
    let restoredBackupFiles = 0;
    const peerClean = new Map<string, Set<ActId>>();
    const peerDirty = new Map<string, { readonly dirtyActs: ActId[]; readonly since: string }[]>();
    for (const name of this.files.keys()) {
      const device = NAME.exec(name)?.[1];
      if (!device) continue;
      const content = await this.#read(name);
      if (typeof content === "string" || content.warning) continue;
      const mine = this.#writer(name) === this.personal;
      const dirty = content.acts.filter(act => needsRedact(act, mine));
      if (device === this.#device) {
        if (dirty.length) pendingOwnRemovals++;
        continue;
      }
      const peer = this.#writer(name).folder + "/" + device;
      if (!dirty.length) {
        const clean = peerClean.get(peer) ?? new Set<ActId>();
        for (const act of content.acts) clean.add(act.act);
        peerClean.set(peer, clean);
      } else {
        let since = "";
        for (const act of dirty) {
          const at = eraseAtOf(act, mine);
          if (!since || at < since) since = at;
        }
        const list = peerDirty.get(peer) ?? [];
        list.push({ dirtyActs: dirty.map(a => a.act), since });
        peerDirty.set(peer, list);
      }
    }
    const pendingDevices: PendingEraseDeviceInfo[] = [];
    for (const [peer, entries] of peerDirty) {
      const device = peer.slice(peer.lastIndexOf("/") + 1);
      const clean = peerClean.get(peer);
      let files = 0, since = "";
      for (const entry of entries) {
        if (clean && entry.dirtyActs.every(id => clean.has(id))) {
          restoredBackupFiles++;
        } else {
          files++;
          if (!since || entry.since < since) since = entry.since;
        }
      }
      if (files > 0) pendingDevices.push({ device, scope: peer.startsWith("private/") ? "private" : "shared", files, since });
    }
    pendingDevices.sort((a, b) => a.device < b.device ? -1 : a.device > b.device ? 1 : 0);
    return { pendingOwnRemovals, pendingDevices, restoredBackupFiles };
  }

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
        carrier.arrived({ path, bytes: file.length, sum: logChecksum(path)! }) === "never"))) continue;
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

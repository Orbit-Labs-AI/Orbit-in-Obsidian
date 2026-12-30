import { canonical, digest, LAST_N, namedAuthor, parents, splitId, written, type Act, type ActId } from "./act.ts";
import { ATTEST_OPS, confirmed, evidenceFor, mayErase, reviewShared, sharedMarker, unbackedByKey, type EraseRights } from "./erase-auth.ts";
import { redact, targetKey, validRedaction, type ErasePlan, type EraseResult, type EraseStatusInfo, type RedactResult, type Rule, type Target } from "./erase.ts";
import type { Rec, Stamp } from "../declare.ts";
import type { Plan } from "../gate.ts";
import type { AnyCollection, Archive, Difference, Health, KeyOf, Look, PastAsk, Revision } from "./record.ts";
import { collectChangePrivateFiles, collectRowPrivateFiles, FileUses } from "./file-uses.ts";
import { decoded, wasUnpublished, writeWhole, type Host } from "./host.ts";
import { Lives, type LiveIndex, type Query } from "./live.ts";
import { Log } from "./log.ts";
import { TeamRights, type TeamAct } from "./team-rights.ts";
import { SCRUBBED, withoutCollections } from "./scrub-legacy.ts";
import { Directory, page, type Index, type Pointer } from "./directory.ts";
import { personal, refers, separate } from "./private.ts";
import { hasPrivateFile, PRIVATE_FILE, Refusal, type Fields, type Type } from "./schema.ts";
import { created, Order, Seen, stampOf, type Receipt } from "./seen.ts";
import { GONE, ORDER, same, Table, type DeviceAnswer, type Recovery } from "./table.ts";
import type { Work } from "../work.ts";
import type { ActProver, ProofAnswer, Unconfirmed } from "../orbit.ts";

export type News = (act: Act, past: boolean, local?: boolean) => void;
type Write = Omit<Act, "v" | "act" | "device" | "n" | "at" | "after" | "solo">;
interface Image { readonly print: string; readonly file: string; readonly since: string[]; readonly delta?: string }
type File = [name: string, holds: string | null, length: number, joined?: number | null, pointers?: Pointer[] | Index];
export interface Head {
  erased?: [string, ActId | ActId[]][];
  erasedShared?: [string, ActId[]][];
  eraseDigests?: [ActId, string][];
  withheld?: [ActId, string[]][];
  copyWork?: { readonly device: string; readonly pending: ActId[] };
  pendingEraseFiles?: string[];
  v: 1; owner?: string; author?: string; device: string; began: boolean; origins: string; seen: string; n: number; mine?: ActId; missing: ActId[];
  personal?: { owner: string; linked?: boolean; groups?: string[]; acts: string; ids: string; n: number; mine?: ActId };
  catalog?: string; files: File[]; unread: [string, string][]; incoming: [Act, boolean][]; blocked: [Act, boolean, (string | null)?, string?][]; held?: [ActId, "signature" | "device"][]; unproven?: [ActId, number][]; writers?: [string, string, number][];
  since: [ActId, string][]; skips: string[]; names: [string, string][]; first: [string, Stamp][]; keys: [string, Receipt][]; images: [string, Image][]; more: unknown;
}
type HeldReason = "signature" | "device";
interface HeldAct { readonly raw: Act; readonly line: Act; readonly past: boolean; readonly mine: boolean; reason: HeldReason; readonly signer: string | null; readonly key: string; readonly seen: boolean }
const HEAD = "kernel/head.json";
export const ERASE_ATTACHMENTS = "kernel/erase-attachments.json";
const DEVICE = "kernel/device.";
const DEVICE_ANSWERS = "kernel/device.answers/";
const devicePath = (name: string) => DEVICE + name;
const deviceRowPath = (name: string, id: string) => DEVICE + name + "/" + id;
const deviceAnswerPath = (name: string) => DEVICE_ANSWERS + name;
const deviceBackupPath = (name: string) => "kernel/backup/device." + name;
const deviceAsidePath = (path: string) => "kernel/aside/" + path.slice("kernel/".length);
const QUESTIONS = "ops.questions";
export const IMAGES = "kernel:images";
const DELTA = 200;
const RETRY_LOAD = "kernel:retry-load";
const when = (ms: number) => new Date(Math.min(8.64e15, Math.max(0, Number.isFinite(ms) ? ms : 0))).toISOString();

export async function memory(host: Host): Promise<Head | undefined> {
  const head = decoded(await host.local.read(HEAD));
  if (head?.v === 1 && typeof head.device === "string" && Array.isArray(head.files) && Array.isArray(head.images)) return head;
}

const needsUpdate = (reason: string) => reason.includes("newer");
const asideLines = (reason: string) => /invalid lines: ([0-9, ]+)/.exec(reason)?.[1]?.split(",").map(Number) ?? [0];

export class Unopened extends Refusal {
  readonly collection: string;
  constructor(collection: string) {
    super("failed", `the records "${collection}" are not open here; name them in "reads"`);
    this.collection = collection;
  }
}

export class Store {
  readonly #onAside: ((count: number, newer: boolean) => void) | undefined;
  #aside = 0;
  #newer = false;
  readonly #host: Host;
  readonly #work: Work;
  readonly #news: News;
  readonly #stop: AbortSignal;
  readonly device: string;
  readonly log: Log;
  readonly teamRights?: TeamRights;
  readonly lookUp: Omit<Look, "by"> = {
    readPrivate: () => true,
    nameOf: key => this.nameOf(key),
    get: (of, id) => this.table(of).get(id) as any,
    deleted: (of, id) => this.table(of).deleted(id) as any,
    deletedOf: of => this.table(of).deletedOf() as any,
    all: (of, scope) => this.table(of).all(scope) as any,
    fate: (of, id) => {
      const table = this.table(of), fate = table.fate(id);
      return fate === "erased" ? "deleted" : fate !== "travelling" ? fate : table.missing(id).length ? "on-its-way" : "unknown";
    },
    wrote: (of, id, field, member) => this.table(of).heads(id, member === undefined ? field : field + "/" + member)[0]?.stamp ?? null,
  };
  async past(ask: PastAsk, personal: boolean, visible: (targets: [string, string][]) => Promise<boolean>) {
    const most = Math.max(1, Math.min(100, Math.floor(ask.most) || 1));
    const selected = new Set<ActId>(), wanted = ask.acts && new Set(ask.acts);
    const arrived = new Seen(), included = (id: string) => personal || !this.#order.personal.hasWriter(id);
    for (const run of this.#order.seen.runs()) if (included(run[0])) arrived.add(...run);
    const known = ask.arrived ? Seen.from(ask.arrived) : undefined;
    let more = false, partial = !this.ready;
    for await (const [key, targets] of page(this.#host.local, this.log.files, ask, async name => {
      const directory = await this.log.reindex(name);
      if (!directory) partial = true;
      else this.keep();
      return directory;
    })) {
      const act = key.slice(key.lastIndexOf("/") + 1);
      if (wanted && !wanted.has(act) || !arrived.has(act)) continue;
      const first = this.#order.first.get(this.#order.name(act));
      if (first && first.act !== act || !await visible(targets)) continue;
      if (selected.size === most) { more = true; break; }
      selected.add(act);
    }
    const found = selected.size ? await this.log.findAll(selected) : new Map<ActId, Act>();
    const acts = [...selected].flatMap(id => {
      const act = found.get(id);
      return act ? [{ act, fresh: !!known && !known.has(id), stamp: this.#stampOf(act) }] : [];
    });
    const held = this.#held();
    partial ||= found.size !== selected.size || arrived.gaps().length > 0
      || [...arrived.runs()].some(run => !held.covers(...run)) || [...this.#missing, ...this.#order.blocked.keys()].some(included)
      || this.log.reported.some(([name]) => personal || !name.startsWith("private/"));
    return { acts, more, arrived: arrived.toString(), since: partial ? when(this.#host.clock.now()) : null };
  }
  async said(of: AnyCollection, id: string, field: string) {
    const stamp = this.table(of).standing(id, field)?.stamp;
    if (!stamp || stamp.old || of.place === "device") return;
    const target = (act: Act) => act.do.find(c => c.in === of.id && c.id === id && Object.hasOwn(c.set, field));
    const chain = new Map<ActId, Act>();
    let act = await this.log.find(stamp.act);
    while (act && !chain.has(act.act)) {
      const change = target(act);
      if (!change || change.old) return;
      chain.set(act.act, act);
      if (!act.undoes && act.op !== "ops.resolve-conflict") {
        return act.words ? { stamp, chain, act, words: act.words } : undefined;
      }
      const prior = act.undoes ? await this.log.find(act.undoes) : act;
      if (!prior) return;
      chain.set(prior.act, prior);
      const replaced = target(prior)?.over?.[field];
      if (!replaced?.length) return;
      const before = await this.log.findAll(new Set(replaced));
      const choices = [...before.values()].filter(candidate => same(target(candidate)?.set[field], change.set[field]));
      if (choices.length !== 1) return;
      act = choices[0];
    }
  }
  readonly archive: Pick<Archive, "asOf" | "travel" | "text" | "texts"> = {
    asOf: async (of, id, at) => {
      const log = await this.history(of, id), wanted = new Set([this.#order.name(at)]), table = new Table(of, this.#order, undefined, undefined, undefined, this.#stampOf, this.#rankAct);
      for (const act of [...this.#order.replay(log)].reverse()) if (wanted.has(this.#order.name(act.act))) {
        for (const c of act.do) if (c.in === of.id && c.id === id) for (const parent of parents(c)) wanted.add(this.#order.name(parent));
      }
      table.replay(log.filter(act => wanted.has(this.#order.name(act.act))), this.table(of));
      return table.get(id) as any;
    },
    travel: async act => this.log.travel(act),
    text: async (of, id, field) => {
      const table = this.table(of), heads = table.heads(id, field), revision = table.revision(id);
      if (of.place === "device") return { text: String(heads[0]?.value ?? ""), revision, clashes: [] };
      const all = await this.log.findAll(new Set(heads.map(h => h.stamp.act)));
      const values = heads.map(head => {
        const value = written(all.get(head.stamp.act), of.id, id, field);
        if (value === undefined) throw new Refusal("on-its-way", "a text is not here yet");
        return String(value ?? "");
      });
      const text = values[0] ?? "";
      return { text, revision, clashes: heads.slice(1).flatMap((h, i) => values[i + 1] === text ? [] : [{ mine: text, theirs: values[i + 1]!, wrote: h.stamp }]) };
    },
    texts: async (of, ids, field) => {
      const table = this.table(of), heads = ids.flatMap(id => table.heads(id, field).slice(0, 1).map(head => [id, head.stamp.act] as const));
      if (of.place === "device") return new Map(heads.map(([id]) => [id, String(table.heads(id, field)[0]?.value ?? "")]));
      const acts = await this.log.findAll(new Set(heads.map(([, act]) => act)));
      return new Map(heads.map(([id, act]) => {
        const value = written(acts.get(act), of.id, id, field);
        if (value === undefined) throw new Refusal("on-its-way", "a text is not here yet");
        return [id, String(value ?? "")];
      }));
    },
  };
  #stampOf = (act: Act): Stamp => {
    const key = this.#team ? this.log.signers.get(act) : undefined;
    if (key !== undefined) return stampOf(act, { key });
    const group = this.log.groupSums.get(act);
    return group !== undefined ? stampOf(act, { group }) : stampOf(act);
  };
  #order = new Order(this.#stampOf);
  #scrubEpoch = 0;
  #scrubbedEpoch = 0;
  #redacting = false;
  onRewrite?: () => void;
  readonly #provenErase = new Set<ActId>();
  readonly #erasedAt = new Map<ActId, string>();
  readonly #copyWork = new Map<ActId, Target[]>();
  readonly #pendingAttachments = new Set<string>();
  #pendingAttachmentsDirty = false;
  readonly #erasedImageBackups = new Map<string, { readonly image: Image; readonly ids: Set<string> }>();
  #erasedPrivateScan = false;
  readonly #deferred = new Map<ActId, [Act, boolean]>();
  readonly #sharedFiles = new Set<string>();
  readonly #recheck = new Set<string>();
  readonly #neededForErase = new Set<string>();
  readonly #seenEvidence = new Set<ActId>();
  readonly #sharedMasks = new Map<ActId, [Act, boolean]>();
  readonly #approved = new WeakSet<Act>();
  readonly #proven = new Map<string, true | ReadonlySet<string>>();
  readonly #unprovenSeen = new Map<ActId, number>();
  readonly #writerClaim = new Map<string, { readonly device: string; readonly number: number }>();
  readonly #unconfirmed = new Map<ActId, HeldAct[]>();
  readonly #unconfirmedRestore = new Map<ActId, HeldReason>();
  readonly #proofWatchers = new Set<() => void>();
  #prover: ActProver | undefined;
  #proofQueued = false;
  #proofForce = false;
  #team = false;

  shareProof(judge: ActProver, signal: AbortSignal): (force?: boolean) => void {
    this.#prover = judge;
    const again = (force = true) => { if (!signal.aborted && this.#prover === judge) this.#proofChanged(force); };
    signal.addEventListener("abort", () => { if (this.#prover === judge) { this.#prover = undefined; this.#proofChanged(false); } }, { once: true });
    this.#proofChanged(true);
    return again;
  }
  unconfirmed(): readonly Unconfirmed[] {
    return [...this.#unconfirmed.values()].flat().map(({ line, reason, signer }) => ({ act: line, reason, signer }));
  }
  watchProof(hear: () => void, signal: AbortSignal): () => void {
    if (signal.aborted) return () => {};
    this.#proofWatchers.add(hear);
    const stop = () => { this.#proofWatchers.delete(hear); };
    signal.addEventListener("abort", stop, { once: true });
    return stop;
  }
  #proofTell(): void {
    for (const hear of [...this.#proofWatchers]) try { hear(); } catch (error) { this.#work.report("kernel:proof", error); }
  }
  #proofChanged(force: boolean): void {
    if (!this.#team || !this.#host.keys) return;
    if (force) this.#proofForce = true;
    if (this.#proofQueued || this.#stop.aborted || (!force && !this.#unconfirmed.size)) return;
    this.#proofQueued = true;
    void this.#work.once("kernel:proof", "now", async () => {
      this.#proofQueued = false;
      const rebuild = this.#proofForce;
      this.#proofForce = false;
      if (this.#stop.aborted) return;
      await this.#recheckUnconfirmed();
      for (const id of this.#proven.keys()) {
        const image = this.#images.get(id);
        if (image?.file) this.#obsolete.add(image.file);
        this.#images.delete(id);
      }
      if (!rebuild) return;
      let retry = false;
      for (const id of this.#proven.keys()) if (this.#tables.has(id)) { this.#retry.add(id); retry = true; }
      if (retry) await this.#rebuild();
      else this.#retry.clear();
    });
  }
  ownUnsignedGroups(): Promise<readonly string[]> {
    return this.log.ownUnsignedGroups(this.person);
  }
  #changeNeedsProof(c: Act["do"][number]): boolean {
    const rule = this.#proven.get(c.in);
    if (!rule) return false;
    if (rule === true) return true;
    for (const path of Object.keys(c.set)) {
      if (path === GONE) return true;
      const field = path.startsWith(ORDER) ? path.slice(ORDER.length) : path.slice(0, path.indexOf("/") < 0 ? path.length : path.indexOf("/"));
      if (rule.has(field)) return true;
    }
    return false;
  }
  #needsProof(act: Act): boolean {
    if (!this.#team || !this.#host.keys || !this.#proven.size || this.#order.personal.has(act.act)) return false;
    return act.do.some(c => this.#changeNeedsProof(c));
  }
  #ownAct(act: Act): boolean {
    if (act.device !== this.device) return false;
    const own = this.#host.keys?.id;
    if (own && this.log.signers.get(act) !== own) return false;
    return this.log.justWritten.has(act) || this.log.owns(act);
  }
  #decide(act: Act): ProofAnswer {
    if (!this.#needsProof(act) || this.#ownAct(act)) return "yes";
    const key = this.log.signers.get(act);
    if (!key) return "no";
    if (!this.#prover) return "wait";
    try { return this.#prover(key, act); } catch { return "wait"; }
  }
  #admitsAct = (act: Act): boolean => {
    const verdict = this.#decide(act);
    return verdict === "yes" || verdict === "wait" && this.#order.seen.has(act.act);
  };
  #claimWriter(writer: string, device: string, number: number): "mine" | "other" | "changed" {
    const held = this.#writerClaim.get(writer);
    if (!held) {
      this.#writerClaim.set(writer, { device, number });
      return "mine";
    }
    if (held.device === device) {
      if (number < held.number) this.#writerClaim.set(writer, { device, number });
      return "mine";
    }
    if (number < held.number) {
      this.#writerClaim.set(writer, { device, number });
      return "changed";
    }
    return "other";
  }
  #learnWriters(acts: readonly Act[]): boolean {
    const best = new Map<string, { readonly device: string; readonly number: number }>();
    const earlier = (device: string, number: number, held: { readonly device: string; readonly number: number }): boolean =>
      number < held.number
      || (number === held.number && device === this.device && held.device !== this.device)
      || (number === held.number && device !== this.device && held.device !== this.device && device < held.device);
    const consider = (writer: string, device: string, number: number): void => {
      const held = best.get(writer);
      if (!held || earlier(device, number, held)) best.set(writer, { device, number });
    };
    consider(this.log.shared.name, this.device, 0);
    for (const [writer] of this.log.origins.runs()) consider(writer, this.device, 0);
    for (const act of acts) {
      const [writer, number] = splitId(act.act);
      if (this.#ownAct(act)) { consider(writer, this.device, 0); continue; }
      if (!this.#team || !this.#host.keys || !this.#prover) continue;
      const key = this.log.signers.get(act);
      if (!key) continue;
      let verdict: ProofAnswer;
      try { verdict = this.#prover(key, act); } catch { continue; }
      if (verdict === "yes") consider(writer, act.device, number);
    }
    let changed = false;
    for (const [writer, claim] of best) {
      const held = this.#writerClaim.get(writer);
      if (!held) this.#writerClaim.set(writer, claim);
      else if (claim.device !== held.device && earlier(claim.device, claim.number, held)) {
        this.#writerClaim.set(writer, claim);
        changed = true;
      } else if (claim.device === held.device && claim.number < held.number) this.#writerClaim.set(writer, claim);
    }
    return changed;
  }
  #rankAct = (act: Act): number => {
    if (!this.#admitsAct(act)) return 0;
    if (!this.#team || !this.#host.keys || this.privateAct(act.act)) return 3;
    const [writer, number] = splitId(act.act);
    if (this.#ownAct(act)) {
      this.#claimWriter(writer, this.device, 0);
      return 3;
    }
    const key = this.log.signers.get(act);
    if (!key) return 1;
    if (!this.#prover) return 2;
    let verdict: ProofAnswer;
    try { verdict = this.#prover(key, act); } catch { return 2; }
    if (verdict !== "yes") return 2;
    const claim = this.#claimWriter(writer, act.device, number);
    if (claim === "other") return 2;
    if (claim === "changed" && this.ready && !this.#during) {
      this.#late = true;
      void this.#work.once("kernel:writer-owner", "now", () => this.#rebuild());
    }
    return 3;
  };
  #holdAct(raw: Act, line: Act, past: boolean, mine: boolean, verdict: ProofAnswer, seen = false): void {
    const reason: HeldReason = verdict === "no" ? "signature" : "device";
    const signer = this.log.signers.get(line) ?? null;
    const key = (signer ?? "") + "|" + canonical(line);
    const list = this.#unconfirmed.get(line.act) ?? [];
    const at = list.findIndex(one => one.key === key);
    if (at >= 0) {
      const prev = list[at]!;
      if (prev.reason !== reason || prev.seen !== seen) { list[at] = { ...prev, reason, seen }; this.#proofTell(); }
      return;
    }
    if (list.length >= 32) return;
    list.push({ raw, line, past, mine, reason, signer, key, seen });
    this.#unconfirmed.set(line.act, list);
    this.#proofTell();
  }
  async #recheckUnconfirmed(): Promise<void> {
    let changed = false, told = false;
    if (this.#unconfirmed.size) {
      const ids = new Set(this.#unconfirmed.keys());
      const found = await this.log.findAll(ids, this.#rankAct);
      for (const [id, act] of found) {
        if (!this.#unconfirmed.has(id) || this.#order.seen.has(id) || this.#order.blocked.has(id)) continue;
        const line = this.#readAct(act, false);
        if (!line || this.#decide(line) !== "yes") continue;
        this.#unconfirmed.delete(id);
        changed = true;
        told = true;
        this.#intake(act, line, false, false);
      }
    }
    for (const [id, list] of [...this.#unconfirmed]) {
      const kept: HeldAct[] = [];
      let accepted = false;
      for (const held of list) {
        const line = this.#readAct(held.raw, held.mine);
        if (!line) { changed = true; continue; }
        const verdict = this.#decide(line);
        const reason: HeldReason = verdict === "no" ? "signature" : "device";
        if (verdict === "yes") {
          if (!held.seen && !this.#order.seen.has(id) && !this.#order.blocked.has(id)) {
            changed = true;
            told = true;
            accepted = true;
            this.#unconfirmed.delete(id);
            this.#intake(held.raw, line, held.past, held.mine);
            break;
          }
          if (held.seen) { changed = true; continue; }
        }
        if (!held.seen && (this.#order.seen.has(id) || this.#order.blocked.has(id))) { changed = true; continue; }
        if (line !== held.line || reason !== held.reason) { changed = true; kept.push({ ...held, line, reason }); }
        else kept.push(held);
      }
      if (accepted) { changed = true; continue; }
      if (!this.#unconfirmed.has(id)) continue;
      if (!kept.length) { this.#unconfirmed.delete(id); changed = true; }
      else this.#unconfirmed.set(id, kept);
    }
    if (changed) this.#proofTell();
    if (told) this.#tell();
  }
  async #restoreUnconfirmed(): Promise<void> {
    const ids = new Set([...this.#unconfirmedRestore.keys()].filter(id => !this.#unconfirmed.has(id) && !this.#order.seen.has(id) && !this.#order.blocked.has(id)));
    this.#unconfirmedRestore.clear();
    if (!ids.size) return;
    for (const act of await this.log.findEvery(ids)) this.#receive(act, false);
  }

  acceptedErases(): ReadonlyMap<ActId, string> {
    const out = new Map<ActId, string>();
    for (const [id, sum] of this.#order.erasedDigests) if (!this.privateAct(id)) out.set(id, sum);
    return out;
  }

  async unbackedErases(): Promise<ReadonlyMap<ActId, string>> {
    return this.log.rights ? unbackedByKey(this.log, this.acceptedErases(), this.log.rights) : new Map();
  }

  shareErase(rights: EraseRights, signal: AbortSignal): () => void {
    this.log.rights = rights;
    signal.addEventListener("abort", () => { if (this.log.rights === rights) this.log.rights = undefined; }, { once: true });
    const retry = () => { if (!signal.aborted) this.#retryShared(); };
    retry();
    return retry;
  }

  preservesLog(original: Act, candidate: Act): boolean {
    if ((candidate.erase || candidate.redacted) && !this.log.signed.has(candidate)) return false;
    if (this.log.signed.has(original) && (candidate.op !== SCRUBBED || candidate.do.length > 0) && !this.log.signed.has(candidate)) return false;
    if (JSON.stringify(original) === JSON.stringify(candidate)) return true;
    if (canonical(withoutCollections(this.#neverShared)(original)) === canonical(candidate)) return true;
    if (!candidate.redacted) return false;
    const targets = new Set<string>(), eraseActs = new Set<ActId>();
    for (const c of candidate.do) if (c.redacted) {
      const key = targetKey(c);
      if (!this.#order.erasedBy(key, c.redacted.by, false)) return false;
      targets.add(key);
      eraseActs.add(c.redacted.by);
    }
    return this.validRedaction(original, candidate, { targets, eraseActs });
  }

  #retryShared(): void {
    const [first] = this.#sharedFiles;
    if (!first) return;
    for (const name of this.#sharedFiles) this.#recheck.add(name);
    void this.look(first);
  }

  async #reviewShared(markers: readonly [Act, boolean, string][]): Promise<void> {
    const rights = this.log.rights;
    if (!markers.length) return;
    const valid = rights && rights.isCurrent?.() !== false ? await reviewShared(this.log, markers.map(([act]) => act), rights) : undefined;
    if (this.#stop.aborted) return;
    for (const [act, past, file] of markers) {
      if (this.knows(act.act)) continue;
      const sum = rights === this.log.rights ? valid?.get(act) : undefined;
      if (!sum) {
        this.#sharedFiles.add(file);
        for (const change of act.do) this.#neededForErase.add(targetKey(change));
        continue;
      }
      if (act.do.some(c => c.seen.some(id => this.privateAct(id)))) continue;
      this.#order.erasedDigests.set(act.act, sum);
      this.#approved.add(act);
      this.#receive(act, past, false);
    }
  }

  isErased(collection: string, id: string, scope?: "private" | "shared"): boolean {
    const key = collection + "/" + id;
    if (scope !== undefined) return this.#order.erasedScope(scope === "private").has(key);
    const table = this.#tables.get(collection);
    if (table) {
      const row = table.rows.get(id);
      return row ? this.#order.erasedScope(this.privateAct(row.last.act)).has(key) : this.#order.isErased(key);
    }
    return this.privateRecord(id) ? this.#order.erasedPrivate.has(key) : this.#order.isErased(key);
  }
  erasedTargets(): ReadonlySet<string> { return new Set([...this.#order.erasedPrivate.keys(), ...this.#order.erasedShared.keys()]); }
  pendingCopyScrubs(): ReadonlyMap<ActId, readonly Target[]> { return new Map(this.#copyWork); }
  async copiesScrubbed(act: ActId): Promise<void> {
    if (this.#copyWork.delete(act)) await this.saveNow();
  }

  #queueCopies(id: ActId, target: Target): void {
    let targets = this.#copyWork.get(id);
    if (!targets) this.#copyWork.set(id, targets = []);
    targets.push(target);
  }
  validRedaction(original: Act, candidate: Act, rule: Rule): boolean {
    return validRedaction(original, candidate, rule, this.#order.name);
  }
  #privateTargets(act: Act): boolean {
    return act.do.every(c => {
      if (!c.seen.length || c.seen.some(id => this.knows(id) && !this.privateAct(id))) return false;
      if (this.#privateIds.has(c.id)) return true;
      return c.seen.some(id => this.#deferred.get(id)?.[0].do.some(change =>
        change.in === c.in && change.id === c.id && change.redacted?.by === act.act));
    });
  }
  #eraseTrusted(act: Act): boolean {
    return !this.#host.keys || this.log.owns(act) || this.#provenErase.has(act.act);
  }
  #inherit(from: Act, to: Act): Act {
    if (to !== from) {
      const key = this.log.signers.get(from);
      if (key !== undefined) this.log.signers.set(to, key);
      const group = this.log.groupSums.get(from);
      if (group !== undefined) this.log.groupSums.set(to, group);
    }
    return to;
  }
  #readAct = (act: Act, mine: boolean): Act | undefined => {
    if (act.op === "store.erase" && !act.erase && act.do.some(c => c.in !== "ops.reaches")) return;
    if (!mine && act.do.some(change => this.#neverShared.has(change.in))) {
      this.#scrubPending ||= !this.log.owns(act);
      act = this.#inherit(act, withoutCollections(this.#neverShared)(act));
    }
    if (mine && act.erase && (act.by.agent || act.by.person !== this.person && act.by.person !== this.log.linked || act.via !== "window"
      || !this.#eraseTrusted(act) || !this.#privateTargets(act))) return;
    if (!mine && act.erase && !this.#approved.has(act) && (!this.#order.erasedDigests.has(act.act) && !this.log.signed.has(act) ||
      !act.do.every(c => this.#order.erasedBy(targetKey(c), act.act, false)))) return;
    if (act.redacted) {
      if (mine) {
        if (act.do.some(c => c.redacted && !this.#order.erasedBy(targetKey(c), c.redacted.by, true))) return;
      } else {
        const signed = this.log.signed.has(act);
        const kept = act.do.filter(c => !c.redacted || signed && this.#order.erasedBy(targetKey(c), c.redacted.by, false));
        if (kept.length < act.do.length) {
          if (!kept.length) return;
          const by = [...new Set(kept.flatMap(c => c.redacted ? [c.redacted.by] : []))].sort();
          const { redacted, ...rest } = act;
          const partial: Act = this.#inherit(act, by.length
            ? { ...rest, do: kept, redacted: { ...redacted, by } }
            : redacted.job
              ? { ...rest, do: kept, redacted: { ...redacted, by: [] } }
              : { ...rest, do: kept });
          return this.#inherit(partial, redact(partial, this.#order.erasedShared, this.#order.name));
        }
      }
    }
    return this.#inherit(act, redact(act, this.#order.erasedScope(mine), this.#order.name));
  };
  async #ensureLoaded(collectionId: string): Promise<{ readonly table: Table | undefined; readonly loaded: AnyCollection | undefined }> {
    const current = this.#tables.get(collectionId);
    if (current) return { table: current, loaded: undefined };
    const of = this.#schemas.get(collectionId);
    if (!of) return { table: undefined, loaded: undefined };
    await this.load(of);
    return { table: this.#tables.get(collectionId), loaded: of };
  }
  #busyTargets(targets: readonly Target[]): Promise<void> | undefined {
    const pending = targets.map(t => this.#reserved.get(targetKey(t))).filter(p => p !== undefined);
    return pending.length ? Promise.allSettled(pending).then(() => undefined) : undefined;
  }
  async loadPendingAttachments(): Promise<void> {
    const raw = await this.#host.local.read(ERASE_ATTACHMENTS).catch(error => {
      this.#work.report(ERASE_ATTACHMENTS, error);
      return undefined;
    });
    if (raw === undefined) return;
    const parsed = decoded(raw);
    if (!Array.isArray(parsed)) {
      this.#work.report(ERASE_ATTACHMENTS, new Refusal("failed", `${ERASE_ATTACHMENTS}: malformed pending attachments`));
      return;
    }
    for (const item of parsed) if (typeof item === "string" && PRIVATE_FILE.test(item)) this.#pendingAttachments.add(item);
  }
  async #persistPendingAttachments(): Promise<void> {
    const list = [...this.#pendingAttachments].sort();
    if (!list.length) {
      if (await this.#host.local.read(ERASE_ATTACHMENTS) !== undefined) await this.#host.local.remove(ERASE_ATTACHMENTS);
      return;
    }
    await writeWhole(this.#host.local, ERASE_ATTACHMENTS, JSON.stringify(list));
  }
  async #drainPendingAttachments(): Promise<number> {
    if (!this.#pendingAttachments.size || this.#stop.aborted) return 0;
    return this.#work.do(["kernel:erase-attachments"], "now", async () => {
      if (!this.#pendingAttachments.size || this.#stop.aborted) return 0;
      const batch = new Set(this.#pendingAttachments);
      const { completed, removed } = await this.#eraseUnreferencedAttachments(batch);
      if (completed) {
        let changed = false;
        for (const hash of batch) if (this.#pendingAttachments.delete(hash)) changed = true;
        if (changed) await this.#persistPendingAttachments();
      }
      return removed;
    });
  }
  async erase(input: ErasePlan, signal?: AbortSignal): Promise<EraseResult> {
    const { by, targets, revisions } = input;
    const mine = input.scope === "private";
    if (by.agent || by.person !== this.person) throw new Refusal("not-allowed", "only a person with erase rights may erase records");
    if (!targets.length || targets.length > 500) throw new Refusal(targets.length ? "too-many" : "empty", "choose up to 500 records");
    return this.#work.do(["kernel:look"], "now", async () => {
      if (targets.some(t => {
        const row = this.#tables.get(t.in)?.rows.get(t.id);
        return (row ? this.privateAct(row.last.act) : this.privateRecord(t.id)) !== mine;
      })) throw new Refusal("mixed-scope", "private and shared records must be erased separately");
      if (!mine && (!this.#host.keys || targets.some(target => !this.log.rights?.allows(target.in)))) throw new Refusal("not-allowed", "this record cannot be erased");
      const evidence = mine ? undefined : await evidenceFor(this.log, targets);
      const loaded: AnyCollection[] = [];
      const addedPending: string[] = [];
      let committed = false;
      let publishing = false;
      let act: Act;
      try {
        let commitPromise: Promise<Act>;
        for (;;) {
          for (const target of targets) {
            if (!this.#tables.has(target.in)) {
              const entry = await this.#ensureLoaded(target.in);
              if (entry.loaded) loaded.push(entry.loaded);
            }
          }
          signal?.throwIfAborted();
          const pending = this.#busyTargets(targets);
          if (pending) {
            await pending;
            signal?.throwIfAborted();
            continue;
          }
          const unique = new Set<string>();
          const candidateAttachments = new Set<string>();
          if (mine) for (const hash of input.attachments ?? []) if (PRIVATE_FILE.test(hash)) candidateAttachments.add(hash);
          const changes: Act["do"] = targets.map(target => {
            const table = this.#tables.get(target.in), { id } = target, key = targetKey(target);
            if (this.isErased(target.in, id, input.scope)) throw new Refusal("erased", "already erased");
            if (unique.has(key) || !table || table.of.place === "device" || table.fate(id) === "travelling" ||
              (table.get(id) ?? table.deleted(id))?.$.private !== mine || table.revision(id) !== revisions.get(key)) {
              throw new Refusal("stale", "review the current record before erasing");
            }
            unique.add(key);
            const fileFields = this.#privateFileCols.get(target.in)?.fields;
            const row = table.rows.get(id);
            const change = table.change(id, { [GONE]: true });
            if (evidence && (!mayErase(this.log.rights, by, target.in, row?.made) ||
              !confirmed(change, evidence.get(key)!, by.person, this.log.rights?.maintains(by.person) === true)))
              throw new Refusal("not-allowed", "only the author or a verified maintainer may erase this record");
            if (mine && fileFields && row) collectRowPrivateFiles(table, row, fileFields, candidateAttachments);
            return change;
          });
          if (mine) {
            const toPersist = [...candidateAttachments].filter(hash => !this.#pendingAttachments.has(hash));
            if (toPersist.length) {
              for (const hash of toPersist) {
                this.#pendingAttachments.add(hash);
                addedPending.push(hash);
              }
              await this.#persistPendingAttachments();
              signal?.throwIfAborted();
              continue;
            }
          }
          publishing = true;
          commitPromise = this.#commit({
            op: "store.erase", via: "window", by, erase: changes.map(({ in: of, id }) => ({ in: of, id })), do: changes,
            ...(input.req && input.sum && { req: input.req, sum: input.sum }),
          }, signal, undefined, mine, saved => {
            committed = true;
            if (!mine) this.#approved.add(saved);
            input.onCommitted?.(saved.act);
          });
          break;
        }
        act = await commitPromise;
      } catch (error) {
        if (!committed && addedPending.length && (!publishing || wasUnpublished(error) || (error instanceof Refusal && error.code !== "uncertain" && error.code !== "cancelled"))) {
          for (const hash of addedPending) this.#pendingAttachments.delete(hash);
          await this.#persistPendingAttachments().catch(persistError => this.#work.report(ERASE_ATTACHMENTS, persistError));
        }
        throw error;
      } finally {
        for (const of of loaded) await this.unload(of, () => this.#isHeld(of.id));
      }
      if (!mine) this.#order.erasedDigests.set(act.act, await this.log.fullHash(canonical(act)));
      this.#redacting = true;
      try { await this.#scrubErased(); }
      finally { this.#redacting = false; }
      const rewrite = await this.#redactOwnFiles(signal);
      const removedAttachments = this.#pendingAttachments.size ? await this.#drainPendingAttachments() : 0;
      return { act: act.act, rewrittenFiles: rewrite.rewrittenFiles, pendingRemovals: rewrite.pendingRemovals, removedAttachments };
    }, signal);
  }
  readonly #neverShared = new Set<string>();
  async scrubShared(signal?: AbortSignal): Promise<number> {
    if (!this.#neverShared.size || this.#stop.aborted) return 0;
    return this.#work.do([IMAGES], "now", async () => {
      await this.log.settle();
      const scrubbed = await this.log.scrubShared(this.#neverShared, signal);
      if (scrubbed && this.ready) await this.#save();
      return scrubbed;
    }, signal);
  }
  #scrubPending = false;
  async #scrubAtOpening(): Promise<void> {
    this.#scrubPending = false;
    try { await this.scrubShared(); }
    catch (error) {
      if (!(error instanceof Error)) throw error;
      this.#scrubPending = true;
      this.#host.privacy?.tell?.({
        en: "Orbit could not yet remove open tabs that an earlier build saved in shared history. It tries again before Git sends and when Orbit next opens.",
        zh: "Orbit 暂时无法从共享历史中移除早期版本保存的已打开标签页。Git 发送前以及下次打开 Orbit 时会再次尝试。",
      });
    }
  }

  #queuePendingAttachments(hashes: Iterable<string>): void {
    for (const hash of hashes) {
      if (!this.#pendingAttachments.has(hash)) {
        this.#pendingAttachments.add(hash);
        this.#pendingAttachmentsDirty = true;
      }
    }
  }
  #collectErasedActAttachments(act: Act): void {
    if (!this.#order.erasedPrivate.size || act.erase) return;
    const found = new Set<string>();
    for (const change of act.do) {
      if (change.redacted || !this.#order.erasedPrivate.has(targetKey(change))) continue;
      const fileFields = this.#privateFileCols.get(change.in)?.fields;
      if (fileFields) collectChangePrivateFiles(fileFields, change, found);
    }
    this.#queuePendingAttachments(found);
  }
  async #collectErasedPrivateAttachments(): Promise<void> {
    if (!this.#erasedImageBackups.size && !this.#erasedPrivateScan) return;
    const images = [...this.#erasedImageBackups];
    this.#erasedImageBackups.clear();
    const scanLogs = this.#erasedPrivateScan;
    this.#erasedPrivateScan = false;
    const found = new Set<string>();
    for (const [collectionId, { image, ids }] of images) {
      const info = this.#privateFileCols.get(collectionId);
      if (!info) continue;
      try {
        const table = new Table(info.of);
        const text = image.file ? await this.#host.local.read(image.file) : "";
        if (text) table.overlay(text);
        if (image.delta) table.overlay(image.delta, true);
        for (const id of ids) {
          const row = table.rows.get(id);
          if (row) collectRowPrivateFiles(table, row, info.fields, found);
        }
      } catch (error) {
        this.#work.report(image.file || collectionId, error);
      }
    }
    this.#queuePendingAttachments(found);
    if (scanLogs && this.#order.erasedPrivate.size) {
      const privatePaths = [...this.log.files.keys()].filter(path => path.startsWith("private/log/"));
      if (privatePaths.length) {
        for await (const [, acts] of this.log.look(privatePaths)) {
          for (const act of acts) this.#collectErasedActAttachments(act);
          await this.#work.breathe();
        }
      }
    }
    if (this.#pendingAttachmentsDirty) {
      this.#pendingAttachmentsDirty = false;
      await this.#persistPendingAttachments().catch(error => this.#work.report(ERASE_ATTACHMENTS, error));
    }
  }

  #rewrite(signal?: AbortSignal): Promise<RedactResult> {
    const scopes = { private: this.#order.erasedPrivate.size > 0, shared: this.#order.erasedShared.size > 0 };
    return this.log.redactOwn((act, mine) => {
      if (mine) this.#collectErasedActAttachments(act);
      return redact(act, this.#order.erasedScope(mine), this.#order.name);
    }, scopes, signal);
  }

  async #redactOwnFiles(signal?: AbortSignal): Promise<RedactResult> {
    if (!this.#order.hasErased()) return { rewrittenFiles: 0, removedFiles: 0, pendingRemovals: 0 };
    return this.#work.do([IMAGES], "now", async () => {
      await this.log.settle();
      const result = await this.#rewrite(signal);
      if (result.rewrittenFiles || result.removedFiles) {
        this.#redacting = true;
        try { await this.#save(); }
        finally { this.#redacting = false; }
        this.onRewrite?.();
      }
      return result;
    }, signal);
  }
  async redactOwn(signal?: AbortSignal): Promise<RedactResult> {
    const result = await this.#redactOwnFiles(signal);
    if (this.#pendingAttachments.size && !this.#stop.aborted && !signal?.aborted) {
      await this.#drainPendingAttachments().catch(error => this.#work.report(ERASE_ATTACHMENTS, error));
    }
    return result;
  }
  async #eraseUnreferencedAttachments(candidates: ReadonlySet<string>): Promise<{ readonly completed: boolean; readonly removed: number }> {
    if (!candidates.size) return { completed: true, removed: 0 };
    if (this.#stop.aborted) return { completed: false, removed: 0 };
    await this.log.settle();
    if (this.#hasUnloadedPrivateWork()) return { completed: false, removed: 0 };
    if (this.log.privacy.owner !== undefined && [...this.log.unread.values()].some(why => why.startsWith("not-allowed:"))) {
      return { completed: false, removed: 0 };
    }
    if (!this.#schemas.size && !this.#tables.size) return { completed: false, removed: 0 };
    const loaded: AnyCollection[] = [];
    try {
      const revision = this.#privateRevision;
      const keep = new Set<string>();
      const sources = this.#schemas.size
        ? [...this.#privateFileCols.values()]
        : [...this.#tables.values()].flatMap(table => {
          const fields = new Map(Object.entries(table.of.fields as Fields).filter(([, t]) => hasPrivateFile(t)));
          return fields.size ? [{ of: table.of, fields }] : [];
        });
      for (const { of, fields } of sources) {
        if (!this.has(of)) { await this.load(of); loaded.push(of); }
        const table = this.#tables.get(of.id);
        if (!table || this.#retry.has(of.id)) return { completed: false, removed: 0 };
        for (const row of table.rows.values()) collectRowPrivateFiles(table, row, fields, keep);
      }
      if (revision !== this.#privateRevision || this.#hasUnloadedPrivateWork()) return { completed: false, removed: 0 };
      const removable = [...candidates].filter(hash => !keep.has(hash));
      if (!removable.length) return { completed: true, removed: 0 };
      const removed = await this.log.privacy.eraseFiles(removable);
      return { completed: true, removed };
    } finally {
      for (const of of loaded) await this.unload(of, () => this.#isHeld(of.id));
    }
  }
  async eraseStatus(): Promise<EraseStatusInfo> {
    if (!this.#order.hasErased()) {
      return { erasedRecords: 0, pendingOwnRemovals: 0, pendingDevices: [], restoredBackupFiles: 0 };
    }
    const eraseIds = new Set<ActId>();
    for (const ids of [...this.#order.erasedPrivate.values(), ...this.#order.erasedShared.values()]) for (const id of ids) eraseIds.add(id);
    for (const eraseId of eraseIds) {
      if (!this.#erasedAt.has(eraseId)) {
        const found = await this.log.find(eraseId);
        if (found) this.#erasedAt.set(eraseId, found.at);
      }
    }
    const fallback = when(this.#host.clock.now());
    const needsRedact = (act: Act, mine: boolean) => redact(act, this.#order.erasedScope(mine), this.#order.name) !== act;
    const eraseAtOf = (act: Act, mine: boolean): string => {
      let earliest = "";
      const erased = this.#order.erasedScope(mine);
      for (const change of act.do) {
        if (change.redacted) continue;
        for (const eraseId of erased.get(targetKey(change)) ?? []) {
          const at = this.#erasedAt.get(eraseId) ?? fallback;
          if (!earliest || at < earliest) earliest = at;
        }
      }
      return earliest || fallback;
    };
    const logStatus = await this.log.eraseStatus(needsRedact, eraseAtOf);
    return { erasedRecords: this.#order.erasedPrivate.size + this.#order.erasedShared.size, ...logStatus };
  }
  async inspectEraseTargets(
    targets: readonly { readonly of: string; readonly key: string }[],
    by: Act["by"],
    allowPrivate: boolean,
  ): Promise<readonly { readonly of: string; readonly key: string; readonly scope: "private" | "shared"; readonly label: string; readonly revision: Revision; readonly attachments: readonly string[] }[]> {
    const loaded: AnyCollection[] = [];
    try {
      const out: { readonly of: string; readonly key: string; readonly scope: "private" | "shared"; readonly label: string; readonly revision: Revision; readonly attachments: readonly string[] }[] = [];
      for (const { of: ofId, key } of targets) {
        const entry = await this.#ensureLoaded(ofId);
        if (entry.loaded) loaded.push(entry.loaded);
        if (this.isErased(ofId, key)) throw new Refusal("not-allowed", "this item was already erased for good");
        const table = entry.table;
        if (!table || table.of.place === "device") throw new Refusal("not-allowed", "this item cannot be erased");
        const row = table.get(key) ?? table.deleted(key);
        if (!row) throw new Refusal("not-allowed", "record is not available");
        const isPrivate = row.$.private === true;
        if (isPrivate && (!allowPrivate || by.person !== this.person)) throw new Refusal("not-allowed", "private record is not visible to this caller");
        if (!isPrivate && (!this.#host.keys || !mayErase(this.log.rights, by, ofId, table.rows.get(key)?.made)))
          throw new Refusal("not-allowed", "only the author or a verified maintainer may erase this record");
        const shownField = table.of.shownAs;
        const rawLabel = typeof shownField === "string" ? (row as Record<string, unknown>)[shownField] : undefined;
        const label = typeof rawLabel === "string" && rawLabel.trim() ? rawLabel.trim() : key;
        const attachments = new Set<string>();
        const fileFields = this.#privateFileCols.get(ofId)?.fields;
        const rawRow = table.rows.get(key);
        if (fileFields && rawRow) collectRowPrivateFiles(table, rawRow, fileFields, attachments);
        out.push({ of: ofId, key, scope: isPrivate ? "private" : "shared", label, revision: table.revision(key), attachments: [...attachments] });
      }
      return out;
    } finally {
      for (const of of loaded) await this.unload(of, () => this.#isHeld(of.id));
    }
  }
  async revisionOf(ofId: string, key: string): Promise<Revision | undefined> {
    const entry = await this.#ensureLoaded(ofId);
    try {
      if (this.isErased(ofId, key)) return undefined;
      const table = entry.table;
      if (!table || table.of.place === "device" || table.fate(key) === "travelling") return undefined;
      return table.revision(key);
    } finally {
      if (entry.loaded) await this.unload(entry.loaded, () => this.#isHeld(entry.loaded!.id));
    }
  }
  async wasUndone(actIds: readonly ActId[]): Promise<boolean> {
    if (!actIds.length) return false;
    const wanted = new Set(actIds.map(id => this.#order.name(id)));
    for await (const batch of this.log.all()) {
      for (const act of batch) if (act.undoes && wanted.has(this.#order.name(act.undoes))) return true;
      await this.#work.breathe();
    }
    return false;
  }
  async #sweepStaleErasedImages(): Promise<void> {
    if (!this.#order.hasErased()) return;
    const affected = new Set([...this.erasedTargets()].map(target => target.slice(0, target.indexOf("/"))));
    for (const path of await this.#host.local.list("kernel")) {
      const old = /^kernel\/(.+)\.[a-z0-9]{8}\.json$/.exec(path)?.[1];
      if (old && affected.has(old) && !old.startsWith("device.") && path !== this.#catalog && path !== this.#index
        && path !== this.#images.get(old)?.file) await this.#host.local.remove(path);
    }
  }
  #forget(act: Act, mine: boolean): void {
    this.#erasedAt.set(act.act, act.at);
    for (const target of act.erase!) {
      const key = targetKey(target);
      if (!this.#order.markErased(key, act.act, mine)) continue;
      this.#queueCopies(act.act, target);
      const table = this.#tables.get(target.in);
      const image = this.#images.get(target.in);
      if (mine && this.#privateFileCols.has(target.in)) {
        if (table) {
          const fileFields = this.#privateFileCols.get(target.in)!.fields;
          const row = table.rows.get(target.id);
          if (row) {
            const found = new Set<string>();
            collectRowPrivateFiles(table, row, fileFields, found);
            this.#queuePendingAttachments(found);
          }
        } else {
          const existing = this.#erasedImageBackups.get(target.in);
          if (existing) existing.ids.add(target.id);
          else if (image) this.#erasedImageBackups.set(target.in, { image, ids: new Set([target.id]) });
        }
        this.#erasedPrivateScan = true;
      }
      if (table?.erase(target.id, mine)) this.#lives.touch(target.in, target.id, act);
      if (image?.file) this.#obsolete.add(image.file);
      this.#images.delete(target.in);
      this.#scrubEpoch++;
    }
    if (mine) for (const [id, [line, past]] of this.#deferred) {
      if (line.erase || !this.#readAct(line, true)) continue;
      this.#deferred.delete(id);
      this.#receive(line, past, true);
    }
    if (!mine) {
      for (const [id, missed] of this.#order.withheld) {
        for (const target of act.erase!) missed.delete(targetKey(target));
        if (!missed.size) this.#order.withheld.delete(id);
      }
      for (const [id, [line, past]] of this.#sharedMasks) {
        if (!this.#readAct(line, false)) continue;
        this.#sharedMasks.delete(id);
        this.#receive(line, past, false);
      }
    }
    for (const entry of [...this.#incoming, ...this.#order.blocked.values()]) {
      entry[0] = this.#inherit(entry[0], redact(entry[0], this.#order.erasedScope(this.privateAct(entry[0].act)), this.#order.name));
    }
    let redactedHeld = false;
    for (const [id, list] of [...this.#unconfirmed]) {
      const erased = this.#order.erasedScope(false);
      const next = list.map(held => {
        const raw = this.#inherit(held.raw, redact(held.raw, erased, this.#order.name));
        const line = this.#inherit(held.line, redact(held.line, erased, this.#order.name));
        if (raw === held.raw && line === held.line) return held;
        redactedHeld = true;
        return { ...held, raw, line };
      });
      this.#unconfirmed.set(id, next);
    }
    if (redactedHeld) this.#proofTell();
  }
  async #scrubErased(): Promise<void> {
    while (this.#scrubbedEpoch < this.#scrubEpoch) {
      const epoch = this.#scrubEpoch;
      await this.#collectErasedPrivateAttachments();
      let failed = false;
      for await (const batch of this.log.all(() => { failed = true; })) {
        for (const act of batch) if (act.req && act.redacted?.by.length) {
          const receipt = this.keys.get(act.req);
          if (receipt) receipt.out = undefined;
        }
        await this.#work.breathe();
      }
      await this.purgeDeviceAnswers([...this.erasedTargets()].map(key => {
        const slash = key.indexOf("/");
        return { in: key.slice(0, slash), id: key.slice(slash + 1) };
      }));
      await this.saveNow();
      await this.#sweepStaleErasedImages();
      if (failed || this.log.waiting || this.#late) break;
      this.#scrubbedEpoch = epoch;
    }
  }
  get keys() { return this.#order.keys; }
  readonly deviceAnswers = new Map<string, DeviceAnswer>();
  #answersIndexed = false;
  async indexAnswers(): Promise<void> {
    if (this.#answersIndexed) return;
    await this.#work.do([IMAGES], "now", async () => {
      if (this.#answersIndexed) return;
      const local = this.#host.local;
      for (const path of await local.list("kernel")) {
        if (path.startsWith(DEVICE_ANSWERS)) {
          try {
            const raw = await local.read(path);
            if (!raw) continue;
            const entries = JSON.parse(raw) as unknown;
            if (!Array.isArray(entries)) continue;
            for (const entry of entries) {
              if (Array.isArray(entry) && typeof entry[0] === "string" && entry[1] && typeof entry[1] === "object") {
                this.deviceAnswers.set(entry[0], entry[1] as DeviceAnswer);
              }
            }
          } catch { }
          continue;
        }
        if (!path.startsWith(DEVICE)) continue;
        const name = path.slice(DEVICE.length);
        if (!name || name.includes("/") || this.#tables.has(name)) continue;
        try {
          const text = await local.read(path);
          if (!text) continue;
          const body = await this.#unwrapDevice(text);
          if (body.includes('"answers":')) for (const [key, answer] of JSON.parse(body).answers ?? []) this.deviceAnswers.set(key, answer);
        } catch { }
      }
      this.#answersIndexed = true;
    });
  }
  #n = 0;
  #personalN = 0;
  #linked = false;
  #index = "";
  #indexed = 0;
  get #privateIds() { return this.#order.privateIds; }
  readonly #pendingIds = new Set<string>();
  readonly person: string;
  get privateFiles() { return this.log.privacy; }
  privateAct(id?: string): boolean { return !!id && this.#order.personal.has(id); }
  privateEvent(act?: Act): boolean { return !!act && (this.privateAct(act.act) || act.do.some(c => this.privateRecord(c.id))); }
  privateRecord(id: string): boolean { return this.#privateIds.has(id) || this.#pendingIds.has(id); }
  privatePlace(id: string): boolean {
    if (!this.#privateIds.has(id)) return false;
    for (const table of this.#tables.values()) {
      const row = table.rows.get(id);
      if (row && !this.privateAct(row.last.act)) return false;
      if (table.fate(id) === "deleted" || table.fate(id) === "erased") return false;
    }
    return true;
  }
  visible(by: Act["by"], id: string): boolean { return by.person === this.person || !this.privateRecord(id); }
  #began = false;
  ready = false;
  #unsaved = false;
  #catalog: string | undefined;
  readonly #directories = new Map<string, string>();
  #previous = "";
  readonly #paths = new Set<string>();
  readonly #reserved = new Map<string, Promise<Act>>();
  readonly #incoming: [Act, boolean][] = [];
  readonly #since = new Map<ActId, string>();
  readonly #partial = new Map<string, Set<ActId>>();
  #scan = false;
  #audit = false;
  #late = false;
  #during: Act[] | undefined;
  readonly #missing = new Set<ActId>();
  readonly #retry = new Set<string>();
  readonly #tables = new Map<string, Table>();
  readonly #images = new Map<string, Image>();
  readonly #obsolete = new Set<string>();
  readonly #lives: Lives;
  readonly #deviceUnread = new Map<string, string>();
  readonly #unavailable = new Set<string>();
  #privateRevision = 0;
  readonly #schemas = new Map<string, AnyCollection>();
  readonly #privateFileCols = new Map<string, { readonly of: AnyCollection; readonly fields: ReadonlyMap<string, Type<any>> }>();
  #isHeld: (id: string) => boolean = () => false;
  readonly #files: FileUses;
  #more: () => unknown = () => undefined;

  constructor(host: Host, work: Work, device: string, stop: AbortSignal, news: News, person: string, team: boolean, onAside?: (count: number, newer: boolean) => void) {
    this.person = person;
    this.#team = team;
    this.#host = host;
    this.#work = work;
    this.#lives = new Lives(work, this.#tables);
    this.#news = news;
    this.#stop = stop;
    this.#onAside = onAside;
    this.device = device;
    this.log = new Log(host, device, stop, () => void work.watch("carrier", () => host.carrier?.nudge()), team ? person : undefined, this.#readAct);
    this.log.admit = act => this.#rankAct(act);
    this.log.taken = id => this.#order.seen.has(id) || this.#order.blocked.has(id);
    this.#claimWriter(this.log.shared.name, this.device, 0);
    if (team) {
      this.log.checkWriter = () => true;
      this.teamRights = new TeamRights({
        canCheck: !!host.keys,
        order: () => this.#order,
        stamp: this.#stampOf,
        proof: act => {
          const signedBy = this.log.signers.get(act) ?? null, here = act.device === this.device && (this.log.justWritten.has(act) || this.origin(act));
          return { signedBy, here, local: here && act.by.person === this.person && (this.log.justWritten.has(act) || signedBy !== null && signedBy === host.keys?.id) };
        },
        changed: (of, id, act) => {
          if (!act) return this.#lives.attach(of);
          this.#lives.touch(of, id, act);
          this.#lives.settle(act);
        },
      });
    }
    host.disk.leaving?.(signal => this.scrubShared(signal), stop);
    this.#files = new FileUses({
      schemas: this.#schemas, fileColumns: this.#privateFileCols, isHeld: name => this.#isHeld(name),
      log: this.log, work, stop, tables: this.#tables, order: () => this.#order, now: () => host.clock.now(), whole: () => !this.#hasUnloadedPrivateWork(),
      mark: () => stop.aborted || this.#late || this.#pendingIds.size ? undefined : this.#privateRevision,
      unreadable: name => this.#retry.has(name), load: of => this.load(of), unload: (of, isHeld) => this.unload(of, isHeld),
    });
  }

  watchPrivateFiles(cols: readonly AnyCollection[], isHeld: (id: string) => boolean): void {
    this.#isHeld = isHeld;
    this.#privateFileCols.clear();
    this.#schemas.clear();
    this.#neverShared.clear();
    this.#proven.clear();
    for (const of of cols) {
      this.#schemas.set(of.id, of);
      if (of.neverShared) this.#neverShared.add(of.id);
      if (of.proven) this.#proven.set(of.id, of.proven === true ? true : new Set(of.proven));
      const fields = new Map(Object.entries(of.fields as Fields).filter(([, t]) => hasPrivateFile(t)));
      if (fields.size) this.#privateFileCols.set(of.id, { of, fields });
    }
  }
  putPrivateFile(bytes: Uint8Array): Promise<string> { return this.log.privacy.putBytes(bytes); }
  getPrivateFile(name: string): Promise<Uint8Array | undefined> { return this.log.privacy.getBytes(name, known => this.#files.has(known)); }

  #base: File[] = [];
  async verified(head: Head | undefined): Promise<Head | undefined> {
    if (!head) return;
    const base = head.catalog ? decoded(await this.#host.local.read(head.catalog)) : [];
    const ids = head.personal ? decoded(await this.#host.local.read(head.personal.ids)) : [];
    if (!Array.isArray(base) || !base.every(row => Array.isArray(row) && typeof row[0] === "string" && typeof row[1] === "string")) return;
    if (!Array.isArray(ids) || !ids.every(id => typeof id === "string")) return;
    this.#base = base;
    this.#order.privateIds = new Set(ids);
    return head;
  }

  async open(head: Head | undefined, more: () => unknown): Promise<void> {
    this.#more = more;
    if (!head) return this.saveNow();
    this.#began = head.began;
    const order = this.#order;
    this.log.origins = Seen.from(head.origins);
    this.#claimWriter(this.log.shared.name, this.device, 0);
    for (const [writer] of this.log.origins.runs()) this.#claimWriter(writer, this.device, 0);
    for (const [writer, device, number] of head.writers ?? []) this.#claimWriter(writer, device, number);
    this.#n = head.n;
    this.log.shared.mine = head.mine;
    if (head.personal) {
      for (const group of head.personal.groups ?? []) this.log.groups.add(group);
      order.personal = Seen.from(head.personal.acts);
      this.log.personal.mine = head.personal.mine;
      this.#personalN = head.personal.n;
      this.#linked = !!head.personal.linked;
      this.#index = head.personal.ids;
      this.#indexed = this.#privateIds.size;
    }
    order.seen = Seen.from(head.seen);
    const pending = head.copyWork?.device === this.device && Array.isArray(head.copyWork.pending) ? new Set(head.copyWork.pending) : undefined;
    this.#loadErased(head.erased, undefined, pending);
    this.#loadErased(head.erasedShared, false, pending);
    for (const [id, sum] of head.eraseDigests ?? []) order.erasedDigests.set(id, sum);
    for (const [id, keys] of head.withheld ?? []) if (keys.length) order.withheld.set(id, new Set(keys));
    this.#catalog = head.catalog;
    for (const id of head.missing) this.#missing.add(id);
    for (const [name, holds, length, joined, pointers] of [...this.#base, ...head.files]) {
      if (pointers && !Array.isArray(pointers)) this.#directories.set(name, pointers.image);
      else this.#directories.delete(name);
      if (holds === null) this.log.files.delete(name);
      else this.log.files.set(name, { holds: Seen.from(holds), length, ...(joined != null && { joined }), ...(pointers && { directory: new Directory(pointers) }) });
    }
    this.#base = [];
    for (const path of head.pendingEraseFiles ?? []) this.log.files.delete(path);
    for (const [name] of head.files) this.log.changed.add(name);
    for (const [name, reason] of head.unread) this.log.unread.set(name, reason);
    for (const one of head.incoming) this.#incoming.push(one);
    for (const [key, receipt] of head.keys) order.remember(key, receipt);
    for (const [name, image] of head.images) this.#images.set(name, image);
    await this.#sweepStaleErasedImages();
    for (const [id, since] of head.since) this.#since.set(id, since);
    for (const [name, root] of head.names) order.names.set(name, root);
    for (const [name, stamp] of head.first) order.first.set(name, stamp);
    for (const id of head.skips) order.skipped.add(id);
    for (const [act, past, signer, group] of head.blocked) {
      if (signer) this.log.signers.set(act, signer);
      else if (group) this.log.groupSums.set(act, group);
      this.#receive(act, past);
    }
    for (const [id, reason] of head.held ?? []) this.#unconfirmedRestore.set(id, reason);
    for (const [id, rank] of head.unproven ?? []) this.#unprovenSeen.set(id, rank);
    this.#previous = JSON.stringify(head);
    await this.#scrubAtOpening();
  }
  origin(act: Act): boolean { return this.log.owns(act); }
  async hash(value: unknown): Promise<string> { return (await this.#host.hash(canonical(value))).slice(0, 20); }

  look(path?: string, audit = false): Promise<void> {
    if (path === undefined) this.#scan = true;
    else if (path.startsWith("log/") || path.startsWith("private/log/")) this.#paths.add(path);
    else return Promise.resolve();
    this.#audit ||= audit;
    return this.#work.once("kernel:look", "now", async () => {
      const startup = !this.ready;
      if (startup) await this.log.clean();
      if (startup) await this.#scrubAtOpening();
      const first = !this.#began, scan = !this.ready || this.#scan, verify = this.#audit;
      const rechecking = new Set(this.#recheck);
      const paths = scan ? undefined : [...new Set([...this.#paths, ...this.#recheck])];
      const extra = scan ? [...this.#recheck] : [];
      this.#scan = this.#audit = false;
      this.#paths.clear();
      this.#recheck.clear();
      const markers: [Act, boolean, string][] = [], visited = new Set<string>();
      let retryNeeded = false;
      const ingest = async (batch?: Iterable<string>) => {
        for await (const [name, acts] of this.log.look(batch, verify)) {
          visited.add(name);
          this.#sharedFiles.delete(name);
          const mine = name.startsWith("private/"), isRecheck = rechecking.has(name);
          for (const act of acts) try {
            if (!mine && !isRecheck && !act.erase && !this.knows(act.act) && !this.#order.blocked.has(act.act)
              && !this.#sharedMasks.has(act.act) && !this.#seenEvidence.has(act.act)
              && (this.#neededForErase.size && act.do.some(c => this.#neededForErase.has(targetKey(c)))
                || this.#sharedFiles.size && ATTEST_OPS.has(act.op))) {
              this.#seenEvidence.add(act.act);
              retryNeeded = true;
            }
            if (!mine && act.erase) {
              if (!this.log.rights) {
                this.#sharedFiles.add(name);
                continue;
              }
              if (!this.knows(act.act)) {
                if (sharedMarker(act, this.log.rights)) markers.push([act, first && !this.origin(act), name]);
                continue;
              }
            }
            if (!mine && act.redacted && (!this.log.signed.has(act) || !this.log.rights) && !this.knows(act.act)) {
              if (!this.#readAct(act, false)) this.#sharedFiles.add(name);
            }
            if (mine && act.erase && this.#host.keys && !this.log.owns(act) && !this.#provenErase.has(act.act) && await this.log.proven(act.act)) {
              this.#provenErase.add(act.act);
            }
            this.#receive(act, first && !this.origin(act), mine);
          } catch (error) { this.log.unread.set(name, "invalid act " + act.act + ": " + String(error)); }
          await this.#work.breathe();
        }
      };
      await ingest(paths);
      if (startup && this.#unconfirmedRestore.size) await this.#restoreUnconfirmed();
      const pending = extra.filter(name => !visited.has(name));
      if (pending.length) await ingest(pending);
      if (retryNeeded && this.#sharedFiles.size) {
        const recheckNow = [...this.#sharedFiles].filter(name => !visited.has(name) && !rechecking.has(name));
        for (const name of recheckNow) rechecking.add(name);
        if (recheckNow.length) await ingest(recheckNow);
      }
      if (markers.length) this.#lives.flush("guard.maintainers");
      await this.#reviewShared(markers);
      if (!this.#sharedFiles.size) { this.#neededForErase.clear(); this.#seenEvidence.clear(); }
      for (const [id, [marker, past]] of this.#deferred) if (marker.erase && this.#readAct(marker, true)) {
        this.#deferred.delete(id);
        this.#receive(marker, past, true);
      }
      if (!this.ready && (this.log.shared.mine || this.log.personal.mine)) {
        const held = this.#held();
        this.#late ||= [...this.log.origins.runs()].some(run => this.#order.seen.covers(...run) && !held.covers(...run));
      }
      if (this.#late || this.#retry.size) await this.#rebuild();
      if (!this.ready && !this.#linked && this.log.linked && this.log.groups.size) {
        try {
          await this.commit({ by: { person: this.person }, via: "automatic", op: "identity.link", do: [],
            link: { author: this.log.linked, groups: [...this.log.groups] } }, undefined, undefined, true);
          this.#linked = true;
        } catch (error) {
          if (!(error instanceof Refusal && error.code === "private")) throw error;
          this.#host.privacy?.tell?.(error.says);
        }
      }
      this.#began = this.ready = true;
      await this.#scrubErased();
      if (this.#order.hasErased() && !this.#stop.aborted) await this.#redactOwnFiles();
      if (this.#pendingAttachmentsDirty) {
        this.#pendingAttachmentsDirty = false;
        await this.#persistPendingAttachments().catch(error => this.#work.report(ERASE_ATTACHMENTS, error));
      }
      if (this.#pendingAttachments.size && !this.#stop.aborted) {
        await this.#drainPendingAttachments().catch(error => this.#work.report(ERASE_ATTACHMENTS, error));
      }
      if (this.#scrubPending) await this.#scrubAtOpening();
      this.#tell();
      if (this.#onAside) {
        let count = 0, newer = false;
        for (const [, reason] of this.log.reported) {
          count += asideLines(reason).length;
          newer ||= needsUpdate(reason);
        }
        if (count !== this.#aside || newer !== this.#newer) {
          this.#aside = count;
          this.#newer = newer;
          void this.#work.watch("store.aside", () => this.#onAside?.(count, newer));
        }
      }
      if (first) void this.#work.once("kernel:save", "idle", () => this.#save(), [IMAGES]);
      if (startup) this.#files.sweepSoon();
    });
  }
  #tell(): void {
    for (const [act, past] of this.#incoming.splice(0)) try { this.#news(act, past); } catch (error) { this.#work.report(act.op, error); }
  }
  #mark = (act: Act, need: string[]): void => {
    for (const id of need) if (!this.#since.has(id)) this.#since.set(id, when(this.#host.clock.now()));
    for (const { in: name, id } of act.do) {
      const key = name + "/" + id, waiting = this.#partial.get(key) ?? new Set<string>();
      if (need.length) this.#partial.set(key, waiting.add(act.act));
      else if (waiting.delete(act.act) && !waiting.size) this.#partial.delete(key);
      const row = this.#tables.get(name)?.rows.get(id);
      if (row) { row.shown = undefined; this.#lives.touch(name, id, act); }
    }
  };
  #fillWithheld(raw: Act, line: Act, history: boolean): void {
    const order = this.#order, missed = order.withheld.get(line.act);
    if (!missed) return;
    if (order.blocked.has(line.act)) {
      const prior = order.blocked.get(line.act)![0];
      if (line.do.length <= prior.do.length) return;
      order.blocked.delete(line.act);
      for (const [id, waiting] of order.waiting) {
        waiting.delete(line.act);
        if (!waiting.size) order.waiting.delete(id);
      }
      for (const c of prior.do) {
        const key = c.in + "/" + c.id, pending = this.#partial.get(key);
        if (pending?.delete(line.act) && !pending.size) this.#partial.delete(key);
      }
      order.withheld.delete(line.act);
      this.#receive(raw, history, false);
      return;
    }
    const restored = line.do.filter(c => missed.has(targetKey(c)));
    if (!restored.length) return;
    const stamp = this.#stampOf(line), twin = order.name(line.act) !== line.act;
    for (const c of restored) {
      missed.delete(targetKey(c));
      const table = this.#tables.get(c.in);
      if (!table) {
        const img = this.#images.get(c.in);
        if (img) { if (img.file) this.#obsolete.add(img.file); this.#images.delete(c.in); }
      } else if (table.of.place !== "device") {
        if (!table.review && (parents(c).some(order.absent) || table.rows.has(c.id))) this.#late = true;
        else if (!table.review && table.admits(line)) { table.fold(stamp, c, twin); this.#lives.touch(c.in, c.id, line); }
      }
    }
    if (!missed.size) order.withheld.delete(line.act);
    this.#lives.settle(line);
    if (this.ready) this.keep();
  }
  #receive(raw: Act, history: boolean, mine = this.privateAct(raw.act)): void {
    const order = this.#order;
    if (!mine && this.teamRights?.receive(raw, false)) this.#n = Math.max(this.#n, raw.n);
    if (!mine && order.withheld.has(raw.act) && (order.seen.has(raw.act) || order.blocked.has(raw.act))) {
      const line = this.#readAct(raw, false);
      if (line) this.#fillWithheld(raw, line, history);
      return;
    }
    if (order.seen.has(raw.act) || order.blocked.has(raw.act)) {
      if (!mine && this.#team && this.#host.keys) {
        const seenRank = this.#unprovenSeen.get(raw.act);
        if (seenRank !== undefined && this.#rankAct(raw) > seenRank) {
          this.#late = true;
          if (this.ready && !this.#during) void this.#work.once("kernel:late-proof", "now", () => this.#rebuild());
        }
      }
      return;
    }
    const line = this.#readAct(raw, mine);
    if (!line) {
      if (!mine && raw.redacted && this.log.signed.has(raw)) this.#sharedMasks.set(raw.act, [raw, history]);
      if (mine && (raw.redacted || raw.erase && !raw.by.agent && (raw.by.person === this.person || raw.by.person === this.log.linked) && this.#eraseTrusted(raw))) this.#deferred.set(raw.act, [raw, history]);
      return;
    }
    if (!mine && this.#needsProof(line)) {
      const verdict = this.#decide(line);
      if (verdict !== "yes") { this.#holdAct(raw, line, history, mine, verdict); return; }
    }
    this.#intake(raw, line, history, mine);
  }
  #intake(raw: Act, line: Act, history: boolean, mine: boolean): void {
    const order = this.#order;
    if (order.seen.has(line.act) || order.blocked.has(line.act)) return;
    if (this.#unconfirmed.delete(line.act)) this.#proofTell();
    if (!mine && raw.redacted && line.do.length < raw.do.length) {
      const keptKeys = new Set(line.do.map(targetKey));
      const missed = new Set(raw.do.filter(c => c.redacted && !keptKeys.has(targetKey(c))).map(targetKey));
      if (missed.size) order.withheld.set(raw.act, missed);
    }
    this.#deferred.delete(line.act);
    this.#sharedMasks.delete(line.act);
    if (line.erase) this.#forget(line, mine);
    if (mine) { order.notePrivate(line); this.#privateRevision++; this.teamRights?.receive(line, true); }
    let deletedPrivateFile = false;
    for (const { act, past, twin } of order.take(line, history, this.#mark)) {
      if (this.privateAct(act.act)) this.#personalN = Math.max(this.#personalN, act.n);
      else this.#n = Math.max(this.#n, act.n);
      this.#since.delete(act.act);
      this.#missing.delete(act.act);
      if (act.after && order.absent(act.after)) this.#missing.add(act.after);
      if (order.skipped.has(act.act)) this.#late = true;
      this.#during?.push(act);
      if (!mine && this.#team && this.#host.keys) {
        const rank = this.#rankAct(act);
        if (rank < 3) this.#unprovenSeen.set(act.act, rank);
        else this.#unprovenSeen.delete(act.act);
      }
      const stamp = this.#stampOf(act);
      for (const change of act.do) {
        if (this.ready && this.#files.droppedBy(change)) deletedPrivateFile = true;
        const table = this.#tables.get(change.in);
        if (table && table.of.place !== "device" && !table.review && table.admits(act)) { table.fold(stamp, change, twin); this.#lives.touch(change.in, change.id, act); }
        const tail = this.#images.get(change.in)?.since;
        if (!table && tail && tail.at(-1) !== act.act) tail.push(act.act);
      }
      if (!twin) this.#incoming.push([act, past]);
    }
    this.#lives.settle(line);
    if (deletedPrivateFile) this.#files.sweepSoon();
    if (this.ready) this.keep();
  }
  missing(of: string, id: string): string[] {
    const waiting = [...this.#partial.get(of + "/" + id) ?? []];
    return [...new Set(waiting.flatMap(key => this.#order.blocked.get(key)![0].do.flatMap(parents).filter(id => this.#order.absent(id) && !this.#order.blocked.has(id))))];
  }
  busy(changes: Act["do"]): Promise<void> | undefined {
    const pending = changes.map(c => this.#reserved.get(c.in + "/" + c.id)).filter(p => p !== undefined);
    return pending.length ? Promise.allSettled(pending).then(() => undefined) : undefined;
  }
  commit(what: Write, signal?: AbortSignal, device?: string, privateOnly = false, onSaved?: (act: Act) => void): Promise<Act> {
    const reachesOnly = what.op === "store.erase" && what.do.length > 0 && what.do.every(c => c.in === "ops.reaches");
    if (this.#team && !this.#host.keys && this.#host.device?.key === null && !privateOnly && what.do.some(c => this.#changeNeedsProof(c)))
      throw new Refusal("not-allowed", {
        en: "This device cannot sign, so approvals, votes, decisions and member names written here would not count for anyone. Use a device that can sign.",
        zh: "这台设备无法签名，在这里作出的通过、投票、决定和成员改名都不会被别人计入。请在能签名的设备上操作。",
      });
    if (what.erase || what.redacted || (what.op === "store.erase" && !reachesOnly) || what.do.some(c => c.redacted)) throw new Refusal("not-allowed", "use the reviewed erase operation");
    if (what.do.some(c => this.isErased(c.in, c.id, privateOnly ? "private" : undefined))) throw new Refusal("erased", "this record was erased for good");
    return this.#commit(what, signal, device, privateOnly, onSaved);
  }
  #commit(what: Write, signal?: AbortSignal, device?: string, privateOnly = false, onSaved?: (act: Act) => void): Promise<Act> {
    if (!namedAuthor(what.by) || what.do.some(({ old }) => old && [old.by, old.made?.by].some(author => author !== undefined && !namedAuthor(author))))
      throw new Refusal("invalid", "an author needs a person and, for an agent, its ID");
    const local = what.do.find(c => this.#tables.get(c.in)?.of.place === "device")?.in ?? device;
    if (local && (this.#tables.get(local)?.of.place !== "device" || what.do.some(c => c.in !== local))) throw new Refusal("invalid", "a device change must stay in one device collection");
    if (this.busy(what.do)) throw new Refusal("stale", "an earlier change is being saved");
    const skipped = what.skips?.some(id => {
      if (this.privateAct(id) || this.#order.personal.hasWriter(id)) return true;
      for (const waiting of this.#order.waiting.get(id) ?? []) {
        const child = this.#order.blocked.get(waiting)?.[0];
        if (child && (this.privateAct(child.act) || child.do.some(c => this.privateRecord(c.id)))) return true;
      }
      return false;
    });
    const mine = !local && (privateOnly || this.privateAct(what.cause) || this.privateAct(what.undoes) || what.do.some(c => personal.has(c) || this.privateRecord(c.id)) || skipped);
    if (mine) {
      if (what.by.person !== this.person || what.do.some(c => !c.made && !this.privateRecord(c.id))) separate();
      for (const c of what.do) this.#pendingIds.add(c.id);
    } else if (!local) {
      if (refers(what, this.#personalN || this.#pendingIds.size || this.#privateIds.size ? id => this.privateRecord(id) || this.privateAct(id) : undefined)) separate();
      if (what.do.some(c => this.#files.namedIn(c))) separate();
    }
    const n = mine ? this.#personalN = Math.min(LAST_N, this.#personalN + 1) : this.#n = Math.min(LAST_N, this.#n + 1);
    const solo = mine && this.log.privacy.owner === undefined;
    const draft = { v: 1 as const, n, at: when(this.#host.clock.now()), device: this.device, ...what, ...(solo && { solo: this.log.soloGroup() }),
      ...(solo && this.log.groups.size > 1 && { link: { author: this.person, groups: [...this.log.groups] } }) };
    const write = local ? this.#draft({ ...draft, act: this.#host.random(12) + ".1" }, local, signal, onSaved) : this.log.append(draft, mine ? this.log.personal : this.log.shared, signal);
    const saved = write.then(act => {
      if (!local) { onSaved?.(act); this.#claimWriter(splitId(act.act)[0], this.device, 0); this.#receive(act, false, mine); this.#tell(); }
      else try { this.#news(act, false, true); } catch (error) { this.#work.report(act.op, error); }
      return act;
    }).finally(() => {
      for (const c of what.do) { this.#reserved.delete(c.in + "/" + c.id); if (mine) this.#pendingIds.delete(c.id); }
    });
    for (const c of what.do) this.#reserved.set(c.in + "/" + c.id, saved);
    return saved;
  }
  #erasedPlan(plan: Plan): boolean {
    return plan.records.some(record => this.isErased(record.in, record.id));
  }
  async #scrubQuestions(table: Table): Promise<Table> {
    let kept: Table | undefined;
    for (const row of table.all()) {
      if (!this.#erasedPlan(row.plan as Plan)) continue;
      kept ??= table.copy([]);
      kept.erase(table.key(row));
    }
    if (!kept) return table;
    for (const id of table.rows.keys()) if (!kept.rows.has(id)) await this.#removeDeviceRow(QUESTIONS, id);
    return kept;
  }
  async #asideDamagedDevice(path: string, name: string, raw: string | undefined, reason: string, error: unknown): Promise<void> {
    const local = this.#host.local, asidePath = deviceAsidePath(path);
    const firstHere = !this.#deviceUnread.has(path);
    const alreadyAside = raw !== undefined && (await local.read(asidePath).catch(() => undefined)) === raw;
    this.#deviceUnread.set(path, reason);
    let savedAside = alreadyAside;
    if (raw !== undefined && !alreadyAside) {
      try {
        await writeWhole(local, asidePath, raw);
        savedAside = true;
      } catch (asideError) {
        this.#work.report(asidePath, asideError);
      }
    }
    if (name === "config.device-settings") {
      if (!this.#tables.has(name)) this.#unavailable.add(name);
    } else if (savedAside) {
      await local.remove(path).catch(removeError => this.#work.report(path, removeError));
    }
    if (firstHere && !alreadyAside) {
      this.#work.report(path, error);
      this.#host.privacy?.tell?.({
        en: `A damaged local record file (${path}) was set aside so Orbit could finish cleaning erased records.`,
        zh: `已将损坏的本地记录文件（${path}）单独保留，以便 Orbit 完成已抹除记录的清理。`,
      });
    }
  }
  async purgeDeviceAnswers(targets: readonly Target[]): Promise<number> {
    const keys = new Set(targets.map(targetKey));
    return this.#work.do([IMAGES], "now", async () => {
      const questions = this.#tables.get(QUESTIONS);
      if (questions) {
        const kept = await this.#scrubQuestions(questions);
        if (kept !== questions) this.#publish(kept);
      }
      const local = this.#host.local;
      let removed = 0;
      for (const path of await local.list("kernel")) {
        if (path.startsWith(DEVICE_ANSWERS)) {
          const name = path.slice(DEVICE_ANSWERS.length);
          let raw: string | undefined;
          try { raw = await local.read(path); }
          catch (error) {
            this.#deviceUnread.set(path, `cannot be read: ${error instanceof Error ? error.message : String(error)}`);
            this.#work.report(path, error);
            continue;
          }
          if (raw === undefined || /^[\0\s]*$/.test(raw)) continue;
          let entries: [string, DeviceAnswer][];
          try {
            const parsed = JSON.parse(raw) as unknown;
            if (!Array.isArray(parsed) || !parsed.every(entry => Array.isArray(entry) && typeof entry[0] === "string" && entry[1] && typeof entry[1] === "object")) throw new Error("malformed");
            entries = parsed as [string, DeviceAnswer][];
          } catch (error) {
            const why = "malformed device records";
            this.#deviceUnread.set(path, why);
            this.#work.report(path, new Refusal("failed", `${path}: ${why}`));
            await writeWhole(local, deviceAsidePath(path), raw).catch(asideError => this.#work.report(deviceAsidePath(path), asideError));
            await local.remove(path).catch(removeError => this.#work.report(path, removeError));
            continue;
          }
          const erase = entries.filter(([, answer]) => Array.isArray(answer.targets) && answer.targets.some(t => keys.has(targetKey(t))));
          if (!erase.length) continue;
          const drop = new Set(erase.map(([key]) => key));
          const remaining = entries.filter(([id]) => !drop.has(id));
          if (remaining.length) await writeWhole(local, path, JSON.stringify(remaining));
          else await local.remove(path);
          for (const id of drop) {
            this.#tables.get(name)?.answers.delete(id);
            this.deviceAnswers.delete(id);
            removed++;
          }
          continue;
        }
        if (!path.startsWith(DEVICE)) continue;
        const name = path.slice(DEVICE.length);
        if (!name || name.includes("/")) continue;
        let raw: string | undefined;
        try {
          raw = await local.read(path);
        } catch (error) {
          await this.#asideDamagedDevice(path, name, undefined, `cannot be read: ${error instanceof Error ? error.message : String(error)}`, error);
          continue;
        }
        if (raw === undefined || /^[\0\s]*$/.test(raw)) continue;
        let data: { rows?: unknown; stamps?: unknown; answers?: unknown; sum?: unknown };
        try {
          const parsed = JSON.parse(raw);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("malformed");
          data = parsed as { rows?: unknown; stamps?: unknown; answers?: unknown; sum?: unknown };
        } catch (error) {
          await this.#asideDamagedDevice(path, name, raw, "malformed device records", error);
          continue;
        }
        if (data.sum !== undefined) {
          const signed = /^([\s\S]+),"sum":"([0-9a-f]{20})"\}$/.exec(raw);
          if (!signed || (await this.#host.hash(signed[1]! + "}")).slice(0, 20) !== signed[2]) {
            await this.#asideDamagedDevice(path, name, raw, "is cut or was changed", new Refusal("failed", `${path}: is cut or was changed`));
            continue;
          }
        }
        if (data.answers === undefined) continue;
        if (!Array.isArray(data.answers) || !data.answers.every(entry => Array.isArray(entry) && typeof entry[0] === "string" && entry[1] && typeof entry[1] === "object")) {
          await this.#asideDamagedDevice(path, name, raw, "malformed device records", new Refusal("failed", `${path}: malformed device records`));
          continue;
        }
        const answers = data.answers as [string, DeviceAnswer][];
        const erase = answers.filter(([, answer]) => Array.isArray(answer.targets) && answer.targets.some(t => keys.has(targetKey(t))));
        if (!erase.length) continue;
        const drop = new Set(erase.map(([key]) => key));
        const hasSum = typeof data.sum === "string";
        const { sum: _, ...body } = data;
        body.answers = answers.filter(([id]) => !drop.has(id));
        const bodyText = JSON.stringify(body);
        const text = hasSum ? bodyText.slice(0, -1) + `,"sum":"${(await this.#host.hash(bodyText)).slice(0, 20)}"}` : bodyText;
        await writeWhole(local, path, text);
        if (hasSum) await writeWhole(local, deviceBackupPath(name), text);
        for (const id of drop) {
          this.#tables.get(name)?.answers.delete(id);
          this.deviceAnswers.delete(id);
          removed++;
        }
      }
      return removed;
    });
  }

  async #writeDeviceRow(name: string, id: string, table: Table): Promise<void> {
    const row = table.rowText(id);
    if (!row) return this.#removeDeviceRow(name, id);
    const body = name === "config.device-settings" ? row.slice(0, -1) + `,"sum":"${(await this.#host.hash(row)).slice(0, 20)}"}` : row;
    await writeWhole(this.#host.local, deviceRowPath(name, id), body);
  }

  async #removeDeviceRow(name: string, id: string): Promise<void> {
    await this.#host.local.remove(deviceRowPath(name, id));
  }

  async #writeDeviceAnswers(name: string, answers: ReadonlyMap<string, DeviceAnswer>): Promise<void> {
    const path = deviceAnswerPath(name);
    if (!answers.size) await this.#host.local.remove(path);
    else await writeWhole(this.#host.local, path, JSON.stringify([...answers]));
  }

  async #writeDeviceBackup(name: string, table: Table): Promise<void> {
    const body = table.toText();
    const written = body.slice(0, -1) + `,"sum":"${(await this.#host.hash(body)).slice(0, 20)}"}`;
    const backup = deviceBackupPath(name);
    await writeWhole(this.#host.local, backup, written).catch(error => this.#work.report(backup, error));
  }
  async #draft(act: Act, name: string, signal?: AbortSignal, onSaved?: (act: Act) => void): Promise<Act> {
    await this.#work.do([IMAGES], "now", async () => {
      if (this.#unavailable.has(name)) throw new Refusal("failed", {
        en: "Device settings could not be read. Reopen the workspace before changing them.",
        zh: "无法读取这台设备的设置。请重新打开工作空间后再修改。",
      });
      if (name === QUESTIONS && act.do.some(c => c.set.plan && this.#erasedPlan(c.set.plan as Plan))) {
        throw new Refusal("erased", "this record was erased for good");
      }
      const table = this.#tables.get(name)!, of = table.of, next = table.copy(act.do.map(c => c.id));
      const stamp = act.via === "module" ? { act: act.act, n: act.n, at: act.at, device: act.device } : stampOf(act);
      for (const change of act.do) next.fold(stamp, change);
      const prior = new Set(table.rows.keys());
      const deleted = new Set<string>();
      for (const id of next.rows.keys()) if (next.fate(id) === "deleted") {
        deleted.add(id);
        next.rows.delete(id);
      }
      if (of.most && next.rows.size > of.most) for (const row of [...next.all()].slice(0, -of.most)) next.rows.delete(next.key(row));
      if (act.req) next.answers.set(act.req, { op: act.op, sum: act.sum!, out: act.out, targets: act.do.map(({ in: of, id }) => ({ in: of, id })) });
      const droppedAnswers: string[] = [];
      if (deleted.size) for (const [key, receipt] of next.answers) if (receipt.targets?.some(t => t.in === name && deleted.has(t.id))) {
        droppedAnswers.push(key);
        next.answers.delete(key);
      }
      const isSettings = name === "config.device-settings";
      const touched = new Set(act.do.map(c => c.id));
      const removed = [...prior].filter(id => !next.rows.has(id));
      for (const id of touched) if (next.rows.has(id)) await this.#writeDeviceRow(name, id, next);
      for (const id of removed) await this.#removeDeviceRow(name, id);
      if (act.req || droppedAnswers.length) await this.#writeDeviceAnswers(name, next.answers);
      onSaved?.(act);
      if (isSettings) await this.#writeDeviceBackup(name, next);
      for (const key of droppedAnswers) this.deviceAnswers.delete(key);
      if (act.req && next.answers.has(act.req)) this.deviceAnswers.set(act.req, next.answers.get(act.req)!);
      this.#tables.set(name, next);
      this.#lives.attach(name, act);
    }, signal);
    if (act.do.some(c => this.#files.droppedBy(c))) this.#files.sweepSoon();
    return act;
  }

  nameOf(key: string, sees?: (of: AnyCollection, id: string) => boolean): string {
    for (const table of this.#tables.values()) {
      const of = table.of, field = of.shownAs, prefix = Object.values(of.key ?? {})[0]?.prefix;
      if (typeof field !== "string" || !prefix || !key.startsWith(prefix + ":") || (sees && !sees(of, key))) continue;
      const label = table.get(key)?.[field];
      if (typeof label === "string" && label) return label;
    }
    return this.#host.person?.id === key ? this.#host.person.name : key;
  }

  table(of: AnyCollection): Table {
    const table = this.#tables.get(of.id);
    if (!table) {
      const error = new Unopened(of.id);
      this.#work.report(of.id, error);
      throw error;
    }
    return table;
  }

  has(of: AnyCollection): boolean { return this.#tables.has(of.id); }
  unavailable(name: string): boolean { return this.#unavailable.has(name); }
  knows(id: ActId): boolean { return this.#order.seen.has(id); }
  get known(): string { return this.#order.seen.toString(); }

  async #reviewedTable(of: AnyCollection, rights: TeamRights, recovery?: Recovery): Promise<Table> {
    const acts: [Act, boolean][] = rights.arriving = [];
    try {
      for await (const batch of this.log.written(of.id, () => this.#retry.add(of.id))) { acts.push(...batch); await this.#work.breathe(); }
      return rights.table(of, acts, recovery);
    } finally { rights.arriving = undefined; }
  }
  async teamActs(): Promise<readonly TeamAct[]> {
    if (!this.teamRights) return [];
    const loaded: AnyCollection[] = [];
    try {
      for (const of of this.#schemas.values()) if (of.teamRight && !this.has(of)) { await this.load(of); loaded.push(of); }
      return this.teamRights.acts();
    } finally { for (const of of loaded) await this.unload(of, () => this.#isHeld(of.id)); }
  }

  #publish(table: Table): void {
    const name = table.of.id;
    table.missing = id => (table.review ? this.teamRights!.waiting(name, id) : [...this.#partial.get(name + "/" + id) ?? []].map(key => this.#order.blocked.get(key)![0])).map(act => {
      const since = act.do.flatMap(parents).filter(this.#order.absent).map(one => this.#since.get(one) ?? act.at).sort()[0] ?? act.at;
      return { device: act.device, since };
    });
    this.#tables.set(name, table);
    this.#lives.attach(name);
  }
  #held(): Seen {
    const held = new Seen();
    for (const file of this.log.files.values()) for (const run of file.holds.runs()) held.add(...run);
    return held;
  }
  #restore(acts: Act[]): void {
    const { personal, privateIds, erasedPrivate, erasedShared, erasedDigests, withheld } = this.#order;
    this.#order = Object.assign(new Order(this.#stampOf), { personal, privateIds, erasedPrivate, erasedShared, erasedDigests, withheld });
    this.#partial.clear();
    this.#since.clear();
    this.#missing.clear();
    const best = new Map<ActId, Act>(), bestRank = new Map<ActId, number>();
    for (const line of acts) {
      const prev = best.get(line.act), rank = this.#rankAct(line), prevRank = bestRank.get(line.act) ?? -1;
      if (!prev || rank > prevRank || rank === prevRank && line.do.length > prev.do.length) { best.set(line.act, line); bestRank.set(line.act, rank); }
    }
    let shared: Act | undefined, mine: Act | undefined;
    for (const line of best.values()) for (const { act } of this.#order.take(line, true, this.#mark)) {
      if (act.after && this.#order.absent(act.after)) this.#missing.add(act.after);
      this.#missing.delete(act.act);
      this.#since.delete(act.act);
      if (!this.origin(act)) continue;
      if (this.privateAct(act.act)) { if (!mine || created(mine, act) < 0) mine = act; }
      else if (!shared || created(shared, act) < 0) shared = act;
    }
    this.log.shared.mine = shared?.act;
    this.log.personal.mine = mine?.act;
  }

  #pause = 1000;
  #again(): void {
    if (this.#work.hasTimer(RETRY_LOAD)) return;
    this.#work.after(this.#pause, RETRY_LOAD, () => this.#rebuild());
    this.#pause = Math.min(300_000, this.#pause * 4);
  }
  async prepareIndexRebuild(signal: AbortSignal) {
    const stale = () => new Refusal("stale", "the device indexes changed");
    const inspect = async (stop: AbortSignal) => {
      const known = this.known, files = new Map<string, string>(), names: string[] = [];
      const encoder = new TextEncoder();
      let bytes = 0;
      for (const [name, table] of this.#tables) {
        if (table.of.place === "device") continue;
        names.push(name);
        const path = this.#images.get(name)?.file;
        if (!path) continue;
        const prefix = "kernel/" + name + ".";
        if (!path.startsWith(prefix) || !/^[a-z0-9]{8}\.json$/.test(path.slice(prefix.length)) || path.startsWith("kernel/device.")) throw stale();
        const data = await this.#host.local.read(path);
        if (!data?.startsWith('{"rows":[')) throw stale();
        files.set(path, await this.#host.hash(data));
        bytes += encoder.encode(data).length;
        await this.#work.breathe();
        stop.throwIfAborted();
      }
      if (known !== this.known) throw stale();
      return { indexes: names.length, bytes, files, known, generation: JSON.stringify([names, [...files]]) };
    };
    const plan = await this.#work.do([IMAGES], "now", () => inspect(signal), signal);
    return { indexes: plan.indexes, bytes: plan.bytes, rebuild: async (stop: AbortSignal) => {
      stop.throwIfAborted();
      if (plan.known !== this.known) throw stale();
      const status = await this.check();
      if (status.unread.length || status.missing.length || status.unwritten) throw stale();
      let read = 0;
      await this.#rebuild({ stop, known: plan.known, approved: new Set(plan.files.keys()), verify: async acts => {
        const seen = new Seen();
        for (const act of acts) seen.add(...splitId(act.act));
        if (!this.#order.seen.within(seen) || (await inspect(stop)).generation !== plan.generation) throw stale();
        read = acts.length;
      } });
      return read;
    } };
  }

  async #rebuild(request?: { stop: AbortSignal; known: string; approved: ReadonlySet<string>; verify(acts: readonly Act[]): Promise<void> }): Promise<void> {
    await this.#work.do([IMAGES], "now", async () => {
      const acts: Act[] = this.#during = [];
      let failed = false;
      try {
        for await (const batch of this.log.all(() => { failed = true; })) {
          request?.stop.throwIfAborted();
          acts.push(...batch);
          await this.#work.breathe();
        }
      } finally { this.#during = undefined; }
      if (this.#learnWriters(acts)) this.#late = true;
      if (request) {
        await request.verify(acts);
        request.stop.throwIfAborted();
        if (failed || this.#late || this.#retry.size || this.log.waiting || request.known !== this.known) throw new Refusal("stale", "record replay is incomplete");
      }
      if (failed) return this.#again();
      const teamProof = this.#team && !!this.#host.keys;
      if (this.#late) {
        if (!this.ready || this.#order.blocked.size) this.#restore(acts);
        this.#order.repair(acts, this.#rankAct);
        if (teamProof) {
          this.#unprovenSeen.clear();
          for (const act of this.#order.replay(acts, this.#rankAct)) {
            if (this.privateAct(act.act)) continue;
            const rank = this.#rankAct(act);
            if (rank < 3) this.#unprovenSeen.set(act.act, rank);
          }
        }
        for (const image of this.#images.values()) this.#obsolete.add(image.file);
        this.#images.clear();
      }
      for (const act of acts) {
        if (!this.#order.seen.has(act.act) || !this.#needsProof(act) || this.#ownAct(act)) continue;
        const verdict = this.#decide(act);
        if (verdict === "no" || verdict === "device") this.#holdAct(act, act, false, false, verdict, true);
      }
      const ready: Table[] = [];
      for (const [name, old] of this.#tables) if (old.of.place !== "device" && (request || this.#late || this.#retry.has(name))) {
        const table = old.review ? await this.#reviewedTable(old.of, this.teamRights!, old.recovery) : new Table(old.of, this.#order, old.recovery, undefined, this.#admitsAct, this.#stampOf, this.#rankAct, teamProof);
        if (!table.review) table.replay(acts);
        ready.push(table);
      }
      for (const table of ready) this.#publish(table);
      if (request) return this.#save(request.approved);
      this.#work.forget(RETRY_LOAD);
      this.#pause = 1000;
      this.#retry.clear();
      this.#late = false;
      this.keep();
    }, request?.stop);
  }

  async #loadDevice(of: AnyCollection, recovery?: Recovery): Promise<void> {
    const name = of.id, local = this.#host.local, path = devicePath(name), rowPrefix = path + "/", backupPath = deviceBackupPath(name), answerPath = deviceAnswerPath(name);
    const files = await local.list("kernel");
    const listed = files.includes(path);
    const deviceSettings = name === "config.device-settings";
    const parse = async (raw: string) => Table.from(of, await this.#unwrapDevice(raw), undefined, recovery);
    let text: string | undefined, readFailed: unknown;
    if (listed) {
      try { text = await local.read(path); if (text === undefined) readFailed = new Error("missing listed file"); }
      catch (error) { readFailed = error; }
    }
    const empty = !deviceSettings && text !== undefined && /^[\0\s]*$/.test(text);
    let table: Table | undefined, reason: string | undefined;
    if (readFailed !== undefined) reason = `cannot be read: ${readFailed instanceof Error ? readFailed.message : String(readFailed)}`;
    else if (text !== undefined && !empty) {
      try { table = await parse(text); }
      catch (error) { reason = error instanceof Error && error.message === "checksum" ? "is cut or was changed" : "malformed device records"; }
    }
    if (reason) {
      this.#deviceUnread.set(path, reason);
      if (readFailed !== undefined) this.#work.report(path, readFailed);
      else if (deviceSettings) this.#work.report(path, new Refusal("failed", `${path}: ${reason}`));
      if (text !== undefined) await writeWhole(local, deviceAsidePath(path), text).catch(error => this.#work.report(deviceAsidePath(path), error));
    }
    if (table) {
      if (deviceSettings) await this.#writeDeviceBackup(name, table);
      for (const id of table.rows.keys()) await this.#writeDeviceRow(name, id, table);
      if (table.answers.size) await this.#writeDeviceAnswers(name, table.answers);
      else await local.remove(answerPath).catch(error => this.#work.report(answerPath, error));
      await local.remove(path).catch(error => this.#work.report(path, error));
      this.#unavailable.delete(name);
    } else {
      const rowPaths = files.filter(file => file.startsWith(rowPrefix));
      const parsed = new Table(of, undefined, recovery);
      let rowReason: string | undefined;
      const bodies: { order: number; act: string; body: string }[] = [];
      for (const rowPath of rowPaths) {
        let raw: string | undefined, failed: unknown;
        try { raw = await local.read(rowPath); if (raw === undefined) failed = new Error("missing listed file"); }
        catch (error) { failed = error; }
        if (failed !== undefined) {
          const why = `cannot be read: ${failed instanceof Error ? failed.message : String(failed)}`;
          this.#deviceUnread.set(rowPath, why);
          this.#work.report(rowPath, failed);
          if (deviceSettings) rowReason = why;
          continue;
        }
        if (raw === undefined || /^[\0\s]*$/.test(raw)) continue;
        try {
          const body = await this.#unwrapDevice(raw);
          const packed = JSON.parse(body) as { rows?: [unknown, unknown, unknown][]; stamps?: { n?: number; act?: string }[] };
          const at = packed.rows?.[0]?.[2], stamp = typeof at === "number" ? packed.stamps?.[at] : undefined;
          bodies.push({ order: Number(stamp?.n ?? 0), act: String(stamp?.act ?? ""), body });
        } catch (error) {
          const why = error instanceof Error && error.message === "checksum" ? "is cut or was changed" : "malformed device records";
          await this.#asideDamagedDevice(rowPath, name, raw, why, new Refusal("failed", `${rowPath}: ${why}`));
          if (deviceSettings) rowReason = why;
        }
      }
      bodies.sort((a, b) => a.order - b.order || (a.act < b.act ? -1 : a.act === b.act ? 0 : 1));
      for (const entry of bodies) parsed.overlay(entry.body);
      let answerRaw: string | undefined;
      try { answerRaw = await local.read(answerPath); }
      catch (error) { this.#deviceUnread.set(answerPath, `cannot be read: ${error instanceof Error ? error.message : String(error)}`); this.#work.report(answerPath, error); }
      if (answerRaw !== undefined && !/^[\0\s]*$/.test(answerRaw)) {
        try {
          const entries = JSON.parse(answerRaw) as unknown;
          if (!Array.isArray(entries) || !entries.every(entry => Array.isArray(entry) && typeof entry[0] === "string" && entry[1] && typeof entry[1] === "object")) throw new Error("malformed");
          for (const [key, answer] of entries as [string, DeviceAnswer][]) parsed.answers.set(key, answer);
        } catch (error) {
          const why = "malformed device records";
          this.#deviceUnread.set(answerPath, why);
          this.#work.report(answerPath, new Refusal("failed", `${answerPath}: ${why}`));
          await writeWhole(local, deviceAsidePath(answerPath), answerRaw).catch(asideError => this.#work.report(deviceAsidePath(answerPath), asideError));
          await local.remove(answerPath).catch(removeError => this.#work.report(answerPath, removeError));
        }
      }
      table = parsed;
      if (deviceSettings) {
        const backupListed = files.includes(backupPath);
        const recovered = !!reason || !!rowReason || (!listed && rowPaths.length === 0 && backupListed);
        let backupRecovered = false;
        if (recovered) {
          try {
            const backupText = await local.read(backupPath);
            if (backupText !== undefined) {
              table = await parse(backupText);
              backupRecovered = true;
              if (!reason && !rowReason && !empty) {
                this.#deviceUnread.set(path, "missing primary file; recovered from backup");
                this.#work.report(path, new Refusal("failed", `${path}: recovered from backup`));
              }
            } else if (backupListed) throw new Error("missing listed backup");
          } catch (error) {
            this.#deviceUnread.set(backupPath, "cannot read the backup");
            this.#work.report(backupPath, error);
          }
        }
        if (readFailed !== undefined || ((!!reason || !!rowReason || (backupListed && !listed && rowPaths.length === 0)) && !backupRecovered)) this.#unavailable.add(name);
        else this.#unavailable.delete(name);
      } else this.#unavailable.delete(name);
    }
    if (!table) table = new Table(of, undefined, recovery);
    if (of.most && table.rows.size > of.most) {
      for (const row of [...table.all()].slice(0, table.rows.size - of.most)) {
        const id = table.key(row);
        table.rows.delete(id);
        await this.#removeDeviceRow(name, id);
      }
    }
    if (name === QUESTIONS) table = await this.#scrubQuestions(table);
    for (const [key, answer] of table.answers) this.deviceAnswers.set(key, answer);
    this.#publish(table);
    if (table.last) this.#n = Math.max(this.#n, table.last.n);
  }

  load(of: AnyCollection, recovery?: Recovery): Promise<void> {
    if (this.has(of)) return Promise.resolve();
    return this.#work.do([IMAGES], "now", async () => {
      if (this.has(of)) return;
      const name = of.id, local = this.#host.local;
      if (of.place === "device") {
        await this.#loadDevice(of, recovery);
        return;
      }
      const image = this.#images.get(name);
      if (of.teamRight && this.teamRights) {
        if (image?.file) this.#obsolete.add(image.file);
        this.#images.delete(name);
        this.#publish(await this.#reviewedTable(of, this.teamRights, recovery));
        if (this.#retry.has(name)) this.#again();
        return;
      }
      const teamProof = this.#team && !!this.#host.keys;
      let table = new Table(of, this.#order, recovery, undefined, this.#admitsAct, this.#stampOf, this.#rankAct, teamProof), restored = false;
      if (image && image.print === table.print) try {
        const text = image.file ? await local.read(image.file) : "";
        if (text !== undefined) {
          if (text) table.overlay(text);
          if (image.delta) table.overlay(image.delta, true);
          for (let i = 0; i < image.since.length;) {
            const ids = image.since.slice(i), tail = await this.log.findAll(new Set(ids));
            if (ids.some(id => !tail.has(id))) throw new Error("missing image tail");
            for (const id of ids) {
              const act = tail.get(id)!;
              if (table.admits(act)) for (const c of act.do) if (c.in === name) table.fold(this.#stampOf(act), c, this.#order.name(id) !== id);
            }
            i += ids.length;
          }
          restored = true;
        }
      } catch (error) { this.#work.report(image.file, error); }
      if (!restored) {
        if (image?.file) this.#obsolete.add(image.file);
        this.#images.delete(name);
        table = new Table(of, this.#order, recovery, undefined, this.#admitsAct, this.#stampOf, this.#rankAct, teamProof);
        const acts: Act[] = this.#during = [];
        try {
          for await (const batch of this.log.all(() => this.#retry.add(name))) {
            for (const act of batch) if (act.do.some(c => c.in === name)) acts.push(act);
            await this.#work.breathe();
          }
        } finally { this.#during = undefined; }
        table.replay(acts);
        if (this.#retry.has(name)) this.#again();
      }
      this.#publish(table);
    });
  }

  /** `isHeld` is asked when the turn comes: whoever holds the records again by then found them open and won't load them. */
  unload(of: AnyCollection, isHeld = () => false): Promise<void> {
    return this.#work.do([IMAGES], "now", async () => {
      const table = this.#tables.get(of.id), prior = this.#images.get(of.id);
      if (!table || isHeld()) return;
      if (of.place !== "device" && !this.#retry.has(of.id) && (!prior || table.dirty.size || prior.since.length)) {
        const file = this.#imageName(of.id);
        this.#images.set(of.id, { print: table.print, file, since: [] });
        const text = table.toText();
        this.#tables.delete(of.id);
        try { await writeWhole(this.#host.local, file, text); }
        catch (error) { this.#images.delete(of.id); throw error; }
        if (prior) this.#obsolete.add(prior.file);
      }
      this.#tables.delete(of.id);
      if (table.review) this.teamRights?.close(of.id);
      this.#lives.attach(of.id);
    });
  }

  liveIndex<C extends AnyCollection>(of: C, index: LiveIndex<C>, signal: AbortSignal, publish: (act?: Act) => void): void { this.#lives.index(this.table(of), index, publish, signal); }
  live<C extends AnyCollection>(of: C, query: Query<Rec<C>>, show: (rows: readonly Rec<C>[], act: Act | undefined, change: Difference<string>) => void, signal: AbortSignal): void { this.#lives.watch(of, query, show, signal); }
  refresh(only?: string): void { this.#lives.refresh(only); }
  get watched(): number { return this.#lives.size; }

  keep(): void {
    if (this.#unsaved) return;
    this.#unsaved = true;
    this.#work.after(300_000, "kernel:save", () => void this.#work.once("kernel:save", "idle", () => this.#save(), [IMAGES]));
  }
  #loadErased(entries: readonly [string, ActId | ActId[]][] | undefined, scope: boolean | undefined, pending: ReadonlySet<ActId> | undefined): void {
    for (const [target, raw] of entries ?? []) for (const id of Array.isArray(raw) ? raw : [raw]) {
      const first = this.#order.markErased(target, id, scope ?? this.#order.personal.has(id));
      if (first && (!pending || pending.has(id))) {
        const slash = target.indexOf("/");
        this.#queueCopies(id, { in: target.slice(0, slash), id: target.slice(slash + 1) });
      }
    }
  }
  #pendingEraseFiles(): string[] {
    const acts = [...this.#deferred.keys(), ...this.#sharedMasks.keys()];
    return [...new Set([
      ...[...this.#sharedFiles].filter(name => this.log.files.has(name)),
      ...(acts.length ? [...this.log.files].flatMap(([name, file]) => acts.some(id => file.holds.has(id)) ? [name] : []) : []),
    ])];
  }
  #imageName(name: string): string { return `kernel/${name}.${this.#host.random(8)}.json`; }
  async #save(replace?: ReadonlySet<string>): Promise<void> {
    this.#unsaved = false;
    this.#work.forget("kernel:save");
    await this.log.settle();
    if (!replace && !this.#redacting && this.#order.hasErased()) {
      await this.#rewrite();
    }
    if (!replace) await this.log.tidy();
    if (this.log.waiting || this.#late) {
      if (replace) throw new Refusal("stale", "a write is pending");
      return;
    }
    const local = this.#host.local, order = this.#order, fresh = new Map<string, string | Table>();
    for (const [name, table] of this.#tables) {
      if (table.of.place === "device" || this.#retry.has(name)) continue;
      const image = this.#images.get(name);
      if (replace || !image || table.dirty.size > DELTA) {
        if (image) this.#obsolete.add(image.file);
        const file = table.rows.size ? this.#imageName(name) : "";
        this.#images.set(name, { print: table.print, file, since: [] });
        if (file) fresh.set(file, table.rows.size > DELTA ? table : table.toText());
        table.dirty.clear();
      } else if (table.dirty.size || image.since.length) {
        this.#images.set(name, { ...image, delta: table.toText(table.dirty), since: [] });
      }
    }
    const captured = [...this.log.captured], changes = this.log.changed;
    const indexed = new Map<string, Directory | undefined>();
    const file = (name: string): File => {
      const one = this.log.files.get(name);
      const entry: File = [name, one?.holds.toString() ?? null, one?.length ?? 0];
      indexed.set(name, one?.directory);
      if (one?.directory) entry.push(one.joined ?? null, one.directory.save(fresh, () => this.#imageName("past"), DELTA));
      else if (one?.joined !== undefined) entry.push(one.joined);
      return entry;
    };
    if (changes.size > DELTA) {
      for (const name of changes) if (!this.log.files.has(name)) indexed.set(name, undefined);
      if (this.#catalog) this.#obsolete.add(this.#catalog);
      this.#catalog = this.#imageName("files");
      fresh.set(this.#catalog, JSON.stringify([...this.log.files.keys()].map(file)));
      changes.clear();
    }
    if (this.#indexed !== this.#privateIds.size || (!this.#index && this.#personalN)) {
      if (this.#index) this.#obsolete.add(this.#index);
      this.#index = this.#imageName("private");
      fresh.set(this.#index, JSON.stringify([...this.#privateIds]));
      this.#indexed = this.#privateIds.size;
    }
    const writers = [...this.#writerClaim].filter(([, claim]) => claim.device !== this.device).map(([writer, claim]) => [writer, claim.device, claim.number] as [string, string, number]);
    const head: Head = {
      v: 1, owner: this.person, ...(this.log.linked && { author: this.log.linked }), device: this.device, began: this.#began, origins: this.log.origins.toString(), seen: this.known, n: this.#n, ...(this.log.shared.mine && { mine: this.log.shared.mine }),
      ...(this.#index && { personal: { owner: this.person, linked: this.#linked, groups: [...this.log.groups], acts: order.personal.toString(), ids: this.#index, n: this.#personalN, ...(this.log.personal.mine && { mine: this.log.personal.mine }) } }),
      ...(order.erasedPrivate.size && { erased: [...order.erasedPrivate].map(([k, ids]) => [k, [...ids]] as [string, ActId[]]) }),
      ...(order.erasedShared.size && { erasedShared: [...order.erasedShared].map(([k, ids]) => [k, [...ids]] as [string, ActId[]]) }),
      ...(order.erasedDigests.size && { eraseDigests: [...order.erasedDigests] }),
      ...(order.withheld.size && { withheld: [...order.withheld].map(([k, keys]) => [k, [...keys]] as [ActId, string[]]) }),
      ...(order.hasErased() && { copyWork: { device: this.device, pending: [...this.#copyWork.keys()] } }),
      ...(this.#pendingEraseFiles().length && { pendingEraseFiles: this.#pendingEraseFiles() }),
      missing: [...this.#missing], ...(this.#catalog && { catalog: this.#catalog }), files: [...changes].map(file), unread: [...this.log.unread], incoming: this.#incoming,
      since: [...this.#since], keys: [...this.keys], blocked: [...order.blocked.values()].map(([act, past]) => {
        const signer = this.log.signers.get(act);
        const group = signer === undefined ? this.log.groupSums.get(act) : undefined;
        return [act, past, ...(signer !== undefined ? [signer] : group !== undefined ? [null, group] : [])] as [Act, boolean, (string | null)?, string?];
      }), skips: [...order.skipped], names: [...order.names], first: [...order.first],
      ...(this.#unconfirmed.size && { held: [...this.#unconfirmed].flatMap(([id, list]) => list.length ? [[id, list[0]!.reason] as [ActId, HeldReason]] : []) }),
      ...(this.#unprovenSeen.size && { unproven: [...this.#unprovenSeen] }),
      ...(writers.length && { writers }),
      images: [...this.#images], more: this.#more(),
    };
    const text = JSON.stringify(head);
    const images = [...fresh].map(([name, rows]) => [name, typeof rows === "string" ? rows : rows.capture()] as const);
    try {
      for (const [name, rows] of images) await writeWhole(local, name, typeof rows === "string" ? rows : await rows.text(() => this.#host.clock.frame()));
      if (text !== this.#previous) await writeWhole(local, HEAD, text);
      this.#previous = text;
    } catch (error) {
      for (const dir of indexed.values()) if (dir?.index && fresh.has(dir.index.image)) dir.index = undefined;
      for (const [name, img] of this.#images) if (fresh.has(img.file)) this.#images.delete(name);
      if (fresh.has(this.#index)) { this.#index = ""; this.#indexed = 0; }
      if (this.#catalog && fresh.has(this.#catalog)) {
        this.#catalog = undefined;
        for (const name of this.log.files.keys()) changes.add(name);
      }
      throw error;
    } finally {
      for (const [, rows] of images) if (typeof rows !== "string") rows.release();
    }
    for (const [name, dir] of indexed) {
      const old = this.#directories.get(name), next = dir?.index?.image;
      if (old && old !== next) this.#obsolete.add(old);
      if (next) this.#directories.set(name, next);
      else this.#directories.delete(name);
    }
    if (!replace) await this.log.retire(captured);
    for (const name of this.#obsolete) if (!replace || replace.has(name)) {
      if (name) await local.remove(name);
      this.#obsolete.delete(name);
    }
  }
  async saveNow(): Promise<void> { await this.#work.do([IMAGES], "now", () => this.#save()); }

  async history(of: AnyCollection, id: string): Promise<Act[]> {
    if (this.isErased(of.id, id)) return [];
    const key = of.id + "/" + id, acts: Act[] = [];
    for await (const batch of this.log.all()) for (const act of batch) {
      if (!this.#order.erasedScope(this.privateAct(act.act)).has(key) && act.do.some(c => c.in === of.id && c.id === id)) acts.push(act);
    }
    return [...this.#order.replay(acts, act => this.#admitsAct(act))].sort(this.#order.compare);
  }
  state(): string {
    return digest([...this.#tables].sort(([a], [b]) => a < b ? -1 : 1).map(([name, table]) => JSON.stringify([name, [...table.all()]])).join());
  }
  async #unwrapDevice(text: string): Promise<string> {
    const signed = /^([\s\S]+),"sum":"([0-9a-f]{20})"\}$/.exec(text);
    if (signed) {
      const body = signed[1]! + "}";
      if ((await this.#host.hash(body)).slice(0, 20) !== signed[2]) throw new Error("checksum");
      const parsed = JSON.parse(body) as { rows?: unknown; stamps?: unknown };
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.rows) || !Array.isArray(parsed.stamps)) throw new Error("malformed");
      return body;
    }
    const parsed = JSON.parse(text) as { rows?: unknown; stamps?: unknown };
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.rows) || !Array.isArray(parsed.stamps)) throw new Error("malformed");
    return text;
  }

  async health(): Promise<Health> {
    const { unread, missing, unwritten } = await this.check();
    const aside: Health["aside"] = [...unread, ...this.#deviceUnread].flatMap(([path, reason]) => {
      const why = reason.startsWith("not-allowed:") ? "not-allowed" : needsUpdate(reason) ? "newer" : reason.includes("unrecognised") ? "not-ours" : reason.includes("cut") ? "altered" : "malformed";
      const mine = path.startsWith("private/");
      const says = mine ? { en: "A private file needs attention on this device.", zh: "这台设备上有私密文件需要检查。" } : { en: reason, zh: "记录无法读取，已单独保留。" };
      return asideLines(reason).map(line => ({ path: mine ? "private/log/" : path, ...(line && { line }), why, says }));
    });
    const absent = [...new Set(missing)].map(act => {
      const waiting = this.#order.waiting.get(act);
      const child = waiting && this.#order.blocked.get(waiting.values().next().value!)?.[0];
      const mine = this.#order.personal.hasWriter(act) || this.privateAct(child?.act);
      return { act: mine ? "private" : act, device: mine ? null : child?.device ?? null, waiting: waiting?.size ?? 0, since: this.#since.get(act) ?? when(this.#host.clock.now()) };
    });
    const [damaged, heldFiles] = await Promise.all([this.log.privacy.damagedFiles(), this.log.privacy.heldFiles()]);
    return { aside: [...aside, ...damaged], missing: absent, unwritten, held: [...this.log.held(), ...heldFiles] };
  }

  #hasUnloadedPrivateWork(): boolean {
    if (this.#stop.aborted || !this.ready || this.#late || this.#pendingIds.size || this.log.personal.queue.length || this.log.personal.writing || this.#order.personal.gaps().length) return true;
    if (this.log.reported.some(([path]) => path.startsWith("private/")) || [...this.#partial.keys()].some(key => this.privateRecord(key.slice(key.indexOf("/") + 1)))) return true;
    for (const act of new Set([...this.#missing, ...this.#order.waiting.keys()])) {
      const waiting = this.#order.waiting.get(act), child = waiting && this.#order.blocked.get(waiting.values().next().value!)?.[0];
      if (this.#order.personal.hasWriter(act) || this.privateAct(child?.act)) return true;
    }
    return false;
  }

  async check(): Promise<{ unread: [string, string][]; missing: string[]; unwritten: number }> {
    await this.look(undefined, true);
    const held = this.#held(), seen = this.#order.seen;
    const lost = [...seen.runs(), ...this.log.origins.runs()].filter(run => !held.covers(...run)).map(([writer, from, to]) => `${writer}:${from}-${to}`);
    const missing = [...new Set([...seen.gaps(), ...this.#missing, ...this.#order.waiting.keys(), ...lost])];
    return { unread: this.log.reported, missing, unwritten: this.log.waiting };
  }
}

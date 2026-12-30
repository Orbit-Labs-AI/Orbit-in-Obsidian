import { compareDecisions, evaluateReview, freeProperties, reviews, type Enough, type Review, type ReviewAction, type ReviewEvaluation, type ReviewFileState, type ReviewKey, type ReviewRow } from "../../contracts/review.ts";
import { localRights } from "../../contracts/access.ts";
import { registeredFiles, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { files, type Context, type Day, type Eye, type Files, type Look, type Revision } from "../../kernel/index.ts";
import { identities } from "../../shared/held.ts";
import { watchPoint } from "../../shared/points.ts";
import { Reviewers, type ReviewExtras, type Roster } from "./team.ts";
import { askerOf, heldOf, mayDo, type Held } from "./rights.ts";
import { remarksOn, type Remark } from "./threads.ts";
import { canonicalFileKey, inOrder, notePrivacy, noteTitle, readVaultFile, refuse, reviewsOf, visibleNote, type Seen } from "./state.ts";
import { seenVersionOf } from "./seen.ts";
import { noteLinks } from "../../contracts/lifecycle.ts";
import { keptTextOf, stillApproved, Versions, type KeptText } from "./versions.ts";
import type { Shown } from "./shown.ts";

export interface Prepared extends Seen {
  readonly note: Shown;
  readonly holds: (version: string) => boolean;
}

export interface ReviewNow extends ReviewEvaluation {
  readonly review: ReviewKey; readonly file: FileKey; readonly path: string | null; readonly title: string; readonly fileState: ReviewFileState;
  /** null: the note isn't here or hasn't been read. */
  readonly version: string | null;
  readonly seen?: boolean;
  readonly askedBy: { readonly person: string; readonly agent: string | null } | null; readonly enough: Enough; readonly due: Day | null;
  readonly can: readonly ReviewAction[]; readonly revision: Revision; readonly held: Held;
  /** The version that the one who looks has answered last, in whatever round: what he compares with. */
  readonly answered: string | null;
}

/** The one reading of reviews: the line in a note, the dialog, the lists, the inbox and agents say the same because all of them ask here. */
export class Reviews {
  readonly versions: Versions;
  readonly #context: Context;
  readonly register: () => Promise<FileRegister | undefined>;
  readonly reviewers: Reviewers;
  #identity: IdentityReads | undefined;
  constructor(context: Context, register: () => Promise<FileRegister | undefined>, members: Roster, extras: ReviewExtras = {}) {
    this.reviewers = new Reviewers(context, members, extras);
    this.#context = context;
    this.register = register;
    this.versions = new Versions(() => this.vault, () => context.has(noteLinks) ? context.use(noteLinks) : undefined);
    context.defer(watchPoint(context, identityReads, code => { this.#identity = code; }).dispose);
  }
  get vault(): Files { return this.#context.use(files); }
  get solo(): boolean { return this.#context.workspace.kind === "solo"; }
  get identity(): IdentityReads | undefined { return this.#identity; }

  async suggested(path: string, look: Look = this.#context): Promise<readonly string[]> {
    if (this.solo) return [];
    const register = await this.register();
    if (notePrivacy(path, look, register) !== "shared") return [];
    const read = await readVaultFile(path, look, register, this.vault);
    return read.is === "ok" ? this.reviewers.suggested(read.note.raw) : [];
  }

  async prepare(seen: Seen, eye: Eye): Promise<Prepared> {
    const note = await this.versions.fresh(seen.note, eye, seen.register);
    if (notePrivacy(note.path, eye, seen.register) !== (seen.private ? "private" : "shared")) refuse("no-note");
    const rows = seen.file ? reviewsOf(eye, seen.register, seen.file) : [];
    const holds = rows.length ? (await this.compare(eye, seen.register, rows, note)).holds : (version: string) => version === note.version;
    return { ...seen, note, holds };
  }

  async compare(eye: Eye, register: FileRegister | undefined, rows: readonly Review[], note: Shown | null) {
    const version = note?.version ?? null, strict = this.of(eye, register, rows, version);
    const archived = new Map<string, KeptText>(), matches = new Set<string>();
    const kept = async (key: string) => {
      const found = archived.get(key) ?? await keptTextOf(eye, register, strict.file, key);
      archived.set(key, found);
      return found;
    };
    const free = this.#context.setting(freeProperties);
    if (note && free.length) {
      const answers = this.solo ? [strict.holding] : strict.people.map(one => one.decision);
      for (const answer of answers) if (answer?.kind === "approve" && answer.version && answer.version !== version && !archived.has(answer.version)) {
        const old = await kept(answer.version);
        if (old.is === "text" && stillApproved(old, note, free)) matches.add(answer.version);
      }
    }
    const holds = (v: string) => v === version || matches.has(v);
    const now = matches.size ? this.of(eye, register, rows, version, holds) : strict;
    const publishable = async () => {
      if (!note || note.unchecked.length || now.state !== "approved" || !now.approvedVersion) return false;
      const required = now.seats.length ? now.seats.flatMap(seat => seat.filled.map(person => now.people.find(one => one.person === person)?.decision?.version))
        : now.enough === "every" && !this.solo ? now.people.filter(one => one.is === "approved").map(one => one.decision!.version) : [now.approvedVersion];
      for (const key of new Set(required)) if (!key || !stillApproved(await kept(key), note, free)) return false;
      return true;
    };
    return { now, holds, kept, publishable };
  }

  /** What holds of these records, and how they stand for this version, whatever has become of the note. */
  standing(look: Pick<Look, "wrote">, rows: readonly Review[], version: string | null, holds?: (key: string) => boolean) {
    const { me, device } = this.#context, { solo } = this;
    return this.evaluate(heldOf(rows, look, identities(solo ? "solo" : "team", me, device, { old: true }), solo), version, holds);
  }

  evaluate(held: Held, version: string | null, holds?: (key: string) => boolean) {
    const team = this.solo ? undefined : this.reviewers.team(held);
    return { held, team, evaluation: evaluateReview(held, version, { ...team && { team }, ...holds && { holds } }) };
  }
  recordFor(look: Look, rows: readonly Review[], as: "reviewer" | "asker"): Review | undefined {
    if (this.solo || rows.length < 2) return rows[0];
    return rows.find(row => {
      const { held, evaluation } = this.standing(look, [row], null);
      return as === "reviewer" ? evaluation.state !== "withdrawn" && evaluation.people.some(one => one.person === look.by.person && one.is !== "left") : askerOf(held)?.by === look.by.person;
    });
  }

  remarks(look: Look, register: FileRegister | undefined, file: FileKey, round: number, held?: Held): readonly Remark[] {
    const { requests } = held ?? this.standing(look, reviewsOf(look, register, file), null).held;
    const began = requests.filter(one => one.round === round && one.kind !== "give-back").map(one => one.at).toSorted()[0];
    return began ? remarksOn(look, register, file, began, { workspace: this.#context.workspace.kind, identity: this.#identity }) : [];
  }
  /** One review from its records and the version that the note has now. */
  of(look: Look, register: FileRegister | undefined, rows: readonly Review[], version: string | null, holds?: (key: string) => boolean): ReviewNow {
    const { solo } = this, first = rows[0]!, file = canonicalFileKey(register, first.file!, look), about = visibleNote(file, look, register);
    const { held, team, evaluation } = this.standing(look, rows, version, holds), request = askerOf(held), path = about?.path ?? null;
    const local = localRights(this.#context, look.by);
    const actor = { person: look.by.person, solo: local.solo, maintains: local.maintains, writes: !solo || local.solo, ...look.by.agent && { agent: look.by.agent } };
    const base = mayDo(actor, evaluation, team?.author ?? team?.asker ?? null);
    const owned = !solo && rows.length > 1 && this.recordFor(look, rows, "asker");
    const ownRow = owned && owned.requests.some(step => step.round === evaluation.round && step.kind !== "give-back" && step.by === look.by.person);
    const can = ownRow ? [...new Set([...base, ...mayDo(actor, evaluation, look.by.person).filter(action => action === "withdraw" || action === "update")])] : base;
    const own = solo ? evaluation.holding : evaluation.people.find(one => one.person === look.by.person)?.decision;
    const answer = own ?? held.decisions.filter(one => solo || one.by === look.by.person).toSorted((a, b) => compareDecisions(a, b))[0];
    return {
      ...!look.by.agent && look.by.person === this.#context.me && version !== null && { seen: seenVersionOf(look, register, file) === version },
      ...evaluation, answered: answer?.version || null, review: first.review, file, path, title: noteTitle(path, first.review), fileState: about?.is ?? "unknown", version, held,
      askedBy: request?.by && (!solo || request.agent) ? { person: request.by, agent: request.agent } : null, enough: team?.enough ?? held.enough, due: held.due,
      waiting: about?.is === "here" && evaluation.waiting, can: about?.is === "here" ? can : [], revision: first.$.revision,
    };
  }

  #groups(look: Look, register: FileRegister | undefined): readonly (readonly Review[])[] {
    for (const _ of look.all(registeredFiles)) break; // so that a reader who follows reviews also hears of a note that got another name
    const groups = new Map<FileKey, Review[]>();
    for (const row of look.all(reviews)) if (row.file) {
      const file = canonicalFileKey(register, row.file, look), group = groups.get(file);
      if (group) group.push(row); else if (visibleNote(file, look, register)) groups.set(file, [row]);
    }
    return [...groups].map(([file, rows]) => inOrder(rows, file));
  }
  #pathOf(look: Look, register: FileRegister | undefined, rows: readonly Review[]): string | null {
    const about = visibleNote(canonicalFileKey(register, rows[0]!.file!, look), look, register);
    return about?.is === "here" ? about.path : null;
  }

  /** At once, with the versions that are known; `versions.read` or `all` gets the rest. */
  known(look: Look, register: FileRegister | undefined): readonly ReviewNow[] {
    return this.#groups(look, register).map(rows => {
      const path = this.#pathOf(look, register, rows);
      return this.of(look, register, rows, (path && this.versions.note(path, look, register)?.version) || null);
    });
  }

  async all(look: Eye): Promise<readonly ReviewNow[]> {
    const register = await this.register(), groups = this.#groups(look, register);
    const paths = groups.map(rows => this.#pathOf(look, register, rows));
    await this.versions.read(paths.flatMap(path => path ?? []), look, register);
    const result: ReviewNow[] = [];
    for (const [i, rows] of groups.entries()) {
      const path = paths[i], note = path && this.versions.note(path, look, register);
      result.push(note ? (await this.compare(look, register, rows, note)).now : this.of(look, register, rows, null));
    }
    return result;
  }
}

export const summaryOf = ({ id, round, kind, version, versionAt, reason, by, at }: ReviewEvaluation["others"][number]) => ({ id, round, kind, version, versionAt, reason, by, at });
/** The part of an answer that a list, the page and publishing have in common. */
export const standingOf = ({ askedBy, people, turn, enough, due, rule, seats, can, seen }: Pick<ReviewNow, "askedBy" | "people" | "turn" | "enough" | "due" | "rule" | "seats" | "can" | "seen">) => ({
  askedBy, turn, enough, due, rule, seats, can, ...seen !== undefined && { seen }, people: people.map(({ person, is, decision }) => ({ person, is, at: decision?.at || null, reason: decision?.reason ?? "", version: decision?.version || null })),
});
export const rowOf = (now: ReviewNow): ReviewRow => ({
  review: now.review, file: now.file, path: now.path, title: now.title, fileState: now.fileState, state: now.state, round: now.round, version: now.version, approvedVersion: now.approvedVersion,
  reason: now.reason, note: now.note, waiting: now.waiting, since: now.since, others: now.others.map(summaryOf), ...standingOf(now), revision: now.revision,
});

import {
  ambiguousPart, filesHeld, guardReasons, rollback, setupFolder, type decideDeletions, type Guard, type GuardReason, type HeldFile, type LogPieces, type Moving,
} from "../../contracts/guard.ts";
import { digest, Refusal, type Context, type Of } from "../../kernel/index.ts";

/** What the settings say now. A new generation makes every answer and every decision before it void. */
export interface Policy {
  readonly rules: { readonly team: boolean; readonly folder: string | null; readonly limit: number };
  readonly generation: number;
  readonly privacy: Guard["privacy"];
}
type Direction = "going" | "coming";
type Decision = Of<typeof decideDeletions.input>["action"];
type Loss = {
  path: string;
  device: string | null;
  version: string | undefined;
  record: boolean;
  kind: "gone" | "created" | "changed";
};
type Hold = (path: string, why: GuardReason, device?: string | null) => void;
interface Losses {
  missing: Map<string, Loss>;
  earlier: Loss[];
  pendingMoves: string[];
}
interface Review {
  batch: string; since: string; why: "many" | "unexpected";
  files: Map<string, Loss>; order: readonly Loss[]; earlier: number;
  decided: Decision | null; applied?: boolean;
}


const log = /^Orbit\/log\//i;
const legacy = /^(?:Agent\/)?Collaboration\//i;

async function preserved(context: Context, { removed, kept }: LogPieces, signal: AbortSignal) {
  const covered = new Set<string>(), acts = new Set<string>();
  for (const files of [kept, removed]) for (const [path, raw] of files) {
    signal.throwIfAborted();
    if (!path.startsWith("Orbit/log/") || files === kept && removed.has(path)) continue;
    const content = await context.inspectLog(path.slice(6), raw);
    if (content.warning || !content.acts.length) continue;
    const device = path.split("/")[2]!;
    const keys = content.acts.map(act => device + ":" + JSON.stringify(act));
    if (files === kept) for (const key of keys) acts.add(key);
    else if (keys.every(key => acts.has(key))) covered.add(path);
  }
  return covered;
}

function checkPrivacy(file: Moving, direction: Direction, privacy: Guard["privacy"]): GuardReason | undefined {
  const { path, ignored, tracked } = file;
  const scope = privacy(path, ignored);
  if (scope === "private") {
    if (tracked) return "shared-before";
    return ignored && privacy(path, false) !== "private" ? "excluded" : "private";
  }
  if (scope === "unknown" && (direction === "going" || ignored === null || path.split(/[\\/]/).some(ambiguousPart))) return "unknown";
}

class Moves {
  readonly #arrivals = new Map<string, { free: number; held: number; prior: number }>();
  readonly #earlier: Loss[] = [];
  readonly #gone: Moving[] = [];

  consider(file: Moving, direction: Direction, reason: GuardReason | undefined) {
    const { path, version, created } = file;
    if (file.gone) {
      if (!reason) this.#gone.push(file);
      return;
    }
    if (direction === "going" && reason && reason !== "unknown") return;
    if (direction === "going" && file.earlier && !reason) {
      this.#earlier.push({ path, version, device: file.device ?? null, record: false, kind: created ? "created" : "changed" });
    }
    if (!created || !version) return;
    const group = this.#arrivals.get(version) ?? { free: 0, held: 0, prior: 0 };
    if (reason) group.held++;
    else if (file.earlier) group.prior++;
    else group.free++;
    this.#arrivals.set(version, group);
  }

  matchMoves(covered: ReadonlySet<string> | undefined, reverse: Review | undefined, limit: number, hold: Hold): Losses {
    const earlier = this.#earlier.length > limit ? this.#earlier : [];
    const pendingMoves: string[] = [], missing = new Map<string, Loss>();
    for (const file of this.#gone) {
      const { path, version } = file;
      const name = path.replaceAll("\\", "/"), piece = log.test(name);
      const record = piece || legacy.test(name) && !/\.tmp$/i.test(name);
      if (record && version && (piece ? covered?.has(name) : file.byOrbit)) continue;
      const prior = reverse?.applied && reverse.decided === "restore" && reverse.files.get(path);
      if (prior && prior.kind === "created" && version && version === prior.version) continue;

      const group = version && this.#arrivals.get(version);
      if (group && !record && group.free > 0) {
        group.free--;
      } else if (group && !record && group.prior > 0) {
        group.prior--;
        if (earlier.length) pendingMoves.push(path);
      } else if (group && group.held > 0) {
        group.held--;
        hold(path, "unknown");
      } else {
        missing.set(path, { path, version, device: file.device ?? null, record, kind: "gone" });
      }
    }
    return { missing, earlier, pendingMoves };
  }
}

function sameBatch(old: Review, files: ReadonlyMap<string, Loss>): boolean {
  return old.files.size === files.size && old.order.every(({ path, version, device, kind }) => {
    const current = files.get(path);
    return version && current?.version === version && current.device === device && current.kind === kind;
  });
}

/** What travels in one direction: the files that are held back and why, and the losses that wait for a person. */
export class Side {
  readonly #context: Context;
  readonly #policy: Policy;
  readonly #direction: Direction;
  readonly #sent: Side | undefined;
  readonly #recent = new Map<string, number>();
  #held = new Map<string, HeldFile>();
  #review: Review | undefined;
  #batches = 0;

  /** What was restored on the way out comes back in: the side that receives looks at the one that sent. */
  constructor(context: Context, policy: Policy, direction: Direction, sent?: Side) {
    this.#context = context;
    this.#policy = policy;
    this.#direction = direction;
    this.#sent = sent;
  }

  readonly check: Guard["going"] = async (files, signal, logs, scope) => {
    const context = this.#context, policy = this.#policy, direction = this.#direction;
    const goOn = () => { signal.throwIfAborted(); context.signal.throwIfAborted(); };
    goOn();
    const { generation } = policy, last = this.#held, old = this.#review, since = new Date(context.now()).toISOString();
    const reasons = new Map<string, GuardReason>(), held = new Map<string, HeldFile>(), added: HeldFile[] = [];
    const hold: Hold = (path, why, device = null) => {
      const { rules } = policy, prior = last.get(path), setup = why === "unknown" && rules.team && rules.folder === null;
      const item: HeldFile = {
        path, direction, why, device, since: prior?.why === why ? prior.since : since,
        role: setup || rules.team && why === "shared-before" ? "maintainer" : "person",
        says: setup ? setupFolder.says : guardReasons[why],
      };
      held.set(path, item);
      reasons.set(path, why);
      if (prior?.why !== why && why !== "private" && why !== "excluded" && why !== "restore") added.push(item);
    };
    const covered = logs && await preserved(context, logs, signal);
    const returned = this.#sent && this.#sent.#review, moves = new Moves();
    for (const [i, file] of files.entries()) {
      if (i && i % 512 === 0) {
        await context.work.breathe();
        goOn();
      }
      const reason = checkPrivacy(file, direction, policy.privacy);
      if (reason) hold(file.path, reason);
      moves.consider(file, direction, reasons.get(file.path));
    }
    goOn();
    if (last !== this.#held || old !== this.#review || generation !== policy.generation)
      throw new Refusal("changed", { en: "The sync rules changed. Check again.", zh: "同步规则已变化，请重新检查。" });

    if (scope === "history") return reasons;
    this.#judge(since, moves.matchMoves(covered, returned, policy.rules.limit, hold), hold);
    this.#held = held;
    if (added.length) context.emit(filesHeld, added);
    return reasons;
  };

  #judge(since: string, { missing, earlier, pendingMoves }: Losses, hold: Hold): void {
    const now = this.#context.now(), recent = this.#recent, old = this.#review;
    for (const [key, time] of recent) if (now - time >= 600_000) recent.delete(key);
    let unexpected = false, overlapping = false;
    const fresh: string[] = [];
    for (const { path, version, device, record } of missing.values()) {
      unexpected ||= record;
      overlapping ||= old?.why === "many" && old.files.get(path)?.kind === "gone";
      const key = JSON.stringify([path, version, device]);
      if (!recent.has(key)) fresh.push(key);
    }
    if (!unexpected && !overlapping && recent.size + fresh.length <= this.#policy.rules.limit) {
      for (const key of fresh) recent.set(key, now);
      missing.clear();
    }
    for (const loss of earlier) missing.set(loss.path, loss);

    const same = old && sameBatch(old, missing);
    if (!same || old.decided !== "confirm") for (const path of pendingMoves) hold(path, "unknown");
    if (!missing.size) {
      this.#review = undefined;
      return;
    }
    if (same && old.decided) {
      this.#review = { ...old, applied: true };
      if (old.decided === "restore") for (const { path, device } of missing.values()) hold(path, "restore", device);
      return;
    }
    const why = unexpected ? "unexpected" : "many";
    if (!same) {
      const batch = digest([this.#context.device, this.#direction, since, ++this.#batches].join(":"));
      this.#review = { batch, since, why, files: missing, order: [...missing.values()], earlier: earlier.length, decided: null };
    }
    for (const { path, device } of missing.values()) hold(path, why, device);
  }

  /** Keeps what a person decided about the batch he has seen, and says how many files it names; nothing if that batch does not wait here. */
  decide(batch: string, action: Decision, announce: () => void): number | undefined {
    const review = this.#review;
    if (review?.batch !== batch || review.decided || review.order.some(file => !file.version)) return undefined;
    review.decided = action;
    try { announce(); }
    catch (error) { review.decided = null; throw error; }
    return review.files.size;
  }

  forget(): void { this.#review = undefined; }

  delivered(): void {
    const review = this.#review;
    if (!review?.applied) return;
    this.#review = undefined;
    if (review.decided === "restore") for (const path of review.files.keys()) this.#held.delete(path);
  }

  get reasons(): readonly GuardReason[] { return Array.from(this.#held.values(), ({ why }) => why); }
  held(offset: number): readonly HeldFile[] { return [...this.#held.values()].slice(offset, offset + 100); }
  waiting(offset: number) {
    if (!this.#review) return [];
    const { batch, since, order, why, decided, earlier } = this.#review;
    return [{
      batch, direction: this.#direction, since, count: order.length, earlier, says: earlier ? rollback : guardReasons[why], decided,
      files: order.slice(offset, offset + 100).map(({ path, device, record, kind }) => ({ path, device, record, ...(kind !== "gone" && { earlier: true }) })),
    }];
  }
}

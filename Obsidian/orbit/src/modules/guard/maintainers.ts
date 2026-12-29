import { Refusal, type Context, type Of, type Speaker, type Stamp, type Tx } from "../../kernel/index.ts";
import {
  guardGit, handOverMaintainers, keepErases as keepErasesOp, maintainerRoster, maintainersChanged,
  type GitMaintainerSnapshot, type GuardGit, type Maintainers, type MaintainerRoster,
} from "../../contracts/guard-team.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { gitCarries } from "../../contracts/sync.ts";
import {
  TEAM_ROSTER_KEY, applyHandover, normalizeLogin, normalizePerson, resolveRoster,
  type ResolvedRoster, type RosterTerm,
} from "./authority.ts";
import { judgeTermRole, samePeople, type MaintainerTermChange } from "./replay.ts";

export interface MaintainersOptions {
  readonly knownPerson?: ((person: string) => boolean) | undefined;
}

export interface MaintainersPart {
  readonly maintainers: Maintainers;
  readonly snapshot: () => ResolvedRoster;
  readonly handOver: (tx: Tx, input: Of<typeof handOverMaintainers.input>) => Of<typeof handOverMaintainers.output>;
  readonly keepErases: {
    readonly look: () => Promise<readonly { act: string; sum: string }[] | undefined>;
    readonly do: (tx: Tx, input: Of<typeof keepErasesOp.input>, ready: readonly { act: string; sum: string }[] | undefined) => Of<typeof keepErasesOp.output>;
  };
  readonly refreshGit: () => Promise<void>;
}

const OID_RE = /^[0-9a-f]{40,64}$/i;
const MAX_TERMS = 200;
const MAX_MAINTAINERS = 100;

function legacyLoginFromOld(wrote: Stamp): string | null {
  if (!wrote.old) return null;
  const byPerson = wrote.by?.person;
  if (typeof byPerson === "string" && byPerson.startsWith("old:team:")) {
    return normalizeLogin(byPerson.slice("old:team:".length));
  }
  return null;
}

/**
 * Three-valued evaluation of a person maintainer status at wrote.at against persisted Orbit roster transitions.
 * Survives cold restarts because transitions live in maintainerRoster.terms, and fails closed (null) on
 * missing timestamps across a role change, exact boundary ties, or conflicting concurrent transitions.
 */
function judgeStoreTerms(
  terms: readonly RosterTerm[],
  currentMaintainers: readonly string[],
  disputed: ReadonlySet<string>,
  person: string,
  wroteAt: string | undefined,
): boolean | null {
  const currentlyMaintains = currentMaintainers.includes(person);
  const roleChanged = terms.some(
    t => t.before.includes(person) !== currentlyMaintains || t.after.includes(person) !== currentlyMaintains,
  );

  if (!roleChanged) {
    return disputed.has(person) ? null : currentlyMaintains;
  }

  if (!wroteAt) return null;
  const wroteMs = Date.parse(wroteAt);
  if (!Number.isFinite(wroteMs)) return null;

  if (terms.some(t => t.atMs === wroteMs)) return null;

  const beforeWrote = terms.filter(t => t.atMs < wroteMs);
  const afterWrote = terms.filter(t => t.atMs > wroteMs);
  const candidates: boolean[] = [];

  if (beforeWrote.length > 0) {
    const maxBeforeAt = beforeWrote[beforeWrote.length - 1]!.atMs;
    for (const t of beforeWrote) {
      if (t.atMs === maxBeforeAt) candidates.push(t.after.includes(person));
    }
  }
  if (afterWrote.length > 0) {
    const minAfterAt = afterWrote[0]!.atMs;
    for (const t of afterWrote) {
      if (t.atMs === minAfterAt) candidates.push(t.before.includes(person));
    }
  } else {
    if (disputed.has(person)) return null;
    candidates.push(currentlyMaintains);
  }

  if (!candidates.length) return null;
  return candidates.every(v => v === candidates[0]) ? candidates[0]! : null;
}

/**
 * Builds the single source of truth for guard.maintainers (G1).
 *
 * Invariants:
 * - maintains(person) and maintained(wrote) are strictly synchronous and read from the last committed
 *   verified snapshot, so callers inside a write tx see the exact same answer as before tx began (#7055).
 * - Unknown / unverified state returns null and never counts as true.
 * - Alone (workspace.kind === "solo"), returns true for identity.mine() (falling back to context.me),
 *   false for everyone else, and spawns zero Git processes.
 */
export function createMaintainersPart(
  context: Context,
  caller: Speaker,
  options: MaintainersOptions = {},
): MaintainersPart {
  const solo = context.workspace.kind === "solo";
  const listeners = new Set<() => void>();
  let identity: IdentityReads | undefined;
  let gitSnapshot: GitMaintainerSnapshot | null = null;
  let currentRecord: MaintainerRoster | undefined;
  let gitTerms: readonly MaintainerTermChange[] | null = null;
  let gitLines = new Map<string, Map<string, boolean | null>>();
  let gitTermsRead = false;
  let termSeq = 0;

  const getSoloMine = (): readonly string[] => {
    const mine = identity?.mine();
    const list = mine && mine.length ? mine : [context.me];
    return Object.freeze([...new Set(list.map(normalizePerson))].sort());
  };

  let state: ResolvedRoster = solo
    ? { verified: true, administrator: null, maintainers: getSoloMine(), logins: {}, terms: [], disputed: new Set(), diverged: false, genesis: null, source: "store" }
    : resolveRoster(context.get(maintainerRoster, TEAM_ROSTER_KEY), gitSnapshot);

  const fingerprint = (s: ResolvedRoster): string => JSON.stringify([
    s.verified, s.administrator, s.needsAppointment, s.maintainers, s.logins, s.terms, [...s.disputed].sort(), s.diverged, s.genesis, s.source,
  ]);

  let lastFingerprint = fingerprint(state);

  const isCurrentMaintainer = (person: string): boolean => {
    const clean = normalizePerson(person);
    if (!clean || state.verified !== true) return false;
    if (state.maintainers.includes(clean)) return true;
    const mapped = state.logins[normalizeLogin(clean)];
    return !!mapped && state.maintainers.includes(mapped);
  };

  const scheduleKeepErases = (): void => {
    if (solo || context.signal.aborted || !isCurrentMaintainer(context.me)) return;
    if (!context.acceptedErases().size) return;
    context.work.once("keep-erases", "soon", async turn => {
      if (context.signal.aborted || !isCurrentMaintainer(context.me)) return;
      const missing = await context.unbackedErases();
      if (!missing.size || context.signal.aborted) return;
      try { await turn.call(keepErasesOp, {}); } catch { return; }
    });
  };

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try { listener(); } catch { /* listener errors must not break authority updates */ }
    }
    if (!context.signal.aborted) {
      try { context.emit(maintainersChanged, null, caller); } catch { /* shutting down */ }
    }
    scheduleKeepErases();
  };

  const recompute = (): void => {
    const next: ResolvedRoster = solo
      ? { verified: true, administrator: null, maintainers: getSoloMine(), logins: {}, terms: [], disputed: new Set(), diverged: false, genesis: null, source: "store" }
      : resolveRoster(currentRecord, gitSnapshot);

    state = next;
    const fp = fingerprint(next);
    if (fp !== lastFingerprint) {
      lastFingerprint = fp;
      notify();
    }
  };

  context.defer(context.items(identityReads, items => {
    const item = items[0];
    if (!item) {
      identity = undefined;
      recompute();
      return;
    }
    if (item.code) {
      identity = item.code;
      recompute();
      scheduleKeepErases();
    } else {
      void item.load().then(loaded => {
        if (context.signal.aborted) return;
        identity = loaded;
        recompute();
        scheduleKeepErases();
      }).catch(() => undefined);
    }
  }));
  context.hear(identityChanged, () => {
    recompute();
    scheduleKeepErases();
  });

  const refreshGit = async (): Promise<void> => {
    if (solo || context.signal.aborted || !context.has(guardGit)) return;
    let service: GuardGit;
    try { service = context.use(guardGit, caller); } catch { return; }
    try {
      const snap = await service.replayMaintainers(context.signal);
      if (context.signal.aborted) return;
      gitSnapshot = snap;
      if (snap.verified === true) {
        gitTerms = snap.terms;
        gitLines = new Map();
        gitTermsRead = snap.terms.length === 0;
      } else {
        gitTerms = null;
        gitLines = new Map();
        gitTermsRead = false;
      }
      recompute();
    } catch {
      if (context.signal.aborted) return;
      gitSnapshot = { verified: null, genesis: null, maintainers: [], diverged: false, terms: [] };
      gitTerms = null;
      gitLines = new Map();
      gitTermsRead = false;
      recompute();
    }
  };

  if (!solo) {
    currentRecord = context.get(maintainerRoster, TEAM_ROSTER_KEY);
    recompute();
    scheduleKeepErases();
    context.defer(context.live(maintainerRoster, { where: row => row.roster === TEAM_ROSTER_KEY }, rows => {
      currentRecord = rows[0];
      recompute();
    }));
    if (context.has(guardGit)) void refreshGit();
    context.defer(context.settings([gitCarries], () => { if (context.setting(gitCarries)) void refreshGit(); }));
  }

  const resolveCanonical = (person: string): string => {
    const clean = normalizePerson(person);
    if (!clean) return "";
    if (state.maintainers.includes(clean)) return clean;
    const mapped = state.logins[normalizeLogin(clean)];
    return mapped ?? clean;
  };

  const maintains = (person: string): boolean | null => {
    const clean = normalizePerson(person);
    if (!clean) return false;
    if (solo) return state.maintainers.includes(clean);
    if (state.verified !== true) return null;
    const canonical = resolveCanonical(clean);
    return state.maintainers.includes(canonical);
  };

  const maintained = (wrote: Stamp): boolean | null => {
    if (identity && typeof identity.author !== "function") return null;
    const resolvedAuthor = identity ? identity.author(wrote)
      : wrote.device === context.device && wrote.by?.person === context.me ? context.me : null;
    if (solo) {
      if (!resolvedAuthor) return null;
      return state.maintainers.includes(normalizePerson(resolvedAuthor));
    }
    if (state.verified !== true) return null;

    let person = resolvedAuthor ? resolveCanonical(resolvedAuthor) : "";
    if (!person || !state.maintainers.includes(person)) {
      const oldLogin = legacyLoginFromOld(wrote);
      if (oldLogin && state.logins[oldLogin]) person = state.logins[oldLogin]!;
    }
    if (!person) return null;

    const isLegacyOrGit = Boolean(wrote.old) || OID_RE.test(wrote.act) || state.source === "git";
    if (isLegacyOrGit) {
      if (gitTerms !== null) {
        return judgeTermRole(gitTerms, gitLines, state.maintainers, gitTermsRead, person, wrote.act);
      }
      if (wrote.old && state.terms.length > 0) {
        const earliestAt = state.terms[0]!.atMs;
        const atFirst = state.terms.filter(t => t.atMs === earliestAt);
        const vals = atFirst.map(t => t.before.includes(person));
        return vals.every(v => v === vals[0]) ? vals[0]! : null;
      }
      return state.disputed.has(person) ? null : state.maintainers.includes(person);
    }

    return judgeStoreTerms(state.terms, state.maintainers, state.disputed, person, wrote.at);
  };

  const people = (): readonly string[] => (state.verified === true ? state.maintainers : []);

  const watch = (changed: () => void): (() => void) => {
    listeners.add(changed);
    return () => { listeners.delete(changed); };
  };

  const api: Maintainers = Object.freeze({ maintains, maintained, people, watch, administrator: () => state.administrator });

  const handOver = (tx: Tx, input: Of<typeof handOverMaintainers.input>): Of<typeof handOverMaintainers.output> => {
    const existing = tx.get(maintainerRoster, TEAM_ROSTER_KEY);
    const current = resolveRoster(existing, gitSnapshot);
    if (tx.by.agent || current.administrator !== state.administrator) throw new Refusal("denied", handOverMaintainers.refuses.denied);
    let plan = applyHandover(current, input, tx.by.person, options.knownPerson);
    if (existing && current.needsAppointment) {
      tx.expect(existing.$.revision);
      tx.change(maintainerRoster, TEAM_ROSTER_KEY, { administrator: plan.administrator });
      return { maintainers: [...plan.members], diverged: false };
    }
    const actor = normalizePerson(tx.by.person);
    const erased = [...context.acceptedErases()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).slice(0, 10_000).map(([act, sum]) => ({ act, sum }));
    const keptAdministrator = erased.length > 0 && !plan.members.includes(actor);
    if (keptAdministrator) {
      const members = Object.freeze([...new Set([...plan.members, actor])].sort());
      if (members.length > MAX_MAINTAINERS) {
        throw new Refusal("invalid", { zh: "团队维护者人数超过限额。", en: "Too many team maintainers." });
      }
      plan = { ...plan, members, written: members };
    }
    const at = new Date(context.now()).toISOString();
    const changedMembers = !samePeople(current.maintainers, plan.members);
    const recordTerm = changedMembers || (erased.length > 0 && plan.administrator !== current.administrator);

    type TermPatch = { at: string; before: string[]; after: string[]; erased?: { act: string; sum: string }[] };
    let termsPatch: Record<string, TermPatch | null> | undefined;
    if (recordTerm) {
      const currentTerms = existing?.terms ?? {};
      const entries = Object.entries(currentTerms);
      const patch: Record<string, TermPatch | null> = {};
      if (entries.length >= MAX_TERMS) {
        entries.sort((a, b) => (a[1].at < b[1].at ? -1 : a[1].at > b[1].at ? 1 : a[0] < b[0] ? -1 : 1));
        for (const [oldKey] of entries.slice(0, entries.length - (MAX_TERMS - 1))) patch[oldKey] = null;
      }
      const key = `${at}|${context.device}|${entries.length}_${++termSeq}`.slice(0, 120);
      patch[key] = { at, before: [...current.maintainers], after: [...plan.members], ...(erased.length ? { erased } : {}) };
      termsPatch = patch;
    }

    if (existing) {
      if (existing.$.open.some(item => item.is === "other-value")) {
        tx.expect(existing.$.revision);
      }
      const add = plan.members.filter(m => !existing.members.includes(m));
      const remove = existing.members.filter(m => !plan.members.includes(m));
      tx.change(maintainerRoster, TEAM_ROSTER_KEY, {
        administrator: plan.administrator,
        members: { add, remove, order: [...plan.members] },
        written: [...plan.written],
        ...(termsPatch ? { terms: termsPatch } : {}),
        source: "store",
      });
    } else {
      const initialTerms = termsPatch
        ? Object.fromEntries(Object.entries(termsPatch).filter((entry): entry is [string, TermPatch] => entry[1] !== null))
        : {};
      tx.create(maintainerRoster, {
        administrator: plan.administrator,
        members: [...plan.members],
        written: [...plan.written],
        terms: initialTerms,
        logins: { ...state.logins },
        genesis: state.genesis,
        source: "store",
      }, { key: TEAM_ROSTER_KEY });
    }
    return { maintainers: [...plan.members], diverged: plan.diverged, ...(keptAdministrator ? { keptAdministrator: true } : {}) };
  };

  const keepErases: MaintainersPart["keepErases"] = {
    async look() {
      if (solo || maintains(context.me) !== true) return undefined;
      const missing = await context.unbackedErases();
      if (!missing.size) return undefined;
      return [...missing]
        .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
        .slice(0, 10_000)
        .map(([act, sum]) => ({ act, sum }));
    },
    do(tx, _input, ready) {
      const actor = normalizePerson(tx.by.person);
      if (tx.by.agent || maintains(actor) !== true) throw new Refusal("denied", keepErasesOp.refuses.denied);
      if (!ready?.length) return { count: 0 };
      const existing = tx.get(maintainerRoster, TEAM_ROSTER_KEY);
      const current = resolveRoster(existing, gitSnapshot);
      if (current.verified !== true || !current.maintainers.includes(actor)) {
        throw new Refusal("denied", keepErasesOp.refuses.denied);
      }
      const at = new Date(context.now()).toISOString();
      const slotKey = `erased:${context.device}`.slice(0, 120);
      const entry = { at, before: [...current.maintainers], after: [...current.maintainers], erased: [...ready] };
      if (existing) {
        const currentTerms = existing.terms ?? {};
        const entries = Object.entries(currentTerms);
        const patch: Record<string, typeof entry | null> = { [slotKey]: entry };
        if (!(slotKey in currentTerms) && entries.length >= MAX_TERMS) {
          entries.sort((a, b) => (a[1].at < b[1].at ? -1 : a[1].at > b[1].at ? 1 : a[0] < b[0] ? -1 : 1));
          const drop = entries.find(([k]) => k.startsWith("erased:")) ?? (current.administrator === actor ? entries[0] : undefined);
          if (drop) patch[drop[0]] = null;
        }
        tx.change(maintainerRoster, TEAM_ROSTER_KEY, { terms: patch });
      } else {
        tx.create(maintainerRoster, {
          administrator: current.administrator,
          members: [...current.maintainers],
          written: [...current.maintainers],
          terms: { [slotKey]: entry },
          logins: { ...current.logins },
          genesis: current.genesis,
          source: current.source ?? "store",
        }, { key: TEAM_ROSTER_KEY });
      }
      return { count: ready.length };
    },
  };

  return {
    maintainers: api,
    snapshot: () => state,
    handOver,
    keepErases,
    refreshGit,
  };
}

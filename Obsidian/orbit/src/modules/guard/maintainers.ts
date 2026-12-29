import type { Context, Of, Speaker, Stamp, Tx } from "../../kernel/index.ts";
import {
  guardGit, handOverMaintainers, maintainerRoster, maintainersChanged,
  type GitMaintainerSnapshot, type GuardGit, type Maintainers, type MaintainerRoster,
} from "../../contracts/guard-team.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import {
  TEAM_ROSTER_KEY, applyHandover, normalizeLogin, normalizePerson, resolveRoster,
  type ResolvedRoster,
} from "./authority.ts";
import { judgeTermRole, samePeople, type MaintainerTermChange } from "./replay.ts";

export interface MaintainersOptions {
  readonly knownPerson?: ((person: string) => boolean) | undefined;
}

export interface MaintainersPart {
  readonly maintainers: Maintainers;
  readonly snapshot: () => ResolvedRoster;
  readonly handOver: (tx: Tx, input: Of<typeof handOverMaintainers.input>) => Of<typeof handOverMaintainers.output>;
  readonly refreshGit: () => Promise<void>;
}

interface ObservedTransition {
  readonly at: string;
  readonly roles: Readonly<Record<string, boolean>>;
}

function legacyLoginFromOld(wrote: Stamp): string | null {
  const byPerson = wrote.by?.person;
  if (typeof byPerson === "string" && byPerson.startsWith("old:team:")) {
    return normalizeLogin(byPerson.slice("old:team:".length));
  }
  return null;
}

/**
 * Builds the single source of truth for `guard.maintainers` (G1).
 *
 * Invariants:
 * - `maintains(person)` and `maintained(wrote)` are strictly synchronous and read from the last committed
 *   verified snapshot, so callers inside a write `tx` see the exact same answer as before `tx` began (#7055).
 * - Unknown / unverified state returns `null` and never counts as `true`.
 * - Alone (`workspace.kind === "solo"`), returns `true` for `identity.mine()` (falling back to `context.me`),
 *   `false` for everyone else, and spawns zero Git processes.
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
  const observedTransitions: ObservedTransition[] = [];

  const getSoloMine = (): readonly string[] => {
    const mine = identity?.mine();
    const list = mine && mine.length ? mine : [context.me];
    return Object.freeze([...new Set(list.map(normalizePerson))].sort());
  };

  let state: ResolvedRoster = solo
    ? { verified: true, maintainers: getSoloMine(), logins: {}, diverged: false, genesis: null, source: "store" }
    : resolveRoster(context.get(maintainerRoster, TEAM_ROSTER_KEY), gitSnapshot);

  const fingerprint = (s: ResolvedRoster): string => JSON.stringify([
    s.verified, s.maintainers, s.logins, s.diverged, s.genesis, s.source,
  ]);

  let lastFingerprint = fingerprint(state);

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try { listener(); } catch { /* listener errors must not break authority updates */ }
    }
    if (!context.signal.aborted) {
      try { context.emit(maintainersChanged, null, caller); } catch { /* shutting down */ }
    }
  };

  const recompute = (): void => {
    const previous = state;
    const next: ResolvedRoster = solo
      ? { verified: true, maintainers: getSoloMine(), logins: {}, diverged: false, genesis: null, source: "store" }
      : resolveRoster(currentRecord, gitSnapshot);

    if (!solo && previous.verified === true && next.verified === true && !samePeople(previous.maintainers, next.maintainers)) {
      const roles: Record<string, boolean> = {};
      for (const person of new Set([...previous.maintainers, ...next.maintainers])) {
        const was = previous.maintainers.includes(person);
        const now = next.maintainers.includes(person);
        if (was !== now) roles[person] = was;
      }
      if (Object.keys(roles).length) {
        observedTransitions.push({
          at: new Date(context.now()).toISOString(),
          roles,
        });
      }
    }

    state = next;
    const fp = fingerprint(next);
    if (fp !== lastFingerprint) {
      lastFingerprint = fp;
      notify();
    }
  };

  // Watch identityReads point (needed both solo for identity.mine() and team for identity.author(wrote))
  context.items(identityReads, items => {
    const item = items[0];
    if (!item) {
      identity = undefined;
      recompute();
      return;
    }
    if (item.code) {
      identity = item.code;
      recompute();
    } else {
      void item.load().then(loaded => {
        if (context.signal.aborted) return;
        identity = loaded;
        recompute();
      }).catch(() => undefined);
    }
  });

  context.hear(identityChanged, () => { recompute(); });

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
    context.live(maintainerRoster, { where: row => row.roster === TEAM_ROSTER_KEY }, rows => {
      currentRecord = rows[0];
      recompute();
    });
    if (context.has(guardGit)) void refreshGit();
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
    const resolvedAuthor = identity?.author(wrote) ?? wrote.by?.person ?? null;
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

    const currentlyMaintains = state.maintainers.includes(person);

    // 1. If Git term history is verified, consult exact historical terms first.
    if (gitTerms !== null) {
      return judgeTermRole(gitTerms, gitLines, state.maintainers, gitTermsRead, person, wrote.act);
    }

    // 2. If transitions were observed in the Orbit store, never guess across a transition boundary.
    const personTransitions = observedTransitions.filter(t => Object.hasOwn(t.roles, person));
    if (personTransitions.length > 0) {
      if (!wrote.at) return null;
      const wroteMs = Date.parse(wrote.at);
      if (!Number.isFinite(wroteMs)) return null;
      const last = personTransitions[personTransitions.length - 1]!;
      const lastMs = Date.parse(last.at);
      if (wroteMs > lastMs) return currentlyMaintains;
      // Earlier than the last observed transition: without full historical act proofs, fail closed (null).
      return null;
    }

    // 3. No observed transitions and verified store roster -> current membership applies.
    return currentlyMaintains;
  };

  const people = (): readonly string[] => (state.verified === true ? state.maintainers : []);

  const watch = (changed: () => void): (() => void) => {
    listeners.add(changed);
    return () => { listeners.delete(changed); };
  };

  const api: Maintainers = Object.freeze({ maintains, maintained, people, watch });

  const handOver = (tx: Tx, input: Of<typeof handOverMaintainers.input>): Of<typeof handOverMaintainers.output> => {
    const plan = applyHandover(state, input, tx.by.person, options.knownPerson);
    const existing = tx.get(maintainerRoster, TEAM_ROSTER_KEY);
    if (existing) {
      if (existing.$.open.some(item => item.is === "other-value")) {
        tx.expect(existing.$.revision);
      }
      const add = plan.members.filter(m => !existing.members.includes(m));
      const remove = existing.members.filter(m => !plan.members.includes(m));
      tx.change(maintainerRoster, TEAM_ROSTER_KEY, {
        members: { add, remove, order: [...plan.members] },
        written: [...plan.written],
        source: "store",
      });
    } else {
      tx.create(maintainerRoster, {
        members: [...plan.members],
        written: [...plan.written],
        logins: { ...state.logins },
        genesis: state.genesis,
        source: "store",
      }, { key: TEAM_ROSTER_KEY });
    }
    return { maintainers: [...plan.members], diverged: plan.diverged };
  };

  return {
    maintainers: api,
    snapshot: () => state,
    handOver,
    refreshGit,
  };
}

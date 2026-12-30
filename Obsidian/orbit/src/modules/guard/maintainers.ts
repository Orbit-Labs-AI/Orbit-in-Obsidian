import { looking, personalRow, Refusal, settings, updateSettings, type Context, type Eye, type Of, type Speaker, type Stamp, type TeamAct, type TeamReview, type TeamWrite, type Tx } from "../../kernel/index.ts";
import {
  beginTeam, earlierTeamNotice, founderDevice, guardGit, handOverMaintainers, importMaintainers, keepErases as keepErasesOp, maintainerRoster, maintainersChanged, teamOrigin,
  type GitMaintainerSnapshot, type Maintainers, type MaintainerRoster,
} from "../../contracts/guard-team.ts";
import { privateFolder } from "../../contracts/guard.ts";
import { emptyLegacyRoster } from "../../shared/old-roster.ts";
import { saidName } from "../../shared/author.ts";
import { identityChanged, identityReads, join, type IdentityReads } from "../../contracts/identity.ts";
import { gitCarries, syncChanged } from "../../contracts/sync.ts";
import {
  TEAM_ROSTER_KEY, applyHandover, appointsOnly, importsVerified, keepsErases, foundingChoices, isValidPersonId, legacyRoster, normalizeLogin, normalizePerson, resolveRoster,
  type ResolvedRoster, type RosterTerm,
} from "./authority.ts";
import { judgeTermRole, samePeople, type MaintainerTermChange } from "./replay.ts";

export interface MaintainersOptions {
  readonly knownPerson?: ((person: string) => boolean) | undefined;
}

export interface MaintainersPart {
  readonly maintainers: Maintainers;
  readonly snapshot: () => ResolvedRoster;
  readonly refused: () => readonly TeamWrite[];
  readonly founderDevice: () => Of<typeof founderDevice> | undefined;
  readonly handOver: ReturnType<typeof looking<Of<typeof handOverMaintainers.input>, Of<typeof handOverMaintainers.output>, never, readonly TeamAct[]>>;
  readonly keepErases: {
    readonly look: () => Promise<readonly { act: string; sum: string }[] | undefined>;
    readonly do: (tx: Tx, input: Of<typeof keepErasesOp.input>, ready: readonly { act: string; sum: string }[] | undefined) => Of<typeof keepErasesOp.output>;
  };
  readonly refreshGit: () => Promise<void>;
  readonly canBegin: (eye: Eye) => Promise<boolean>;
  readonly begin: ReturnType<typeof looking<Of<typeof beginTeam.input>, void, never, boolean>>;
}

type TermEntry = { at: string; before: string[]; after: string[]; pinned: string[]; erased?: { act: string; sum: string }[] };
const MAX_PINNED = 5_000;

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
 * Three-valued evaluation of a person maintainer status when they wrote, against persisted Orbit roster transitions.
 * A write lies before a transition exactly when the transition pinned the digest of its act, so neither a backdated
 * clock, an omitted parent nor a second act under a used ID moves it; transitions without pins, or pins that do not
 * grow with the transitions, fail closed (null).
 */
function judgeStoreTerms(
  terms: readonly RosterTerm[],
  currentMaintainers: readonly string[],
  disputed: ReadonlySet<string>,
  person: string,
  sums: readonly string[],
): boolean | null {
  const currentlyMaintains = currentMaintainers.includes(person);
  const roleChanged = terms.some(
    t => t.before.includes(person) !== currentlyMaintains || t.after.includes(person) !== currentlyMaintains,
  );

  if (!roleChanged) {
    return disputed.has(person) ? null : currentlyMaintains;
  }

  const moves = terms.filter(t => t.before.includes(person) !== t.after.includes(person));
  if (!moves.length || moves.some(t => !t.pinned)) return null;
  const covered = moves.map(t => sums.some(sum => t.pinned!.has(sum)));
  const first = covered.indexOf(true);
  if (first < 0) return !disputed.has(person) && moves.at(-1)!.after.includes(person) === currentlyMaintains ? currentlyMaintains : null;
  return covered.slice(first).every(Boolean) ? moves[first]!.before.includes(person) : null;
}

const emptyValue = (value: unknown) => value == null || typeof value === "object" && !Array.isArray(value) && !Object.keys(value).length;

function founds(set: Readonly<Record<string, unknown>>, person: string): boolean {
  const first = maintainerRoster.fields.founding.check(set.founding);
  const alone = (value: unknown) => Array.isArray(value) && value.length === 1 && value[0] === person;
  return first.ok && first.value?.person === person && set.administrator === person && set["members/" + person] === true && alone(set.written)
    && Object.entries(set).every(([field, value]) => ["administrator", "founding", "written", "members/" + person].includes(field)
      || field === "$order/members" && alone(value) || (field === "terms" || field === "logins") && emptyValue(value)
      || field === "genesis" && value == null || field === "source" && value === "store");
}

function yields(set: Readonly<Record<string, unknown>>, record: MaintainerRoster | undefined, person: string): boolean {
  const founders = record && resolveRoster(record).founders;
  const other = founders?.length === 2 && founders.includes(person) ? founders.find(one => one !== person) : undefined;
  if (!record || !other) return false;
  const first = maintainerRoster.fields.founding.check(set.founding);
  const stays = (value: unknown) => Array.isArray(value) && value.includes(other) && new Set(value).size === value.length
    && value.every(one => one !== person && record.members.includes(one));
  return set.administrator === other && first.ok && first.value?.person === other && first.value.folder === foundingChoices(record).get(other)
    && set["members/" + person] === null && stays(set.written)
    && Object.keys(set).every(field => ["administrator", "founding", "written", "members/" + person].includes(field) || field === "$order/members" && stays(set[field]));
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
  let review: TeamReview | undefined;
  let currentRecord: MaintainerRoster | undefined;
  let gitSnapshot: GitMaintainerSnapshot | null = null;
  let gitRevision = 0;
  let mayFound = !context.has(guardGit);
  let beforeSwitch = legacyRoster();
  let gitTerms: readonly MaintainerTermChange[] | null = null;
  const gitLines = new Map<string, Map<string, boolean | null>>();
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
    s.verified, s.administrator, s.needsAppointment, s.maintainers, s.logins, s.terms, [...s.disputed].sort(), s.diverged, s.genesis, s.source, s.waitingForRoster, s.earlierMaintainers,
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

  /** Who came and went before whom is read from the acts: two administrators' clocks may differ, or tie. */
  const inOrder = (roster: ResolvedRoster): ResolvedRoster => {
    if (!review || roster.terms.length < 2) return roster;
    const place = new Map(review.inOrder(maintainerRoster.id, TEAM_ROSTER_KEY).map((act, i) => [act, i]));
    const at = ({ id }: RosterTerm) => place.get(context.wrote(maintainerRoster, TEAM_ROSTER_KEY, "terms", id)?.act ?? "") ?? -1;
    return { ...roster, terms: [...roster.terms].sort((a, b) => at(a) - at(b)) };
  };
  const recompute = (): void => {
    if (currentRecord?.source === "store") {
      gitRevision++;
      gitSnapshot = null;
      if (currentRecord.founding) {
        beforeSwitch = legacyRoster();
        gitTerms = null;
      }
    }
    const next: ResolvedRoster = solo
      ? { verified: true, administrator: null, maintainers: getSoloMine(), logins: {}, terms: [], disputed: new Set(), diverged: false, genesis: null, source: "store" }
      : inOrder(resolveRoster(currentRecord, gitSnapshot));

    state = next;
    review?.reconsider();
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
    if (solo || context.signal.aborted || !context.has(guardGit) || currentRecord?.source === "store") return;
    const revision = ++gitRevision;
    let snap: GitMaintainerSnapshot;
    try {
      snap = await context.use(guardGit, caller).replayMaintainers(context.signal);
    } catch {
      snap = { verified: null, genesis: null, maintainers: [], diverged: false, terms: [], reason: handOverMaintainers.refuses.unverified };
    }
    if (context.signal.aborted || revision !== gitRevision) return;
    gitSnapshot = snap;
    mayFound = snap.orbit === "founded" || !(snap.orbit || snap.maintainers.length || snap.terms.length || snap.diverged || snap.reason);
    beforeSwitch = legacyRoster(snap);
    gitTerms = snap.verified === true ? snap.terms : null;
    recompute();
  };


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

  const maintained = (wrote: Stamp, signed?: TeamWrite): boolean | null => {
    if (identity && typeof identity.author !== "function") return null;
    const resolvedAuthor = identity ? identity.author(wrote) ?? (signed ? wrote.by!.person : null)
      : wrote.device === context.device && wrote.by?.person === context.me ? context.me : null;
    if (solo) {
      if (!resolvedAuthor) return null;
      return state.maintainers.includes(normalizePerson(resolvedAuthor));
    }
    if (state.verified !== true) return null;
    if (wrote.by?.agent && !signed) return false;

    let person = resolvedAuthor ? resolveCanonical(resolvedAuthor) : "";
    if (!person || !state.maintainers.includes(person)) {
      const oldLogin = legacyLoginFromOld(wrote);
      if (oldLogin && state.logins[oldLogin]) person = state.logins[oldLogin]!;
    }
    if (!person) return null;

    const isLegacyOrGit = Boolean(wrote.old) || OID_RE.test(wrote.act) || state.source === "git";
    if (isLegacyOrGit) {
      if (gitTerms !== null) {
        return judgeTermRole(gitTerms, gitLines, state.maintainers, gitTerms.length === 0, person, wrote.act);
      }
      if (wrote.old && state.terms.length > 0) {
        const earliestAt = state.terms[0]!.atMs;
        const atFirst = state.terms.filter(t => t.atMs === earliestAt);
        const vals = atFirst.map(t => t.before.includes(person));
        return vals.every(v => v === vals[0]) ? vals[0]! : null;
      }
      return state.disputed.has(person) ? null : state.maintainers.includes(person);
    }

    return judgeStoreTerms(state.terms, state.maintainers, state.disputed, person, signed ? [signed.sum] : review?.sumsOf(wrote) ?? []);
  };

  const gitUnsettled = () => !mayFound || !!gitSnapshot?.orbit;

  /** Whose act it is, asked the same way for every role: a device of its author signed it, and whoever removed that device had seen it. */
  const signed = (write: TeamWrite): boolean => {
    const { wrote, signedBy, local } = write, person = wrote.by?.person;
    if (!person || !wrote.device) return false;
    if (write.role === "member" && !identity) return true;
    if (!signedBy || local && !identity?.isHere({ device: wrote.device, key: signedBy })) return local;
    return identity?.vouches(signedBy, wrote.device, person, write) === true;
  };

  /** What its author might do, read from what lay before the act. */
  const allowed = (write: TeamWrite): boolean => {
    const { role, wrote, operation, local, signedBy, change, via, teamApproval } = write, by = wrote.by!;
    if (personalRow(write)) {
      const owner = change.id.slice(change.id.indexOf("@") + 1);
      return owner === by.person || owner === "me" && by.person === context.me;
    }
    if (role === "member" || local && change.old) return true;
    if (by.agent && !(role === "setting" && teamApproval && operation === updateSettings.id)) return false;
    if (operation === beginTeam.id) {
      if (!signedBy || via !== "window" || !mayFound) return false;
      if (role === "setting") return change.id === "guard" && Object.keys(change.set).every(key => key === "values/" + privateFolder.id)
        && review?.accepted(maintainerRoster.id, TEAM_ROSTER_KEY, write) === true;
      if (role !== "roster" || change.id !== TEAM_ROSTER_KEY) return false;
      const record = write.previous as MaintainerRoster | undefined;
      if (!change.made) return yields(change.set, record, by.person);
      return !change.seen.length && !change.over && !change.for && (!record || !!record.founding)
        && founds(change.set, by.person) && !write.concurrentHere?.some(other => other.operation === handOverMaintainers.id);
    }
    if (role === "roster") {
      const previous = write.previous as MaintainerRoster | undefined;
      if (operation === importMaintainers.team.id && change.old) return !previous && importsVerified(change, by.person, beforeSwitch);
      if (!previous && (!change.made || gitSnapshot?.orbit === "mixed")) return false;
      const before = previous ? resolveRoster(previous) : beforeSwitch;
      if (operation === keepErasesOp.id) return !(change.made && previous) && keepsErases(change, before, by.person);
      if (operation !== handOverMaintainers.id) return false;
      return before.verified === true && (before.administrator === by.person || appointsOnly(change, before, by.person));
    }
    return maintained(wrote, write) === true;
  };
  const waitingDevice = (): Of<typeof founderDevice> | undefined => {
    if (currentRecord || !mayFound || !identity?.proof) return;
    for (const write of review?.refused() ?? []) {
      const { role, operation, wrote, signedBy, change } = write;
      if (role !== "roster" || operation !== beginTeam.id || !change.made || !signedBy || !wrote.by || !allowed(write)) continue;
      const proof = identity.proof(wrote);
      if (proof.why !== "device" || proof.signer !== signedBy) continue;
      const claim = identity.unconfirmed?.().findLast(({ act, signer, reason }) =>
        reason === "device" && signer === signedBy && act.op === join.id && act.by.person === wrote.by?.person);
      const name = claim && saidName(claim.act);
      const invitedBy = name || proof.deviceName;
      if (invitedBy) return { source: signedBy, invitedBy };
    }
  };

  if (!solo) {
    review = context.reviewTeamWrites(write => signed(write) && allowed(write), signed);
    currentRecord = context.get(maintainerRoster, TEAM_ROSTER_KEY);
    recompute();
    scheduleKeepErases();
    context.defer(context.live(maintainerRoster, { where: row => row.roster === TEAM_ROSTER_KEY }, rows => {
      const withdrawn = currentRecord && !rows.length;
      currentRecord = rows[0];
      recompute();
      if (withdrawn && beforeSwitch.verified) void refreshGit();
    }));
    if (context.has(guardGit)) void refreshGit();
    context.defer(context.settings([gitCarries], () => { if (context.setting(gitCarries)) void refreshGit(); }));
    context.hear(syncChanged, () => {
      if (!currentRecord && context.setting(gitCarries)) void refreshGit();
    });
  }

  const people = (): readonly string[] => (state.verified === true ? state.maintainers : []);

  const watch = (changed: () => void): (() => void) => {
    listeners.add(changed);
    return () => { listeners.delete(changed); };
  };

  const api: Maintainers = Object.freeze({ maintains, maintained: (wrote: Stamp) => maintained(wrote), people, watch, administrator: () => state.administrator });

  const vacant = (look: Pick<Eye, "fate" | "by">) => !solo && !look.by.agent && look.by.person === context.me &&
    isValidPersonId(context.me) && !state.verified && !state.diverged && !state.genesis && !currentRecord &&
    !gitUnsettled() &&
    !review?.refused().some(write => write.role === "roster") && !context.newest(maintainerRoster) && look.fate(maintainerRoster, TEAM_ROSTER_KEY) === "unknown";
  async function canBegin(eye: Eye) {
    if (!currentRecord && context.has(guardGit) && !gitSnapshot?.orbit && gitUnsettled() && context.setting(gitCarries)) {
      await refreshGit();
      if (eye.signal.aborted) return false;
    }
    if (!vacant(eye) || !context.has(teamOrigin)) return false;
    try {
      if (!await context.readyToFoundTeam() || !vacant(eye)) return false;
      return await context.use(teamOrigin, caller).mayBegin(emptyLegacyRoster, eye.signal);
    } catch (error) {
      if (eye.signal.aborted) throw error;
      return false;
    }
  }
  const existing = () => new Refusal("existing", state.earlierMaintainers?.length
    ? earlierTeamNotice(state.earlierMaintainers) : beginTeam.refuses.existing);
  const begin = looking<Of<typeof beginTeam.input>, void, never, boolean>({
    look: ({ yieldTo }, eye) => yieldTo ? context.readyToFoundTeam() : canBegin(eye),
    do(tx, { folder, yieldTo }, cleared) {
      const person = tx.by.person;
      if (!cleared || tx.via !== "window" || tx.by.agent || person !== context.me) throw existing();
      if (yieldTo) {
        const row = tx.get(maintainerRoster, TEAM_ROSTER_KEY);
        const founders = resolveRoster(row, gitSnapshot).founders;
        const chosen = row && foundingChoices(row).get(yieldTo);
        if (!row || founders?.length !== 2 || !founders.includes(person) || yieldTo === person || chosen === undefined) {
          throw new Refusal("existing", beginTeam.refuses.existing);
        }
        const members = row.members.filter(member => member !== person);
        tx.expect(row.$.revision);
        tx.change(maintainerRoster, TEAM_ROSTER_KEY, {
          administrator: yieldTo, founding: { person: yieldTo, folder: chosen },
          members: { remove: [person], order: members }, written: members,
        });
        const policies = tx.get(settings, "guard");
        if (policies) tx.expect(policies.$.revision);
        tx.do(updateSettings, { for: "team", set: { [privateFolder.id]: chosen } });
        return;
      }
      if (!vacant(tx)) throw existing();
      tx.create(maintainerRoster, {
        administrator: person, founding: { person, folder }, members: [person], written: [person], terms: {}, logins: {}, genesis: null, source: "store",
      }, { key: TEAM_ROSTER_KEY });
      tx.do(updateSettings, { for: "team", set: { [privateFolder.id]: folder } });
    },
  });

  /** What the people who come or leave had written is read from every table, also those that nobody has open here. */
  const handOver = looking<Of<typeof handOverMaintainers.input>, Of<typeof handOverMaintainers.output>, never, readonly TeamAct[]>({ look: () => context.teamActs(), do(tx, input, held) {
    const existing = tx.get(maintainerRoster, TEAM_ROSTER_KEY);
    const current = resolveRoster(existing, gitSnapshot);
    if (tx.by.agent || current.administrator !== state.administrator) throw new Refusal("denied", handOverMaintainers.refuses.denied);
    let plan = applyHandover(current, input, tx.by.person, options.knownPerson);
    if (existing && current.needsAppointment) {
      tx.expect(existing.$.revision);
      tx.change(maintainerRoster, TEAM_ROSTER_KEY, { administrator: plan.administrator, source: "store" });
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

    let termsPatch: Record<string, TermEntry | null> | undefined;
    if (recordTerm) {
      const currentTerms = existing?.terms ?? {};
      const entries = Object.entries(currentTerms);
      const patch: Record<string, TermEntry | null> = {};
      if (entries.length >= MAX_TERMS) {
        entries.sort((a, b) => (a[1].at < b[1].at ? -1 : a[1].at > b[1].at ? 1 : a[0] < b[0] ? -1 : 1));
        for (const [oldKey] of entries.slice(0, entries.length - (MAX_TERMS - 1))) patch[oldKey] = null;
      }
      const key = `${at}|${context.device}|${entries.length}_${++termSeq}`.slice(0, 120);
      const added = plan.members.filter(person => !current.maintainers.includes(person));
      const removed = current.maintainers.filter(person => !plan.members.includes(person));
      const pinned = [...new Set([...held, ...review?.acts() ?? []].filter(act => {
        const author = act.personal || !act.known ? "" : resolveCanonical(act.person);
        return added.includes(author) || act.counts && removed.includes(author);
      }).map(act => act.sum))];
      patch[key] = { at, before: [...current.maintainers], after: [...plan.members], pinned: pinned.slice(0, MAX_PINNED), ...(erased.length ? { erased } : {}) };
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
        ? Object.fromEntries(Object.entries(termsPatch).filter((entry): entry is [string, TermEntry] => entry[1] !== null))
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
  } });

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
    refused: () => review?.refused() ?? [],
    founderDevice: waitingDevice,
    begin, canBegin,
    handOver,
    keepErases,
    refreshGit,
  };
}

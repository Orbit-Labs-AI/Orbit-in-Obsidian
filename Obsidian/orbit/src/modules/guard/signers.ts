import {
  fallbackProtection, gitLogin, guardGit, isGitattributes, maintainerRoster, pinSignersOp, protectedRules, rememberGit, signerPin,
  signersChanged, teamSigners, type Maintainers, type GitMaintainerSnapshot, type GitSignerStatus, type PinMethod, type SignerCandidate, type SignerLedger, type TrustedTeam,
} from "../../contracts/guard-team.ts";
import { parseLegacyAllowedSigners, parseLegacySyncJson, type ParsedLegacySigner } from "./old-turn.ts";
import { changesIn, replay, type MaintainerWrite } from "./replay.ts";
import { emptyLegacyRoster } from "../../shared/old-roster.ts";
import { gitCarries } from "../../contracts/sync.ts";
import { personOfLogin } from "../../contracts/identity.ts";
import { Refusal, type Context, type Of, type Speaker, type Tx } from "../../kernel/index.ts";
import { TEAM_ROSTER_KEY, resolveRoster } from "./authority.ts";
import { GUARD_PROTECTED_KEY, GUARD_SIGNER_PIN_KEY } from "./old.ts";

type Pin = GitSignerStatus["pinned"];
interface Version {
  readonly id: string;
  readonly keys: readonly ParsedLegacySigner[];
  readonly text: string;
}

export interface TrustInput {
  readonly pin: Pin;
  readonly keys: string;
  readonly maintainers: readonly string[];
  readonly genesis: string | null;
  readonly verified: boolean;
  readonly legacy?: boolean;
}

const unknown: GitMaintainerSnapshot = { verified: null, genesis: null, maintainers: [], diverged: false, terms: [] };
const fingerprints = (v: Version) => [...new Set(v.keys.map(key => key.fingerprint))].sort();
const contains = (v: Version, pinned: readonly string[]) => pinned.every(key => v.keys.some(item => item.fingerprint === key));

async function version(id: string, text: string | null): Promise<Version | null> {
  if (text === null) return null;
  const parsed = await parseLegacyAllowedSigners(text);
  if (!parsed.ok || !parsed.value.length) return null;
  return { id, text, keys: parsed.value };
}

export async function inspectTeam(ledger: SignerLedger, input: TrustInput): Promise<TrustedTeam> {
  const { head, order } = ledger, { pin } = input;
  const legacy = input.legacy === true;
  const records = new Map(order.map(c => [c.id, c]));
  const parents = new Map(order.map(c => [c.id, c.parents]));
  const graph = { order: order.map(c => c.id), parents };
  const login = (id: string) => gitLogin(records.get(id)?.email ?? "");
  const below = (id: string, parent: string) => {
    const stack = [id], visited = new Set<string>();
    while (stack.length) {
      const at = stack.pop()!;
      if (at === parent) return true;
      if (visited.has(at)) continue;
      visited.add(at);
      stack.push(...parents.get(at) ?? []);
    }
    return false;
  };
  const anchored = (id: string) => Boolean(pin?.commit && below(pin.commit, id));
  const roots = <T extends { id: string }>(versions: T[]) => versions.filter(item => !versions.some(previous => previous !== item && below(item.id, previous.id)));

  const foundings = ledger.foundings ?? [], takeovers = ledger.takeovers ?? [];
  const before = (id: string, act: string) => id !== act && below(act, id);
  const priorLists = [...ledger.rosters].filter(([, raw]) => raw !== null && !emptyLegacyRoster(raw));
  const founded = foundings.some(act => !priorLists.some(([id]) => before(id, act)));
  const noEarlierFounding = (id: string) => !foundings.some(act => before(act, id));
  const earlierList = priorLists.findLast(([id]) => noEarlierFounding(id));
  const mixed = foundings.length > 0 && earlierList && ledger.earlierRecords?.some(noEarlierFounding);
  const orbit = mixed ? "mixed" : founded ? "founded" : takeovers.length ? "appointed" : undefined;
  const writes = new Map<string, MaintainerWrite>();
  if (legacy && orbit !== "founded") {
    for (const [id, raw] of ledger.rosters) {
      // Only a version already present at the first takeover can attest to that takeover.
      if (takeovers.some(act => !before(id, act))) continue;
      const value = raw && parseLegacySyncJson(raw);
      writes.set(id, { names: value && value.ok ? value.value.maintainers : null, author: login(id), isMerge: (parents.get(id)?.length ?? 0) > 1, isSigned: false });
    }
  }
  const earlierMaintainers = earlierList && (!orbit || orbit === "mixed") ? writes.get(earlierList[0])?.names : null;
  const pending: GitMaintainerSnapshot = { ...unknown, ...orbit && { orbit }, ...earlierMaintainers?.length && { earlierMaintainers } };
  const possible = legacy
    ? roots([...writes].filter(([, row]) => row.author && row.names?.includes(row.author)).map(([id]) => ({ id })))
    : [];
  const candidateFirst = possible.length === 1 ? possible[0]!.id : null;
  const first = !legacy
    ? null
    : input.genesis ?? (candidateFirst && (!pin?.commit || !input.verified || anchored(candidateFirst) || input.maintainers.includes(writes.get(candidateFirst)!.author))
      ? candidateFirst
      : null);
  const history = (valid: (id: string) => boolean) => first && writes.get(first)?.names?.length
    ? replay(graph, first, id => {
      const change = writes.get(id);
      return change ? { ...change, isSigned: valid(id) } : null;
    }) : null;
  const provisional = history(() => true);
  const entitled = (id: string, replayed: ReturnType<typeof history>) => {
    const who = login(id);
    if (!input.verified || !who) return false;
    const current = input.maintainers.includes(who);
    if (!legacy || !writes.size) return current;
    if (!replayed || !replayed.entitled.get(id)?.includes(who)) return false;
    if (current) return true;
    return replayed.lists.get(head)?.includes(who) === false
      && replayed.changes.some(change => !change.maintainers.includes(who) && change.before.some(side => side.includes(who)) && below(change.sha, id));
  };
  const chain: Version[] = [];
  const keyHistory = (stored: string) => {
    const timeline = new Map<string, string | null>(), known = new Map<string, number>();
    const versions = new Map(chain.map((item, i) => [item.id, i]));
    for (const { id, parents } of order) {
      const prior = parents.reduce((n, parent) => Math.max(n, known.get(parent) ?? -1), -1);
      const next = versions.get(id);
      known.set(id, next ?? prior);
      if (!chain.length) timeline.set(id, stored);
      else if (prior >= 0) timeline.set(id, chain[prior]!.text);
      else if (next === 0) timeline.set(id, chain[0]!.text);
      else timeline.set(id, null);
    }
    return (id: string) => {
      const version = timeline.get(id);
      if (version !== null) return version ?? null;
      return chain.length && below(chain[0]!.id, id) && !ledger.signers.has(id) ? "" : null;
    };
  };
  const verifiedHistory = async (at: (id: string) => string | null) => {
    const groups = new Map<string, string[]>(), valid = new Set<string>();
    for (const id of writes.keys()) {
      const keys = at(id);
      if (keys === null) continue;
      if (!keys) { valid.add(id); continue; }
      const list = groups.get(keys) ?? [];
      list.push(id);
      groups.set(keys, list);
    }
    for (const [keys, ids] of groups) for (const id of (await ledger.verify(ids, keys)).keys()) valid.add(id);
    return history(id => valid.has(id));
  };
  const changes: Version[] = [];
  for (const commit of order) {
    const text = ledger.signers.get(commit.id);
    if (text === undefined) continue;
    const parsed = await version(commit.id, text);
    if (parsed) changes.push(parsed);
  }
  const candidate = (v: Version): SignerCandidate => ({
    commit: v.id, author: records.get(v.id)!.email.slice(0, 200), at: records.get(v.id)!.at, fingerprints: fingerprints(v),
  });
  const result = (state: GitSignerStatus["state"], pinned: Pin, keys: string, choices: Version[] = [], untrustedKeys: GitSignerStatus["untrustedKeys"] = []) => ({
    state, pinned, required: state === "off" ? false : state === "pinned" ? true : null,
    candidates: choices.slice(0, 50).map(candidate), untrustedKeys: untrustedKeys.slice(0, 50), keys,
  });

  const trust = async () => {
    let base: Version | undefined, how: PinMethod = "first-use";
    if (pin?.commit) {
      base = changes.find(item => item.id === pin.commit);
      if (!base || pin.root && !below(base.id, pin.root)) return result("missing", pin, "", roots(changes));
      if (!contains(base, pin.fingerprints)) return result("unmatched", pin, "", roots(changes));
      if (pin.root) {
        base = changes.find(item => item.id === pin.root);
        if (!base) return result("missing", pin, "", roots(changes));
      }
      how = pin.how;
    } else if (!ledger.signers.size) {
      const stored = await version("", input.keys);
      if (!stored) return result(pin || input.keys ? "missing" : "off", pin, "");
      if (!input.verified || pin && !contains(stored, pin.fingerprints)) return result("unmatched", pin, "");
      return result("pinned", { root: null, commit: null, fingerprints: fingerprints(stored), how: pin?.how ?? "activation" }, stored.text);
    } else if (pin?.fingerprints.length) {
      const listed = changes.filter(item => contains(item, pin.fingerprints)), proven: Version[] = [];
      for (const item of listed) {
        const proof = (await ledger.verify([item.id], item.text)).get(item.id);
        if (proof && pin.fingerprints.includes(proof.fingerprint)) proven.push(item);
      }
      const selected = roots(proven.length ? proven : listed.filter(item => item.keys.every(key => pin.fingerprints.includes(key.fingerprint))));
      if (selected.length !== 1) return result(selected.length ? "ambiguous" : "unmatched", pin, "", selected.length ? selected : roots(changes));
      base = selected[0]!;
      how = "advance";
    } else {
      const published = await version("", input.keys);
      const selected = roots(changes.filter(item => entitled(item.id, provisional) && published && item.keys.every(key =>
        published.keys.some(known => key.principal === known.principal && key.fingerprint === known.fingerprint))));
      if (selected.length !== 1 || possible.length > 1 && !input.genesis) {
        return result(selected.length > 1 || possible.length > 1 ? "ambiguous" : "untrusted", pin, "", selected.length ? selected : roots(changes));
      }
      base = selected[0]!;
    }
    let tip = base;
    chain.push(base);
    for (const next of changes) {
      if (next === base || !below(next.id, tip.id)) continue;
      if (pin?.commit && !below(tip.id, pin.commit) && !below(pin.commit, next.id)) continue;
      if (!(await ledger.verify([next.id], tip.text)).has(next.id)) continue;
      if (!anchored(next.id) && !(input.verified && input.maintainers.includes(login(next.id))) && !entitled(next.id, provisional)) continue;
      tip = next;
      chain.push(next);
      if (!anchored(tip.id)) how = "advanced";
    }
    if (pin?.commit && !chain.some(item => item.id === pin.commit)) return result("unmatched", pin, "", roots(changes));
    const pinned = { root: pin?.root ?? base.id, commit: tip.id, fingerprints: fingerprints(tip), how };
    const other = changes.filter(item => !below(tip.id, item.id));
    const newer = [...ledger.signers.keys()].some(id => !below(tip.id, id));
    const extra = other.flatMap(item => item.keys.filter(key => !tip.keys.some(k => k.fingerprint === key.fingerprint && k.principal === key.principal))
      .map(({ principal, fingerprint }) => ({ principal, fingerprint, author: records.get(item.id)!.email.slice(0, 200) })));
    return result(newer ? "untrusted" : "pinned", pinned, tip.text, other, extra);
  };

  const { keys, ...status } = await trust();
  const keysAt = keyHistory(keys);
  const final = status.required === null ? null : await verifiedHistory(keysAt);
  if (status.required === true && chain.some(item => !anchored(item.id) && !entitled(item.id, final))) {
    return { status: { ...status, state: "untrusted", required: null, pinned: pin }, roster: pending, keys: "", keysAt: () => null, allows: () => null };
  }
  const listed = final?.lists.get(head);
  const roster: GitMaintainerSnapshot = listed?.length && first && final && status.required !== null
    ? { ...pending, verified: true, genesis: first, maintainers: listed, terms: changesIn(final.changes) }
    : pending;
  return {
    status, roster, keys, keysAt,
    allows(id) {
      if (status.required === null || !records.has(id) || !input.verified || keysAt(id) === null) return null;
      return entitled(id, final);
    },
  };
}

function pinFromStatus(status: GitSignerStatus, choice: Of<typeof pinSignersOp.input>, published: readonly string[]): Pin {
  const { action, commit, fingerprint } = choice;
  if (action === "clear") return null;
  const refuse = (code: "missing-target" | "invalid-fingerprint" | "unknown-candidate"): never => { throw new Refusal(code, pinSignersOp.refuses[code]!); };
  if (action === "pin") {
    if (!fingerprint) return refuse("missing-target");
    if (!/^SHA256:[A-Za-z0-9+/]{43}$/.test(fingerprint)) return refuse("invalid-fingerprint");
    if (!published.includes(fingerprint) && !status.candidates.some(c => c.fingerprints.includes(fingerprint))) return refuse("unknown-candidate");
    return { root: null, commit: null, how: "advance", fingerprints: [fingerprint] };
  }
  if (!commit) return refuse("missing-target");
  const candidate = status.candidates.find(c => c.commit === commit);
  if (!candidate) return refuse("unknown-candidate");
  return { root: commit, commit, fingerprints: candidate.fingerprints, how: "confirmed" };
}

export function createSignerPart(context: Context, authority: () => Maintainers) {
  const receipts = new Map<string, (tx: Tx) => void>();
  const remember = async (apply: (tx: Tx) => void) => {
    const receipt = crypto.randomUUID();
    receipts.set(receipt, apply);
    try { await context.own.call(rememberGit, { receipt }); }
    finally { receipts.delete(receipt); }
  };
  const devicePin = () => context.get(signerPin, GUARD_SIGNER_PIN_KEY);
  const activeKeys = () => [...context.all(teamSigners)].filter(row => row.active);
  const trusted = (row: ReturnType<typeof activeKeys>[number]) => {
    if (row.$.open.length || /\s/.test(row.principal + row.keyType + row.publicKey)) return false;
    for (const field of ["principal", "keyType", "publicKey", "fingerprint", "active"] as const) {
      const wrote = context.wrote(teamSigners, row.signer, field);
      if (!wrote || authority().maintained(wrote) !== true) return false;
    }
    return true;
  };
  const readRoster = () => context.get(maintainerRoster, TEAM_ROSTER_KEY)?.source !== "store";
  const input = (): TrustInput => {
    const roster = resolveRoster(context.get(maintainerRoster, TEAM_ROSTER_KEY));
    const pin = devicePin();
    return {
      pin: pin && (pin.commit || pin.fingerprints.length) ? pin : null,
      keys: activeKeys().map(row => trusted(row) ? [row.principal, row.keyType, row.publicKey].join(" ") + "\n" : "invalid\n").join(""),
      genesis: roster.genesis,
      maintainers: [...new Set([
        ...Object.keys(roster.logins).filter(login => roster.maintainers.includes(roster.logins[login]!)),
        ...roster.maintainers.flatMap(person => {
          const login = person.slice(3);
          return login && personOfLogin(login) === person ? [login] : [];
        }),
      ])],
      verified: roster.verified === true && !roster.diverged,
      legacy: readRoster(),
    };
  };
  let revision = 0;
  const keep = async (pin: Pin, before: number) => {
    const prior = devicePin();
    if (!pin && !prior) return;
    const values = pin ?? { root: null, commit: null, fingerprints: [], how: "confirmed" as const };
    if (prior && prior.root === values.root && prior.commit === values.commit && prior.how === values.how
      && prior.fingerprints.join() === values.fingerprints.join()) return;
    await remember(tx => {
      if (before !== revision) throw new Refusal("changed", pinSignersOp.refuses["unknown-candidate"]);
      const fields = { ...values, at: tx.now };
      if (prior) {
        tx.expect(prior.$.revision);
        tx.change(signerPin, GUARD_SIGNER_PIN_KEY, fields);
      } else tx.create(signerPin, fields, { key: GUARD_SIGNER_PIN_KEY });
    });
    if (!context.signal.aborted) context.emit(signersChanged, null);
  };
  if (context.workspace.kind === "team" && context.has(guardGit)) {
    const service = context.use(guardGit);
    if (service.bind) {
      const refresh = () => {
        revision++;
        if (!context.setting(gitCarries)) return;
        context.work.once("git-pins", "soon", async turn => {
          const version = revision;
          const { state, pinned } = await service.signerStatus(turn.signal);
          if (pinned && state === "pinned" && version === revision && !turn.signal.aborted) await keep(pinned, version);
        });
      };
      service.bind({
        get revision() { return revision; },
        get active() { return context.setting(gitCarries); },
        get readRoster() { return readRoster(); },
        inspect: ledger => inspectTeam(ledger, input()),
        covers(path) {
          const p = path.normalize("NFC").toLowerCase();
          if (isGitattributes(p) || p.startsWith(".obsidian/") || p === "tools/obsidian/allowed_signers") return true;
          const record = context.get(protectedRules, GUARD_PROTECTED_KEY);
          const paths = record && !record.unproven ? record.paths : [...fallbackProtection.paths, ...record?.paths ?? []];
          return paths.some(entry => {
            const target = entry.normalize("NFC").toLowerCase();
            return p === target || target.endsWith("/") && p.startsWith(target);
          });
        },
      }, context.signal);
      context.defer(context.settings([gitCarries], refresh));
      context.defer(context.live(teamSigners, {}, refresh));
      context.defer(context.live(maintainerRoster, {}, refresh));
      context.defer(context.live(signerPin, {}, () => { revision++; }));
    }
  }

  return {
    remember,
    operations: {
      rememberGit(tx: Tx, { receipt }: Of<typeof rememberGit.input>) {
        const write = receipts.get(receipt);
        if (!write) throw new Refusal("not-allowed", { en: "This protection result is no longer current.", zh: "这份保护检查结果已过期。" });
        write(tx);
      },
      signerStatusOp: (_: unknown, eye: { signal: AbortSignal }) => context.use(guardGit).signerStatus(eye.signal),
      pinSignersOp: { async run(choice: Of<typeof pinSignersOp.input>, turn: Speaker) {
        const before = revision, service = context.use(guardGit, turn);
        const status = await service.signerStatus(turn.signal);
        turn.signal.throwIfAborted();
        const target = pinFromStatus(status, choice, activeKeys().filter(trusted).map(k => k.fingerprint));
        await keep(target, before);
        const next = await service.signerStatus(turn.signal);
        return { state: next.state, fingerprints: next.pinned?.fingerprints ?? [] };
      } },
    },
  };
}

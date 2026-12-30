import {
  enforceRules, incomingApprovals, localRights, noteCrossings, places, pushAttestations, refusals,
  type IncomingCheck, type Place, type PlaceMay, type Touch, type Why,
} from "../../contracts/access.ts";
import { registeredFiles, type FileKey } from "../../contracts/document.ts";
import type { IncomingHoldInfo, Moving, RuleRecord } from "../../contracts/guard.ts";
import {
  decodeLog, digest, Order, settings, sha256, stampOf, Table,
  type Act, type Change, type Context, type Seal, type Stamp,
} from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import { identities } from "../../shared/held.ts";
import { folderKey } from "../../shared/home.ts";
import { policyFile } from "../../shared/old-documents.ts";
import { excepted, ownsVote, peopleBefore, uncertain } from "./exceptions.ts";
import { paired, together } from "./moves.ts";
import { Judge, type Asker, type Facts, type Word, type Writer } from "./judge.ts";
import { isSet, type Places } from "./places.ts";

const utf8 = new TextEncoder();
const LOG_PREFIX = "orbit/log/1\n";
const KEY_RE = /^[\w-]{43}$/;
const SIG_RE = /^[\w-]{86}$/;
const LOG_DEVICE_RE = /^log\/([a-z0-9-]{1,40})\//;
const RESERVED = /^(?:Orbit-Ob\/(?:log|state|data|migration)\/|\.obsidian\/)/i;
const RELEVANT = new Set<string>([settings.id, places.id, registeredFiles.id, pushAttestations.id]);

function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - value.length % 4) % 4);
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function importEd25519Key(encoded: string, keyCache?: Map<string, Promise<CryptoKey>>): Promise<CryptoKey> {
  if (!keyCache) return crypto.subtle.importKey("raw", decodeBase64Url(encoded), "Ed25519", false, ["verify"]);
  let cached = keyCache.get(encoded);
  if (!cached) {
    if (keyCache.size >= 256) keyCache.clear();
    cached = crypto.subtle.importKey("raw", decodeBase64Url(encoded), "Ed25519", false, ["verify"]);
    keyCache.set(encoded, cached);
  }
  return cached;
}

export async function verifyEd25519Seal(
  group: string,
  seal: Seal,
  keyCache?: Map<string, Promise<CryptoKey>>,
): Promise<boolean> {
  if (!seal.seal || !seal.sig || !KEY_RE.test(seal.seal) || !SIG_RE.test(seal.sig)) return false;
  try {
    const key = await importEd25519Key(seal.seal, keyCache);
    return await crypto.subtle.verify("Ed25519", key, decodeBase64Url(seal.sig), utf8.encode(LOG_PREFIX + group));
  } catch {
    return false;
  }
}

export interface AttestedPush {
  readonly person: string;
  readonly base: string;
  readonly files: readonly { readonly path: string; readonly before: string | null; readonly after: string | null }[];
}

export interface ReplayedCommit extends Pick<RuleRecord, "isWhole"> {
  readonly enforced: boolean;
  readonly judge: Judge;
  readonly attestations: readonly AttestedPush[];
}

export interface ReplayEnv {
  vouches(key: string, device: string, person: string, act: Act, sum: string): boolean;
  /** Null: it can't be proven. */
  maintained(stamp: Stamp): boolean | null;
  maintainers(): readonly string[];
  nameOf(person: string): { readonly zh: string; readonly en: string };
  who(id: string, stamp: Stamp, role?: "writer"): string | null;
}

function isAttestationFile(value: unknown): value is { readonly path: string; readonly before: string | null; readonly after: string | null } {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return typeof item.path === "string"
    && (item.before === null || typeof item.before === "string")
    && (item.after === null || typeof item.after === "string");
}

function resolveNotePath(filesTable: Table, noteKey: FileKey, fallback: string): string | null {
  let current: string = noteKey;
  for (let hop = 0; hop < 16; hop++) {
    const row = filesTable.get(current) as { path?: string; gone?: boolean; sameAs?: string | null } | undefined;
    if (!row) return fallback;
    if (row.sameAs && row.sameAs !== current) {
      current = row.sameAs;
      continue;
    }
    return typeof row.path === "string" && row.path ? row.path : fallback;
  }
  return fallback;
}

/** What a change to a place's rule loosens. The first word on a place loosens nothing. */
const loosened = ({ set, made }: Change, existing: Place | undefined): string[] => Object.keys(set).filter(field =>
  field === "locked" ? set[field] === false : field === "$gone" ? set[field] === true : field === "agents" ? set[field] === "may"
    : field === "edits" ? set[field] === null || set[field] === "everyone"
      : !existing?.note && !set["note"] && (field === "path" && !made || field === "note" && set[field] !== null));

export async function replayCommitLogs(
  logFiles: ReadonlyMap<string, string>,
  env: ReplayEnv,
  signal?: AbortSignal,
  keyCache: Map<string, Promise<CryptoKey>> = new Map(),
): Promise<ReplayedCommit> {
  const verifiedActs: Act[] = [];
  const actKeys = new WeakMap<Act, string>();
  const stampFor = (act: Act): Stamp => {
    const key = actKeys.get(act);
    return key ? stampOf(act, { key }) : stampOf(act);
  };
  const mismatched = new Set<string>(), intact = new Set<string>();
  const names = [...logFiles.keys()].sort();
  const hashText = async (text: string) => sha256(text);

  for (const name of names) {
    signal?.throwIfAborted();
    const raw = logFiles.get(name);
    if (raw === undefined) continue;
    const fileDevice = LOG_DEVICE_RE.exec(name)?.[1];
    if (!fileDevice) continue;
    const sealChecks = new Map<Seal, Promise<boolean>>();
    const decoded = await decodeLog(name, raw, hashText, async (entry, seal, _previous, group, damaged) => {
      if (damaged || entry.device !== fileDevice) return "untrusted";
      if (!entry.do.some(change => RELEVANT.has(change.in))) return "skip";
      let check = sealChecks.get(seal);
      if (!check) {
        check = verifyEd25519Seal(group, seal, keyCache);
        sealChecks.set(seal, check);
      }
      if (!seal.sum || !await check) return "untrusted";
      if (!env.vouches(seal.seal, entry.device, entry.by.person, entry, seal.sum)) return "untrusted";
      actKeys.set(entry, seal.seal);
      return undefined;
    });
    if (decoded.checksum) (decoded.damaged ? mismatched : intact).add(decoded.checksum);
    for (const act of decoded.acts) verifiedActs.push(act);
  }

  // The reader can supply the intact prior text under a different name.
  const isWhole = [...mismatched].every(sum => intact.has(sum));
  const order = new Order();
  for (const act of verifiedActs) order.admit(act);
  const ordered = [...order.replay(verifiedActs)];

  const settingsTable = new Table(settings, order, undefined, (act, change) => {
    if (change.id !== "access") return true;
    return !act.by.agent && (env.maintained(stampFor(act)) ?? change.set["values/" + enforceRules.id] === true);
  }, undefined, stampFor);
  const placesTable = new Table(places, order, undefined, (act, change) => {
    const sets = change.set;
    if (act.by.agent && ("locked" in sets || "agents" in sets || "$gone" in sets || "path" in sets)) return false;
    const existing = placesTable.get(change.id) as Place | undefined;
    const isNote = !!(existing?.note || sets.note);
    if (!loosened(change, existing).length) return true;
    if (act.by.agent) return false;
    const maintained = env.maintained(stampFor(act)) === true;
    if (!isNote || maintained) return maintained;
    const row = placesTable.rows.get(change.id);
    return !!(existing?.owners.includes(act.by.person) || row?.made?.by?.person === act.by.person);
  }, undefined, stampFor);
  const filesTable = new Table(registeredFiles, order, undefined, undefined, undefined, stampFor);
  const attestations: AttestedPush[] = [];

  for (const act of ordered) {
    const stamp = stampFor(act);
    for (const change of act.do) {
      if (change.in === settings.id) {
        if (settingsTable.admits(act) && settingsTable.review?.(act, change) !== false) settingsTable.fold(stamp, change);
      } else if (change.in === places.id) {
        if (!placesTable.admits(act)) continue;
        if (placesTable.review?.(act, change) !== false) placesTable.fold(stamp, change);
        else if (!act.by.agent && env.maintained(stamp) === null) {
          const existing = placesTable.get(change.id) as Place | undefined, open = existing ? loosened(change, existing) : [];
          placesTable.fold(stamp, { ...change, set: Object.fromEntries(Object.entries(change.set).filter(([field]) => !open.includes(field))) });
        }
      } else if (change.in === registeredFiles.id) {
        if (filesTable.admits(act)) filesTable.fold(stamp, change);
      } else if (change.in === pushAttestations.id && change.made && !act.by.agent) {
        const base = change.set.base;
        const files = change.set.files;
        if (typeof base === "string" && Array.isArray(files) && files.every(isAttestationFile)) {
          attestations.push({ person: act.by.person, base, files });
        }
      }
    }
  }

  const accessSettings = settingsTable.get("access") as { values?: Record<string, unknown> } | undefined;
  const explicit = accessSettings?.values?.[enforceRules.id];
  const placeRows = [...placesTable.all()] as Place[];
  const oldEnforced = placeRows.some(row => row.oldEnforced);
  const enforced = explicit === true || (explicit == null && oldEnforced);

  const writerOf = (stamp: Stamp | null): Writer | null => {
    if (!stamp || stamp.old) return null;
    const by = authorOf(stamp);
    const person = by && env.who(by.person, stamp, "writer");
    return person ? { person, maintained: env.maintained(stamp) === true } : null;
  };
  const wroteField = (id: string, field: "edits" | "owners" | "editors", member?: string): Stamp | null =>
    placesTable.heads(id, member === undefined ? field : field + "/" + member)[0]?.stamp ?? null;

  const words: Word[] = [];
  for (const row of placeRows) {
    if (!isSet(row)) continue;
    const path = row.note ? resolveNotePath(filesTable, row.note, row.path) : row.path;
    if (path === null) continue;
    const names = (field: "owners" | "editors") => row[field].map(id => ({ id, stamp: wroteField(row.place, field, id) }));
    const known = (field: "owners" | "editors") => names(field).flatMap(({ id, stamp }) => {
      const person = stamp && env.who(id, stamp);
      return person ? [{ person, by: writerOf(stamp) }] : [];
    });
    const edits = row.edits ? { is: row.edits, stamp: wroteField(row.place, "edits") } : null;
    words.push({
      path,
      folder: !row.note,
      locked: row.locked,
      agents: row.agents,
      duty: row.duty,
      priority: row.priority,
      owners: known("owners"),
      editors: known("editors"),
      edits: edits ? { is: edits.is, by: writerOf(edits.stamp), old: !!edits.stamp?.old } : null,
      waits: !!edits?.stamp?.old || [...names("owners"), ...names("editors")].some(one => one.stamp?.old),
    });
  }

  const facts: Facts = {
    enforced,
    people: () => uncertain,
    maintainers: env.maintainers,
    nameOf: env.nameOf,
  };
  return { enforced, judge: new Judge(words, facts), attestations, isWhole };
}

const denied = (answer: PlaceMay) => answer.yes ? undefined : answer;
const actionOf = (file: Moving): Touch => ({ path: file.path, does: file.gone ? "delete" : file.created ? "create" : "edit" });

function findProvenAuthor(file: Moving, attestations: readonly AttestedPush[]): string | null {
  const incoming = file.incoming;
  if (!incoming) return null;
  const parent = incoming.parent ?? "";
  for (const item of attestations) {
    if (item.base !== parent) continue;
    if (item.files.some(entry => entry.path === file.path && entry.before === incoming.commitBefore && entry.after === incoming.commitAfter)) {
      return item.person;
    }
  }
  return incoming.sshAuthor ?? null;
}

function components(pairs: ReadonlyMap<string, string>, paths: Iterable<string>): Map<string, readonly string[]> {
  const edges = new Map<string, Set<string>>();
  const tie = (a: string, b: string) => {
    const next = edges.get(a);
    if (next) next.add(b);
    else edges.set(a, new Set([b]));
  };
  for (const [to, from] of pairs) { tie(to, from); tie(from, to); }
  const heldSet = new Set(paths);
  const visited = new Set<string>();
  const groups = new Map<string, readonly string[]>();
  for (const start of heldSet) {
    if (visited.has(start)) continue;
    const queue = [start];
    const member: string[] = [];
    visited.add(start);
    while (queue.length) {
      const current = queue.pop()!;
      member.push(current);
      for (const next of edges.get(current) ?? []) {
        if (!visited.has(next) && heldSet.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    member.sort();
    for (const item of member) groups.set(item, member);
  }
  return groups;
}

const nothing: IncomingCheck = { against: [], pending: [], unread: [] };

export interface IncomingInspector {
  receive(files: readonly Moving[], signal: AbortSignal): Promise<IncomingCheck>;
  /** True once, when what the last check waited for is proven. */
  mayResume(): boolean;
  info(path: string): IncomingHoldInfo | null;
  clearCache(): void;
}

export function createIncomingInspector(context: Context, here: Places): IncomingInspector {
  const who = identities(context.workspace.kind, context.me, context.device);
  const cache = new Map<string, Promise<ReplayedCommit>>();
  const keyCache = new Map<string, Promise<CryptoKey>>();
  const active = new Map<string, IncomingHoldInfo>();
  const notedCrossings = new Set<string>();

  let isWaiting = false;

  const clearCache = () => { cache.clear(); };
  const mayResume = () => {
    if (!isWaiting || !here.isProven()) return false;
    isWaiting = false;
    return true;
  };

  const isMaintainerNow = (person: string) =>
    person === context.me ? localRights(context, { person }).maintains || here.maintains(person) : here.maintains(person);

  const env: ReplayEnv = {
    vouches(key, device, person, act, sum) {
      const identity = here.identity();
      if (!identity) return false;
      if (identity.vouches(key, device, person, { sum }) || identity.vouches(key, device, person)) return true;
      return identity.wasVouched?.(key, device, person) === true && identity.author(stampOf(act, { key })) === person;
    },
    maintained(stamp) {
      const person = authorOf(stamp)?.person;
      if (!person) return false;
      if (person === context.me && localRights(context, { person }).maintains) return true;
      return here.maintained(stamp);
    },
    maintainers: () => here.maintainersList(),
    nameOf: here.nameOf,
    who,
  };

  async function replayFor({ incoming }: Moving, signal: AbortSignal) {
    if (!incoming) return null;
    const key = incoming.logTree ?? incoming.commit;
    let pending = cache.get(key);
    if (!pending) {
      if (cache.size >= 32) cache.clear();
      pending = incoming.readLogs().then(async ({ files, isWhole }) => {
        const replay = await replayCommitLogs(files, env, signal, keyCache);
        return isWhole ? replay : { ...replay, isWhole: false };
      });
      pending.catch(() => { cache.delete(key); });
      cache.set(key, pending);
    }
    return pending;
  }

  function isApproved(commit: string, path: string, after: string | null, restrictingPath: string): boolean {
    const identity = here.identity();
    for (const row of context.all(incomingApprovals)) {
      if (row.commit !== commit || row.path !== path || row.after !== after) continue;
      const stamp = row.$.made;
      const by = stamp?.by;
      if (!stamp || !by || by.agent) continue;
      const approver = by.person;
      const authentic = approver === context.me || identity?.author(stamp) === approver;
      if (!authentic) continue;
      const maintains = approver === context.me
        ? localRights(context, { person: approver }).maintains || here.maintains(approver)
        : here.maintained(stamp) || here.maintains(approver);
      if (maintains || here.sets(restrictingPath, false, { person: approver }).yes) return true;
    }
    return false;
  }

  async function receive(files: readonly Moving[], signal: AbortSignal): Promise<IncomingCheck> {
    signal.throwIfAborted();
    active.clear();
    isWaiting = false;
    if (context.workspace.kind !== "team" || !here.enforced()) return nothing;
    const incomingFiles = files.filter(file => file.incoming !== undefined && !RESERVED.test(file.path));
    if (!incomingFiles.length) return nothing;
    if (!here.isProven()) {
      isWaiting = true;
      return { ...nothing, pending: incomingFiles.map(({ path }) => path) };
    }

    const byPath = new Map(incomingFiles.map(file => [file.path, file]));
    const pairs = paired(incomingFiles, new Map());
    const replayed = new Map<string, Awaited<ReturnType<typeof replayFor>>>();
    const authors = new Map<string, string | null>();
    const refused = new Map<string, Why>();
    const allowedMoves = new Map<string, string>();
    const pending: { file: Moving; why: Why; before: string; author: string }[] = [];

    for (const [index, file] of incomingFiles.entries()) {
      if (index && index % 64 === 0) await context.work.breathe();
      signal.throwIfAborted();
      const state = await replayFor(file, signal);
      replayed.set(file.path, state);
      if (!state || !state.enforced) continue;
      const author = findProvenAuthor(file, state.attestations);
      authors.set(file.path, author);
      const asker: Asker = { person: author ?? "", solo: false, maintains: author !== null && isMaintainerNow(author) };
      const touch = actionOf(file);
      const ownerOnly = file.path === "Tools/obsidian/access.json" || policyFile.test(file.path);
      const why = denied(state.judge.may(ownerOnly ? { does: "look-after" } : touch, asker, uncertain));
      if (!why) continue;
      if ((why.code === "in-charge" || why.code === "nobody") && !file.created && /\.md$/i.test(file.path)) {
        const before = await file.before?.();
        if (before != null && !before.includes("\0")) {
          if (author !== null && state.judge.may(touch, asker, peopleBefore(before)).yes) continue;
          if (author !== null && !file.gone && file.after) {
            pending.push({ file, why, before, author });
            continue;
          }
        }
      }
      refused.set(file.path, why);
    }

    const names = new Set(incomingFiles.map(file => file.path));
    for (const [to, from] of pairs) {
      const toFile = byPath.get(to);
      const fromFile = byPath.get(from);
      const state = replayed.get(to) ?? replayed.get(from) ?? null;
      if (!state || !state.enforced) continue;
      const author = authors.get(to) ?? authors.get(from) ?? (toFile ? findProvenAuthor(toFile, state.attestations) : null) ?? (fromFile ? findProvenAuthor(fromFile, state.attestations) : null);
      if (!authors.has(to)) authors.set(to, author);
      if (!authors.has(from)) authors.set(from, author);
      const asker: Asker = { person: author ?? "", solo: false, maintains: author !== null && isMaintainerNow(author) };
      const source = denied(state.judge.may({ does: "delete", path: from }, asker, uncertain));
      const target = denied(state.judge.may({ does: "create", path: to }, asker, uncertain));
      if (source) refused.set(from, source);
      if (target) refused.set(to, target);
      if (!source && !target && names.has(from) && !refused.has(from) && !refused.has(to)) allowedMoves.set(folderKey(from), to);
    }

    for (const { file, why, before, author } of pending) {
      signal.throwIfAborted();
      const after = await file.after!();
      if (after == null || !excepted(before, after, author, ownsVote(context, { person: author }), allowedMoves)) {
        refused.set(file.path, why);
      }
    }

    signal.throwIfAborted();
    const combined = together(pairs, refused);
    const heldRows = [...combined.values()].filter(row => names.has(row.path));
    const heldPaths = new Set(heldRows.map(row => row.path)), ends = components(pairs, names);
    const unread = [...names].filter(path => !heldPaths.has(path) && ends.get(path)!.some(end => !replayed.get(end)?.isWhole));
    if (!heldRows.length) return { ...nothing, unread };

    const groupMap = components(pairs, heldRows.map(row => row.path));
    const heldByPath = new Map(heldRows.map(row => [row.path, row]));
    const reversePairs = new Map<string, string>();
    for (const [to, from] of pairs) reversePairs.set(from, to);

    const results: IncomingHoldInfo[] = [];
    const newCrossings: { crossing: `crossing:${string}`; path: string; person: string | null; at: string; rule: string; commit: string }[] = [];

    for (const row of heldRows) {
      const file = byPath.get(row.path)!;
      const incoming = file.incoming!;
      const group = groupMap.get(row.path) ?? [row.path];
      const allApproved = group.every(memberPath => {
        const memberFile = byPath.get(memberPath);
        const memberRow = heldByPath.get(memberPath);
        if (!memberFile?.incoming || !memberRow) return false;
        const restricting = memberRow.because ?? memberRow.path;
        return isApproved(memberFile.incoming.commit, memberPath, memberFile.incoming.commitAfter, restricting);
      });
      if (allApproved) continue;

      const moveSource = pairs.get(row.path) ?? null;
      const moveTarget = reversePairs.get(row.path) ?? null;
      const kind: IncomingHoldInfo["kind"] = moveSource || moveTarget ? "move" : file.gone ? "delete" : file.created ? "create" : "edit";
      const author = authors.get(row.path) ?? null;
      const at = Number.isFinite(incoming.at) ? new Date(incoming.at).toISOString() : new Date(context.now()).toISOString();
      const info: IncomingHoldInfo = {
        path: row.path,
        because: row.because,
        author,
        commit: incoming.commit,
        at,
        rule: row.from,
        from: moveSource,
        kind,
        after: incoming.commitAfter,
        group,
      };
      active.set(row.path, info);
      results.push(info);

      if (context.role() === "maintainer" && row.from && ["locked", "in-charge", "nobody", "protected"].includes(row.code)
        && row.path.length <= 1_000 && here.scope(row.path, false) === "shared") {
        const dedupeKey = incoming.commit + "\0" + row.path;
        if (!notedCrossings.has(dedupeKey)) {
          notedCrossings.add(dedupeKey);
          newCrossings.push({
            crossing: `crossing:${digest(JSON.stringify([incoming.commit, row.path]))}` as const,
            path: row.path,
            person: author,
            at,
            rule: row.from,
            commit: incoming.commit,
          });
        }
      }
    }

    if (newCrossings.length && context.role() === "maintainer") {
      void context.work.run({ lane: "soon", keys: ["access:crossings"], from: context.own }, turn =>
        turn.call(noteCrossings, { rows: newCrossings.slice(0, 200) })).catch(() => {});
    }
    return { ...nothing, against: results, unread };
  }

  return {
    receive,
    mayResume,
    info: path => active.get(path) ?? null,
    clearCache,
  };
}

export const incomingRefusal = refusals;

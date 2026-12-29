import { limits, markOf, marks, type Listed } from "../../contracts/inbox.ts";
import { oldDevice, oldVersion } from "../../contracts/transfer.ts";
import { digest, type Context, type Eye, type Tx, type Words } from "../../kernel/index.ts";
import { sha256 } from "../../shared/old.ts";
import type { Entries } from "./entries.ts";
import { applyMarkUpdates, type MarkChange } from "./marks.ts";

const ACCEPTANCE = "Waiting for your acceptance", DAY = 86_400_000, HASH = /^[a-f0-9]{64}$/;
const unreadable: Words = { zh: "无法读取这个旧文件，原文件保持原样。", en: "This old file could not be read and stays as it is." };

/** One row of a dev.23 to-do list, as the delivery file and the archived snapshots keep it. */
export interface OldRow { readonly id: string; readonly kind?: string; readonly category?: string; readonly reason?: string; readonly targetId?: string; readonly commentId?: string }
interface Old {
  readonly kept: ReadonlyMap<string, readonly [unknown, number]>;
  readonly target: ReadonlyMap<string, readonly OldRow[]>;
  readonly comment: ReadonlyMap<string, readonly OldRow[]>;
}
interface Seen {
  readonly shared: Old;
  readonly personal: Old;
  readonly left: readonly { readonly what: string; readonly why: Words }[];
  readonly now: number;
  readonly alone: boolean;
  readonly list: readonly Listed[];
}

const isInt = (value: unknown): value is number => Number.isSafeInteger(value);
const plain = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const json = (text: string): unknown => { try { return JSON.parse(text); } catch { return undefined; } };
const acceptance = (row: OldRow) => row.kind === "task" && row.category === "assignment" && row.reason === ACCEPTANCE;
const subjectKey = (row: OldRow) => row.kind && row.targetId
  ? sha256(JSON.stringify([row.kind, row.targetId, row.category || "", ...(acceptance(row) ? ["acceptance"] : [])])) : "";
const sameKind = (row: OldRow, one: Listed) => one.kind === "accept" ? acceptance(row)
  : one.kind === "assigned" ? row.kind === "task" && row.category === "assignment" && !acceptance(row)
  : one.kind === "due" ? row.kind === "task" && row.category === "deadline"
  : one.kind === "decide" ? row.kind === "decision" : false;

/** What dev.23 kept for one entry: put off while the hour is still to come, else put away, else read. The newest of several rows wins. */
export function oldSetFor(one: Listed, rows: readonly OldRow[], kept: ReadonlyMap<string, readonly [unknown, number]>, now: number): MarkChange | null {
  const since = one.since ? Date.parse(one.since) || 0 : 0;
  const value = (key: string) => kept.get(key)?.[0], at = (key: string) => kept.get(key)?.[1] ?? 0;
  let best: { readonly set: MarkChange; readonly at: number } | null = null;
  for (const row of rows) {
    const until = value(`z:${row.id}`), shared = `as:${subjectKey(row)}`, away = `a:${row.id}`, snap = `s:${row.id}`, read = `t:${row.id}`;
    const awayAt = value(away), snapAt = value(snap), sharedAt = value(shared), readAt = value(read);
    const mark = isInt(until) && until > now && until - now <= limits.laterDays * DAY ? { set: { until: new Date(until).toISOString() }, at: at(`z:${row.id}`) }
      : isInt(awayAt) && awayAt >= since || plain(snapAt) || isInt(sharedAt) && sharedAt >= since
        ? { set: { away: true }, at: Math.max(at(away), at(snap), at(shared)) }
      : readAt === 1 && at(read) >= since ? { set: { read: true }, at: at(read) }
      : null;
    if (mark && (!best || mark.at > best.at)) best = mark;
  }
  return best?.set ?? null;
}

async function readOld(context: Context, signal: AbortSignal) {
  const version = context.use(oldVersion), source = await version.records(signal);
  const device = source?.host.device ?? context.use(oldDevice);
  const bucket = () => ({ rows: new Map<string, OldRow>(), kept: new Map<string, readonly [unknown, number]>() });
  const shared = bucket(), personal = bucket(), left: { what: string; why: Words }[] = [];
  const attempt = async (what: string, read: () => Promise<string | null>) => {
    try { return await read(); } catch { left.push({ what, why: unreadable }); return null; }
  };
  const accounts = (await version.devices()).filter(one => device.ids.includes(one.device) &&
    (one.login ? one.login === device.login && device.edition !== "personal" : device.edition !== "team"));
  for (const one of accounts) {
    const { rows, kept } = one.login ? shared : personal;
    const path = one.login ? `Collaboration/state/accounts/${one.login}/notify--${one.device}.json` : `Orbit/data/state/notify--${one.device}.json`;
    const text = await attempt(path, () => version.read(path)), file = text === null ? null : json(text);
    if (text !== null && (!plain(file) || file.namespace !== "notify" || !plain(file.entries) ||
      file.device !== one.device || one.login && file.login !== one.login)) { left.push({ what: path, why: unreadable }); continue; }
    if (!plain(file) || !plain(file.entries)) continue;
    for (const [key, entry] of Object.entries(file.entries)) {
      if (!Array.isArray(entry) || !isInt(entry[1])) continue;
      const had = kept.get(key);
      if (!had || had[1] < entry[1]) kept.set(key, [entry[0], entry[1]]);
      if (key.startsWith("s:") && HASH.test(key.slice(2)) && plain(entry[0])) rows.set(key.slice(2), { ...entry[0], id: key.slice(2) } as OldRow);
    }
  }
  for (const { device: id, login } of accounts) {
    const { rows } = login ? shared : personal;
    const path = `delivery/${id}/state.json`, earlier = `delivery/${id}.json`;
    let what = "orbit-notify/" + path;
    let text = await attempt(what, () => device.file("orbit-notify", path));
    if (text === null && !login) {
      what = "orbit-notify/" + earlier;
      text = await attempt(what, () => device.file("orbit-notify", earlier));
    }
    if (text === null) continue;
    const file = json(text);
    if (!login && plain(file) && Array.isArray(file.notices) && plain(file.receipts)) continue;
    if (!plain(file) || !plain(file.actors)) { left.push({ what, why: unreadable }); continue; }
    const body = file.actors[login ?? "me"];
    for (const row of plain(body) && Array.isArray(body.inbox) ? body.inbox : []) {
      if (plain(row) && typeof row.id === "string" && HASH.test(row.id)) rows.set(row.id, { ...(plain(row.reminder) ? row.reminder : {}), ...row, id: row.id } as OldRow);
    }
  }
  const index = ({ rows, kept }: ReturnType<typeof bucket>): Old => {
    const target = new Map<string, OldRow[]>(), comment = new Map<string, OldRow[]>();
    for (const row of rows.values()) {
      const by = row.commentId ? comment : target, key = row.commentId ? `comment:${digest(row.commentId)}` : row.targetId;
      if (!key) continue;
      const list = by.get(key);
      if (list) list.push(row); else by.set(key, [row]);
    }
    return { target, comment, kept };
  };
  return { shared: index(shared), personal: index(personal), left };
}

/** The marks of dev.23 for this device, read once at its switch: the old files are only read, and an entry that has a mark of Orbit keeps it. */
export function takeOverMarks(context: Context, entries: Entries) {
  return {
    async look(_: unknown, eye: Eye): Promise<Seen> {
      const { here, away } = await entries.read(eye), old = await readOld(context, eye.signal);
      return { ...old, now: context.now(), alone: context.workspace.kind === "solo", list: [...here, ...away] };
    },
    do(tx: Tx, _: unknown, seen: Seen) {
      const wanted = new Map<string, { readonly set: MarkChange; readonly personal: boolean; readonly which: { entry: string; round: string }[] }>();
      for (const one of seen.list) {
        if (tx.get(marks, markOf(tx.by.person, null, one.entry, seen.alone, one.private))) continue;
        const id = one.item.slice(one.item.indexOf(":") + 1);
        const { target, comment, kept } = seen.alone || one.private ? seen.personal : seen.shared;
        const set = oldSetFor(one, [...(target.get(id) ?? []).filter(row => sameKind(row, one)), ...(comment.get(one.round) ?? [])], kept, seen.now);
        if (!set) continue;
        const key = JSON.stringify([one.private, set]), batch = wanted.get(key) ?? { set, personal: one.private, which: [] };
        batch.which.push({ entry: one.entry, round: one.round });
        wanted.set(key, batch);
      }
      let taken = 0;
      for (const { set, personal, which } of wanted.values()) {
        for (let at = 0; at < which.length; at += limits.atOnce) {
          applyMarkUpdates(tx, which.slice(at, at + limits.atOnce), set, { alone: seen.alone, personal, now: seen.now, maxLaterDays: limits.laterDays });
        }
        taken += which.length;
      }
      return { taken, left: seen.left };
    },
  };
}

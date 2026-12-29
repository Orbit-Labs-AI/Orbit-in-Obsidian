import { limits, markOf, marks, type Listed } from "../../contracts/inbox.ts";
import { oldDevice, oldVersion } from "../../contracts/transfer.ts";
import { digest, type Context, type Eye, type Speaker, type Words } from "../../kernel/index.ts";
import { sha256 } from "../../shared/old.ts";
import { markEntries, type Entries } from "./entries.ts";
import type { MarkChange } from "./marks.ts";

const ACCEPTANCE = "Waiting for your acceptance", DAY = 86_400_000, HASH = /^[a-f0-9]{64}$/;
const unreadable: Words = { zh: "这个旧文件读不出来，原样留着。", en: "This old file could not be read and stays as it is." };

/** One row of a dev.23 to-do list, as the delivery file and the archived snapshots keep it. */
export interface OldRow { readonly id: string; readonly kind?: string; readonly category?: string; readonly reason?: string; readonly targetId?: string; readonly commentId?: string }
interface Old {
  readonly rows: readonly OldRow[];
  readonly kept: ReadonlyMap<string, readonly [unknown, number]>;
  readonly left: readonly { readonly what: string; readonly why: Words }[];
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
  const archiveStamp = (key: string) => {
    const archived = value(key);
    return isInt(archived) && archived >= since ? at(key) : -Infinity;
  };
  let best: { readonly set: MarkChange; readonly at: number } | null = null;
  for (const row of rows) {
    const until = value(`z:${row.id}`), read = `t:${row.id}`, subject = subjectKey(row);
    const archived = Math.max(archiveStamp(`a:${row.id}`), subject ? archiveStamp(`as:${subject}`) : -Infinity);
    const mark = isInt(until) && until > now && until - now <= limits.laterDays * DAY ? { set: { until: new Date(until).toISOString() }, at: at(`z:${row.id}`) }
      : archived !== -Infinity ? { set: { away: true }, at: archived }
      : value(read) === 1 && at(read) >= since ? { set: { read: true }, at: at(read) }
      : null;
    if (mark && (!best || mark.at > best.at)) best = mark;
  }
  return best?.set ?? null;
}

async function readOld(context: Context): Promise<Old> {
  const device = context.use(oldDevice), version = context.use(oldVersion), login = device.login;
  const rows = new Map<string, OldRow>(), kept = new Map<string, readonly [unknown, number]>(), left: { what: string; why: Words }[] = [];
  const attempt = async (what: string, read: () => Promise<string | null>) => {
    try { return await read(); } catch { left.push({ what, why: unreadable }); return null; }
  };
  for (const one of await version.devices()) {
    if (one.login ? one.login !== login : device.edition === "team") continue;
    const path = one.login ? `Collaboration/state/accounts/${one.login}/notify--${one.device}.json` : `Orbit/data/state/notify--${one.device}.json`;
    const text = await attempt(path, () => version.read(path)), file = text === null ? null : json(text);
    if (text !== null && (!plain(file) || file.namespace !== "notify" || !plain(file.entries))) { left.push({ what: path, why: unreadable }); continue; }
    if (!plain(file) || !plain(file.entries)) continue;
    for (const [key, entry] of Object.entries(file.entries)) {
      if (!Array.isArray(entry) || !isInt(entry[1])) continue;
      const had = kept.get(key);
      if (!had || had[1] < entry[1]) kept.set(key, [entry[0], entry[1]]);
      if (key.startsWith("s:") && HASH.test(key.slice(2)) && plain(entry[0])) rows.set(key.slice(2), { ...entry[0], id: key.slice(2) } as OldRow);
    }
  }
  for (const id of device.ids) {
    const what = `orbit-notify/delivery/${id}/state.json`;
    const text = await attempt(what, async () => await device.file("orbit-notify", `delivery/${id}/state.json`) ?? await device.file("orbit-notify", `delivery/${id}.json`));
    const file = text === null ? null : json(text);
    if (text !== null && !(plain(file) && plain(file.actors))) { left.push({ what, why: unreadable }); continue; }
    if (!plain(file) || !plain(file.actors)) continue;
    for (const [actor, body] of Object.entries(file.actors)) {
      if (login && actor !== login) continue;
      for (const row of plain(body) && Array.isArray(body.inbox) ? body.inbox : []) {
        if (plain(row) && typeof row.id === "string" && HASH.test(row.id)) rows.set(row.id, { ...(plain(row.reminder) ? row.reminder : {}), ...row, id: row.id } as OldRow);
      }
    }
  }
  return { rows: [...rows.values()], kept, left };
}

/** The marks of dev.23 for this device, read once at its switch: the old files are only read, and an entry that has a mark of Orbit keeps it. */
export function takeOverMarks(context: Context, entries: Entries) {
  return {
    async run(_: unknown, eye: Eye & Speaker) {
      const { here, away } = await entries.read(eye), old = await readOld(context);
      const target = new Map<string, OldRow[]>(), comment = new Map<string, OldRow[]>();
      for (const row of old.rows) {
        const index = row.commentId ? comment : target, key = row.commentId ? `comment:${digest(row.commentId)}` : row.targetId;
        if (!key) continue;
        const list = index.get(key);
        if (list) list.push(row); else index.set(key, [row]);
      }
      const now = context.now(), alone = context.workspace.kind === "solo";
      const wanted = new Map<string, { set: MarkChange; which: Listed[] }>();
      for (const one of [...here, ...away]) {
        if (eye.get(marks, markOf(eye.by.person, null, one.entry, alone, one.private))) continue;
        const id = one.item.slice(one.item.indexOf(":") + 1);
        const set = oldSetFor(one, [...(target.get(id) ?? []).filter(row => sameKind(row, one)), ...(comment.get(one.round) ?? [])], old.kept, now);
        if (!set) continue;
        const key = JSON.stringify(set), batch = wanted.get(key);
        if (batch) batch.which.push(one); else wanted.set(key, { set, which: [one] });
      }
      let taken = 0;
      for (const { set, which } of wanted.values()) {
        await markEntries(eye, which, set, { ifUnmarked: true });
        taken += which.length;
      }
      return { taken, left: old.left };
    },
  };
}

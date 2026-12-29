import { canRegisterPath, fileRegister, registerChanged, registeredFiles, type FileRegister } from "../../../../contracts/document.ts";
import { pathPrivacy } from "../../../../contracts/guard.ts";
import {
  folderMoves, keepFolders, memberFolder, memberFolders, planFolder, updateFolders, weeklyFolder, type Member, takeFolder, type PersonId, type WhichFolder,
} from "../../../../contracts/identity.ts";
import { files, filesChanged, Refusal, type Context, type Eye, type Files, type Look, type Of, type Speaker, type Tx, type Words as Said } from "../../../../kernel/index.ts";
import { usernameOf } from "../members/naming.ts";
import { below, carried, followed, foldersFor, inside, KINDS, MARKER, overlap, renamed, standing } from "./place.ts";

export interface Waiting {
  readonly is: "occupied" | "taken" | "overlaps" | "blocked" | "arriving";
  readonly which: WhichFolder;
  readonly path: string;
  readonly why?: Said;
}
type Turn = Eye & Speaker;
type Move = { from: string; to: string };
export type ObservedMove = (person: PersonId, which: WhichFolder, from: string | null, to: string | null) => boolean;

const theirs = (look: Pick<Look, "all">, me: PersonId) =>
  [...look.all(memberFolders)].flatMap(row => row.person === me ? [] : KINDS.flatMap(which => row[which] ?? []));
/** Whether this place is noted for somebody else, lies in his or has his inside: two people never share a folder. */
const isTheirs = (look: Pick<Look, "all">, me: PersonId, path: string) => theirs(look, me).some(his => overlap(his, path));

export function planned(tx: Tx, { which, person, from, to }: Of<typeof planFolder.input>) {
  const values = { person, from: from ?? null, to: to ?? null };
  if (tx.get(folderMoves, which)) tx.change(folderMoves, which, values);
  else tx.create(folderMoves, values, { key: which });
}

export function placed(tx: Tx, { folders }: Of<typeof updateFolders.input>) {
  for (const { person, ...places } of folders) {
    const set = Object.fromEntries(Object.entries(places).filter(([, path]) => path !== undefined && path !== null));
    if (tx.get(memberFolders, person)) tx.change(memberFolders, person, set);
    else tx.create(memberFolders, { own: null, weekly: null, ...set }, { key: person });
  }
}

export function taken(tx: Tx, { which, path }: Of<typeof takeFolder.input>, me: Member | undefined) {
  if (!me) throw new Refusal("not-there", takeFolder.refuses["not-there"]);
  if (isTheirs(tx, me.key, path)) throw new Refusal("theirs", takeFolder.refuses.theirs);
  placed(tx, { folders: [{ person: me.key, [which]: path }] });
}

/** The folders that dev.23 had made carry a file that names their member; wherever such a folder stands now, it stays his. Where two say so, nobody knows which. */
async function fromBefore(vault: Files, key: PersonId, allowed: (folder: string) => boolean): Promise<Partial<Record<WhichFolder, string>>> {
  const username = usernameOf(key), found: Record<WhichFolder, string[]> = { own: [], weekly: [] };
  if (!username) return {};
  for (const { path, folder } of vault.all()) {
    if (folder || !path.endsWith(`/${MARKER}`)) continue;
    const at = path.slice(0, -MARKER.length - 1);
    if (!allowed(at)) continue;
    let left: { schema?: unknown; login?: unknown; kind?: unknown };
    try { left = JSON.parse(await vault.read(path)); } catch { continue; }
    if (left?.schema !== 1 || left.login !== username) continue;
    if (left.kind === "member" || left.kind === "weekly") found[left.kind === "member" ? "own" : "weekly"].push(at);
  }
  return Object.fromEntries(KINDS.flatMap(which => found[which].length === 1 ? [[which, found[which][0]]] : []));
}

export async function keep(turn: Turn, vault: Files, me: Member, places: { readonly root: string; readonly weekly: string }, register?: FileRegister): Promise<Waiting | null> {
  const row = () => turn.get(memberFolders, me.key);
  const note = (from: string, to: string) => {
    const now = row();
    return turn.call(updateFolders, { folders: [{ person: me.key, ...Object.fromEntries(KINDS.flatMap(which => {
      const path = now?.[which], next = path && carried(path, from, to);
      return next && next !== path ? [[which, next]] : [];
    })) }] });
  };

  for (const { which, from, to } of [...turn.all(folderMoves)]) {
    if (!from || !to) continue;
    if (!vault.get(from) && vault.get(to) && !isTheirs(turn, me.key, to)) await note(from, to);
    await turn.call(planFolder, { which, person: me.key });
  }

  if (KINDS.some(which => !row()?.[which])) {
    const shared = (folder: string) => {
      if (!canRegisterPath(folder)) return false;
      const probe = `${folder}/index.md`;
      if (pathPrivacy(probe, { folder: "", ignored: false }) !== "shared") return false;
      return register ? register.privacy(probe, turn) !== "private" : true;
    };
    const before = await fromBefore(vault, me.key, shared);
    for (const which of KINDS) {
      if (row()?.[which]) continue;
      const wished = foldersFor(me.key, me.name, places.root, places.weekly, row()?.own)[which];
      let path = before[which] ?? wished;
      if (isTheirs(turn, me.key, path)) {
        if (theirs(turn, me.key).some(his => inside(wished, his))) return { is: "overlaps", which, path: wished };
        path = wished;
        for (let n = 2; isTheirs(turn, me.key, path); n += 1) path = `${wished} ${n}`;
      }
      const there = path === before[which] ? null : standing(vault.all(), path);
      if (there?.files) return { is: "occupied", which, path: there.path };
      await turn.call(updateFolders, { folders: [{ person: me.key, [which]: there?.path ?? path }] });
    }
  }

  /** Both places are looked at before anything moves. */
  const goes = KINDS.flatMap(which => { const from = row()![which]!, to = renamed(from, me.key, me.name, me.also); return from === to ? [] : [{ which, from, to }]; });
  const shared = (from: string, to: string) => [from, to].find(path => isTheirs(turn, me.key, path));
  for (const { which, from, to } of goes) {
    const there = standing(vault.all(), to), path = shared(from, to);
    if (path) return { is: "overlaps", which, path };
    if (there) return { is: "taken", which, path: there.path };
  }
  for (const { which } of goes) {
    const from = row()![which]!, to = renamed(from, me.key, me.name, me.also);
    if (from === to) continue;
    const path = shared(from, to);
    if (path) return { is: "overlaps", which, path };
    if (!vault.get(from)) {
      if ([...turn.all(registeredFiles)].some(one => !one.gone && below(one.path, from))) return { is: "arriving", which, path: from };
      await note(from, to);
      continue;
    }
    let why: Said | undefined;
    try {
      await turn.call(planFolder, { which, person: me.key, from, to });
      if (!await vault.move(from, to)) return { is: "taken", which, path: to };
    } catch (error) {
      turn.signal.throwIfAborted();
      if (!(error instanceof Refusal)) throw error;
      why = error.says;
    }
    if (why) return { is: "blocked", which, path: from, why };
    await note(from, to);
    await turn.call(planFolder, { which, person: me.key });
  }
  return null;
}

/** Only my own device moves my folders. Where somebody has moved a folder by hand, whoever sees it notes the new place, for everybody. */
export function folders(context: Context, me: () => Member | undefined, changed: (caller: Speaker) => void) {
  let waits: Waiting | null = null, register: FileRegister | undefined;
  context.defer(context.items(fileRegister, ([item]) => { register = item?.code; }));
  const has = context.has(files);
  const again = () => { if (has && me()) context.work.once("folders", "soon", turn => turn.call(keepFolders, {}).then(() => undefined)); };
  let seen = new Map<PersonId, Partial<Record<WhichFolder, Move>>>(), writing: typeof seen | undefined;
  const observed: ObservedMove = (person, which, from, to) => {
    const move = writing?.get(person)?.[which];
    return !!move && move.from === from && move.to === to;
  };
  const follow = (moved: readonly { readonly from: string; readonly to: string }[], path: (path: string) => string | null) => {
    if (moved.length) for (const row of context.all(memberFolders)) for (const which of KINDS) {
      const from = row[which];
      if (!from) continue;
      const before = seen.get(row.person)?.[which];
      const now = before && before.from === from ? before.to : from, to = path(now);
      if (to && to !== now) seen.set(row.person, { ...seen.get(row.person), [which]: { from, to } });
    }
    if (seen.size) context.work.once("folders-moved", "now", async turn => {
      if (!seen.size) return;
      writing = seen;
      seen = new Map();
      const folders = [...writing].map(([person, moves]) => ({ person, ...moves.own && { own: moves.own.to }, ...moves.weekly && { weekly: moves.weekly.to } }));
      try { await turn.call(updateFolders, { folders }); }
      finally { writing = undefined; }
    });
  };
  context.defer(context.live(memberFolders, {}, again));
  context.defer(context.settings([memberFolder, weeklyFolder], again));
  context.hear(filesChanged, ({ moved }) => {
    if (waits) again();
    const whole = moved.filter(one => one.folder);
    follow(whole, path => whole.reduce((at, { from, to }) => carried(at, from, to), path));
  });
  context.hear(registerChanged, ({ moved }) => {
    const vault = has ? context.use(files) : null;
    follow(moved, path => { const next = vault?.get(path) ? null : followed(path, moved); return next && vault?.get(next) ? next : null; });
  });
  return {
    again, observed,
    waits: () => waits,
    async run(turn: Turn) {
      const mine = me(), next = mine?.name ? await keep(turn, context.use(files, turn), mine, { root: context.setting(memberFolder), weekly: context.setting(weeklyFolder) }, register) : null;
      if (JSON.stringify(next) === JSON.stringify(waits)) return;
      waits = next;
      changed(turn);
    },
  };
}

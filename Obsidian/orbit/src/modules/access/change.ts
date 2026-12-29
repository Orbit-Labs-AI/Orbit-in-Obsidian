import {
  carryRules, deleteRule, places, protectPlace, refusals, setPriority, updateRule, type MayChange, type Place,
} from "../../contracts/access.ts";
import { ensureFile } from "../../contracts/document.ts";
import { filesChanged, Refusal, type Asked, type Context, type FileInfo, type Files, type May, type Of, type Patch, type Tx, type Values, type Words } from "../../kernel/index.ts";
import { cleaned, folderKey, movedFolder } from "../../shared/home.ts";
import { isOrbitRoot } from "../../shared/orbit-root.ts";
import { placeKey } from "./key.ts";
import type { Located, Places } from "./places.ts";

type Input<O extends { readonly input: unknown }> = Of<O["input"]>;
type Move = { readonly from: string; readonly to: string };
type No = Extract<May, { readonly yes: false }>;
interface Target { readonly path: string; readonly isFolder: boolean; readonly rows: readonly Located[] }

const yes: May = { yes: true };
const no = (code: string, says: Words): No => ({ yes: false, code, says });
const noPlace = no("no-place", updateRule.refuses!["no-place"]!), noFile = no("no-file", updateRule.refuses!["no-file"]!), notReady = no("not-ready", refusals["not-ready"]);
const already = no("unavailable", protectPlace.refuses!.unavailable!);
const byItself = no("not-allowed", { zh: "文件夹移动后，由 Orbit 自动完成。", en: "Orbit does this by itself when a folder has been moved." });
const notByAgents = (path: string) => no("agents", { zh: refusals.agents.zh.replace("{from}", () => path), en: refusals.agents.en.replace("{from}", () => path) });

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const isSame = (a: string, b: string) => folderKey(a) === folderKey(b);
const isIn = (path: string, folder: string) => (folderKey(path) + "/").startsWith(folderKey(folder) + "/");
export const takesRule = (path: string) => { const parts = cleaned(path).split("/"); return !parts.some(part => !part || part.startsWith(".")) && !isOrbitRoot(parts[0]!); };
const words = ["locked", "agents", "edits", "owners", "editors", "duty", "priority"] as const;
const hasRule = ({ row }: Located) => !!(row.edits || row.duty || row.owners.length || row.editors.length);
/** Where something is after all moves of one moment: the innermost folder that moved takes it along, and only once. */
function carriedTo(path: string, moves: readonly Move[]): string | null {
  const [move] = moves.filter(one => isIn(path, one.from)).sort((a, b) => b.from.length - a.from.length);
  return move ? movedFolder(path, move.from, move.to) : null;
}

export function changesOf(context: Context, here: Places, vault: Files | undefined) {
  function find(path: string): FileInfo | undefined {
    const exact = vault?.get(cleaned(path));
    if (exact) return exact;
    for (const one of vault?.all() ?? []) if (isSame(one.path, path)) return one;
  }
  /** A folder that is gone still has its rule, so that somebody can take it away. */
  function targetOf(asked: string): Target | No {
    const at = here.placed(asked);
    if (at === "not-ready") return notReady;
    if (at === "outside") return noFile;
    if (!takesRule(at)) return noPlace;
    const found = find(at), isFolder = found?.folder ?? true, rows = here.at(found?.path ?? at, isFolder);
    if (!rows) return notReady;
    const path = found?.path ?? rows[0]?.path;
    return path === undefined ? noFile : { path, isFolder, rows };
  }
  function target(asked: string): Target {
    const at = targetOf(asked);
    if ("yes" in at) throw new Refusal(at.code, at.says);
    return at;
  }
  function freeKey(tx: Tx, of: Parameters<typeof placeKey>[0]): Place["place"] {
    for (let nth = 0; ; nth++) { const key = placeKey(of, nth); if (tx.fate(places, key) === "unknown") return key; }
  }
  /** Changes what is set for a place, in both records if two came to one path, or sets it for the first time. */
  function put(tx: Tx, { path, isFolder, rows }: Target, change: Patch<typeof places>, first: Omit<Values<typeof places>, "path" | "note" | "locked" | "duty"> & { readonly locked?: boolean; readonly duty?: string }) {
    const scope = here.scope(path, isFolder), mine = scope === "private";
    for (const { row } of rows) tx.change(places, row.place, { ...change, ...(row.note && row.path !== path && scope !== "unknown" && row.$.private === mine && { path }) });
    if (rows.length) return;
    if (scope === "unknown") throw new Refusal("private", ensureFile.refuses!.private!);
    const note = isFolder ? null : tx.do(ensureFile, { path }).file;
    tx.create(places, { locked: false, duty: "", ...first, path, ...(note && { note }) }, { key: freeKey(tx, note ? { note } : { folder: path }), private: mine });
  }
  const mayAgents = (path: string) => here.reads.about(path)?.agents.may ?? true;
  /** Whether a lock or the word on agents would change nothing: then one of the two lines of a menu isn't offered. */
  function isSo({ path, rows }: Target, { locked, agents }: Input<typeof protectPlace>): boolean {
    return (locked == null || (locked ? !!here.reads.about(path)?.locked : !rows.some(one => one.row.locked)))
      && (agents == null || (agents === "above" ? !rows.some(one => one.row.agents) : mayAgents(path) === (agents === "may")));
  }

  context.hear(filesChanged, async ({ moved }, from) => {
    const folders = moved.filter(one => one.folder && one.origin.is !== "carrier");
    if (!folders.length || !here.all()?.some(one => !one.row.note && folders.some(move => isIn(one.path, move.from)))) return;
    /** Whom the rule keeps out has moved the folder only for himself: the others still have it where the rule is. */
    const moves = folders.filter(one => here.reads.may({ does: "move", path: one.from, into: parentOf(one.to) }, { person: context.me }).yes).map(({ from, to }) => ({ from, to }));
    if (moves.length) await context.work.run({ keys: ["access:carry"], lane: "now", from }, async turn => { for (const mine of context.workspace.kind === "solo" ? [true, false] : [false]) await turn.call(carryRules, { moves, private: mine }); });
  });

  /** Judged by what a change does, whichever operation makes it: a write, an undo or a choice between two values. */
  const may: MayChange<typeof places> = (change, by) => {
    const set = change.is === "create" ? change.set : change.before, isFolder = !set.note, path = here.all()?.find(one => one.row.place === change.key)?.path ?? set.path ?? "";
    const touched = change.is === "change" ? [change.field] : words.filter(word => { const value = set[word]; return Array.isArray(value) ? value.length : value; });
    const mayEdit = () => here.reads.may({ does: "edit", path }, by);
    if (!touched.length) return mayEdit();
    for (const word of touched) {
      let answer: May;
      if (word === "path" && !isFolder && change.is === "change" && change.new === path && !by.agent && here.sets(path, false, by).yes) continue;
      if (word === "priority" || !isFolder && word === "path") answer = mayEdit();
      else if (by.agent && word !== "edits" && word !== "owners" && word !== "editors" && word !== "duty") answer = notByAgents(path);
      else if (word === "path" && change.is === "change" && !by.restores) answer = here.reads.may({ does: "move", path, into: parentOf(String(change.new)) }, by);
      else answer = here.sets(path, isFolder, by);
      if (!answer.yes) return answer;
    }
    return yes;
  };

  return {
    may,
    /** What these operations can say before anything is written, so that nobody is offered what would be refused. */
    refuses({ operation, input, by, via }: Asked): No | null {
      if (operation === carryRules) return by.agent || via !== "automatic" ? byItself : null;
      if (typeof (input as { readonly path?: unknown } | undefined)?.path !== "string" || operation !== updateRule && operation !== deleteRule && operation !== protectPlace) return null;
      const at = targetOf((input as { readonly path: string }).path);
      if ("yes" in at) return at;
      const right = here.sets(at.path, at.isFolder, by);
      return !right.yes ? right : operation === protectPlace && isSo(at, input as Input<typeof protectPlace>) ? already : null;
    },
    operations: {
      updateRule(tx: Tx, { path, owners, edits, editors, duty }: Input<typeof updateRule>) {
        const people = (change: typeof owners) => change && { ...(change.add && { add: change.add }), ...(change.remove && { remove: change.remove }) }, inCharge = people(owners), chosen = people(editors);
        const change = { ...(inCharge && { owners: inCharge }), ...(chosen && { editors: chosen }), ...(edits && { edits: edits === "above" ? null : edits }), ...(duty != null && { duty }) };
        put(tx, target(path), change, { ...(owners?.add && { owners: owners.add }), ...(editors?.add && { editors: editors.add }), ...(edits && edits !== "above" && { edits }), ...(duty && { duty }) });
      },
      deleteRule(tx: Tx, { path }: Input<typeof deleteRule>) {
        const rows = target(path).rows.filter(hasRule);
        if (!rows.length) throw new Refusal("missing", deleteRule.refuses!.missing!);
        for (const { row } of rows) tx.change(places, row.place, { edits: null, duty: "", owners: { remove: row.owners }, editors: { remove: row.editors } });
      },
      protectPlace(tx: Tx, { path, locked, agents }: Input<typeof protectPlace>) {
        /** A word that only repeats the folder above would outlive a change up there. */
        const at = target(path), own = agents == null || agents === "above" || mayAgents(parentOf(at.path)) === (agents === "may") ? null : agents;
        put(tx, at, { ...(locked != null && { locked }), ...(agents != null && { agents: own }) }, { ...(locked && { locked }), ...(own && { agents: own }) });
      },
      setPriority(tx: Tx, { path, priority }: Input<typeof setPriority>) {
        const at = target(path), own = priority === "none" ? null : priority;
        if (at.isFolder || !/\.md$/i.test(at.path)) throw new Refusal("no-place", setPriority.refuses!["no-place"]!);
        put(tx, at, { priority: own }, { ...(own && { priority: own }) });
      },
      carryRules(tx: Tx, { moves, private: mine }: Input<typeof carryRules>) {
        const real = moves.filter(({ from, to }) => vault?.get(to)?.folder && (!vault.get(from) || moves.some(one => isSame(one.to, from))));
        let carried = 0;
        for (const { row } of here.all() ?? []) {
          const to = row.note ? null : carriedTo(row.path, real), hides = to !== null && !row.$.private && here.scope(to, true) !== "shared";
          if (to === null || !hides && row.$.private !== mine) continue;
          if (!hides) tx.change(places, row.place, { path: to });
          else if (mine) tx.create(places, { path: to, duty: "", locked: row.locked, agents: row.agents }, { key: freeKey(tx, { folder: to }), private: true });
          else if (context.workspace.kind === "solo") tx.change(places, row.place, { locked: false, agents: null });
          else continue;
          carried++;
        }
        return { carried };
      },
    },
  };
}

import { places, refusals, type About, type checkAccess, type listPlaces, type PlaceRow, type Touch } from "../../contracts/access.ts";
import { Refusal, type Context, type Eye, type Files, type Of } from "../../kernel/index.ts";
import { folderKey } from "../../shared/home.ts";
import { isSet, type Places } from "./places.ts";

const PAGE = 200;
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const byPath = (a: { readonly path: string }, b: { readonly path: string }) => { const one = folderKey(a.path), two = folderKey(b.path); return one < two ? -1 : one > two ? 1 : 0; };

export function readsOf(context: Context, here: Places, vault: Files | undefined) {
  /** An agent that is told about a private place has read something private. */
  function noteRead(eye: Eye, { path }: About) {
    const key = folderKey(path) + "/";
    for (const { row, path: at } of here.all() ?? []) if (row.$.private && key.startsWith(folderKey(at) + "/")) eye.get(places, row.place);
  }
  return {
    checkAccess({ path, does, into, person }: Of<typeof checkAccess.input>, eye: Eye) {
      const about = here.reads.about(path), deed = does ?? "edit";
      if (!about) { const why = here.all() ? "outside" : "not-ready"; throw new Refusal(why, refusals[why]); }
      noteRead(eye, about);
      const touch: Touch = deed === "move" || deed === "copy" ? { does: deed, path: about.path, into: into ?? parentOf(about.path) } : { does: deed, path: about.path };
      const answer = here.reads.may(touch, person != null && context.workspace.kind === "team" ? { person } : eye.by), why = answer.yes ? answer.reminds : answer;
      return { may: answer.yes, code: why?.code ?? null, says: why?.says ?? null, ask: why?.ask ?? [], about };
    },
    listPlaces({ under, after, sharedOnly }: Of<typeof listPlaces.input>, eye: Eye) {
      const located = here.all(), inside = under && folderKey(under) + "/";
      if (!located) throw new Refusal("not-ready", refusals["not-ready"]);
      const rows = located.filter(one => isSet(one.row) && (!sharedOnly || !one.row.$.private && here.scope(one.path, !one.row.note) === "shared") && (!inside || (folderKey(one.path) + "/").startsWith(inside)) && eye.get(places, one.row.place)).sort(byPath);
      const next = after ? rows.filter(one => byPath(one, { path: after }) > 0) : rows;
      return {
        rows: next.slice(0, PAGE).map(({ row, path }): PlaceRow => ({
          path, folder: !row.note, gone: !!vault && !vault.get(path), owners: row.owners, edits: row.edits, editors: row.editors, duty: row.duty,
          agents: row.agents, locked: row.locked, priority: row.priority, unconfirmed: here.waits(row),
        })),
        all: rows.length, enforced: here.enforced(),
      };
    },
  };
}

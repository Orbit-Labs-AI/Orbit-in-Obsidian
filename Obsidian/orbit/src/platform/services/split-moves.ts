import type { App, TFile } from "obsidian";
import { hearClipboard } from "./explorer-paste.ts";
import type { ChangedLinks, LinkHost, LostLink, MoveHost, NoteLinks } from "../../contracts/split-moves.ts";
import { applyLinkUpdates, linkMatchesTarget, rememberLinks, revertRepairedText, updateLinks, type LinkUpdate, type RememberedNote, type UpdateLinksResult } from "./link-guard.ts";

const note = (app: App, path: string): TFile | null => {
  const entry = app.vault.getAbstractFileByPath(path);
  return entry && "extension" in entry ? entry as TFile : null;
};

export function createMoveHost(app: App): MoveHost {
  const { vault } = app;
  return {
    clipboard: handler => hearClipboard(app, handler),
    async save(paths) {
      const wanted = new Set(paths), saves: Promise<void>[] = [];
      app.workspace.iterateAllLeaves(leaf => {
        const view = leaf.view as { file?: TFile; save?: () => Promise<void> };
        if (view.file && wanted.has(view.file.path) && view.save) saves.push(view.save());
      });
      await Promise.all(saves);
    },
    async make(folder) {
      if (await vault.adapter.exists(folder)) return false;
      await vault.createFolder(folder);
      return true;
    },
    async clear(folder) {
      const dir = vault.getFolderByPath(folder);
      if (!dir || dir.children.length) return false;
      const contents = await vault.adapter.list(folder);
      if (contents.files.length || contents.folders.length) return false;
      await vault.trash(dir, false);
      return true;
    },
    async copy(from, to) {
      const file = note(app, from);
      if (!file || await vault.adapter.exists(to) || file.path !== from) return false;
      await vault.copy(file, to);
      return true;
    },
  };
}

export function createLinkHost(app: App): LinkHost {
  return {
    linkers(paths) {
      const targets = new Set(paths);
      return Object.entries(app.metadataCache.resolvedLinks).flatMap(([path, links]) =>
        Object.keys(links).some(link => targets.has(link)) ? [path] : []);
    },
    async remember(paths) {
      const saved: NoteLinks[] = [];
      for (const { path, links } of await rememberLinks(app, paths)) {
        saved.push({ path, links: links.map(l => ({
          n: l.n, target: l.target, reference: l.reference,
          ...(l.card && { card: l.card }), ...(l.fileCard && { fileCard: true }),
        })) });
      }
      return saved;
    },
    repaired(remembered, moved, path, text) {
      return revertRepairedText(app, moved, remembered, path, text);
    },
    async settle(remembered, moved, restore, signal) {
      const changed: ChangedLinks[] = [], lost: LostLink[] = [];
      const collect = (result: UpdateLinksResult) => {
        for (const item of result.changed) changed.push({
          note: item.path, links: item.links.map(l => ({
            before: l.before, after: l.after, ...(l.card && { card: l.card }), ...(l.key && { key: l.key }),
          })),
        });
        for (const item of result.unrepaired) lost.push({ note: item.path, raw: item.original, leads: "" });
        for (const item of result.failed) if (!lost.some(l => l.note === item.path)) lost.push({ note: item.path, raw: "", leads: "" });
      };
      const mapPath = (p: string) => {
        const from = moved.find(m => p === m.from || m.folder && p.startsWith(m.from + "/"));
        return from ? from.to + p.slice(from.from.length) : p;
      };
      const reverse = new Map(restore.map(r => [r.note, r.links]));
      const exact = new Map<string, LinkUpdate[]>(), follow: RememberedNote[] = [];
      for (const entry of remembered) {
        const prior = reverse.get(entry.path);
        if (!prior?.length) { follow.push(entry); continue; }
        const path = mapPath(entry.path), noteMoved = path !== entry.path;
        const remaining = [...prior], edits: LinkUpdate[] = [];
        const links = entry.links.filter(link => {
          const nextTarget = mapPath(link.target), targetMoved = nextTarget !== link.target;
          if (!noteMoved && !targetMoved) return false;
          const key = "key" in link.reference ? link.reference.key : undefined;
          const i = remaining.findIndex(l => l.card === link.card && l.key === key && l.after === link.reference.original);
          if (i < 0) return true;
          const saved = remaining[i]!;
          if (!linkMatchesTarget(app, path, saved.before, nextTarget, Boolean(link.fileCard))) return true;
          remaining.splice(i, 1);
          edits.push({ ...link, change: saved.before });
          return false;
        });
        if (edits.length) exact.set(path, edits);
        if (links.length) follow.push({ path: entry.path, links });
      }
      if (exact.size) collect(await applyLinkUpdates(app, exact, { signal, notify: false, throwOnFail: false }));
      if (follow.length) collect(await updateLinks(app, moved, { remembered: follow, signal, notify: false }));
      return { changed, lost };
    },
  };
}

import {
  listHost, panes, revealFile, scopePane, settingLayout, settingMemberFolders, toggleKindVisibility, togglePane,
  type ListHost, type PaneId, type SplitHostAdapter,
} from "../../contracts/split.ts";
import { identityChanged, members, type Members } from "../../contracts/identity.ts";
import { filesChanged, type Files, type Of, type Speaker } from "../../kernel/index.ts";
import { parentOf } from "../../shared/paths.ts";
import type { SplitEngine } from "./engine.ts";
import { visibilityOf } from "./hidden.ts";

const MEMBER_MARKER = "orbit-member-folder.json";
const DEFAULT_MEMBER_ROOT = "团队";

export function memberLoginFromFolderName(name: string): string | null {
  const match = /\(\s*@([^)\s/]+)\s*\)/.exec(name);
  return match ? match[1]!.toLowerCase() : null;
}

function normLogin(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const clean = raw.trim().replace(/^@/, "").toLowerCase();
  return clean || null;
}

function topSegment(path: string): string {
  const slash = path.indexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

export async function discoverMemberFolders(
  files: Files | undefined,
  login: string | null,
  explicitFolder?: string,
): Promise<{ readonly root: string | null; readonly own: readonly string[]; readonly others: readonly string[] }> {
  if (!files) {
    return {
      root: explicitFolder ? parentOf(explicitFolder) || null : null,
      own: explicitFolder ? [explicitFolder] : [],
      others: [],
    };
  }
  const root = explicitFolder ? parentOf(explicitFolder) || DEFAULT_MEMBER_ROOT : DEFAULT_MEMBER_ROOT;
  if (!files.get(root)?.folder) {
    return { root: null, own: explicitFolder ? [explicitFolder] : [], others: [] };
  }
  const me = normLogin(login);
  const owned = new Map<string, string[]>();
  const prefix = root + "/";
  const folders = [...files.all()].filter(info => info.folder && info.path.startsWith(prefix));
  const byParent = new Map<string, string[]>();
  for (const info of folders) {
    const dir = parentOf(info.path);
    const list = byParent.get(dir);
    if (list) list.push(info.path);
    else byParent.set(dir, [info.path]);
  }
  const queue = [root];
  while (queue.length) {
    const current = queue.shift()!;
    for (const folderPath of byParent.get(current) ?? []) {
      const markerPath = `${folderPath}/${MEMBER_MARKER}`;
      let owner: string | null = null;
      if (files.get(markerPath) && !files.get(markerPath)!.folder) {
        try {
          const parsed = JSON.parse(await files.read(markerPath)) as { login?: unknown };
          owner = normLogin(parsed?.login);
        } catch {
          owner = null;
        }
      }
      if (!owner) {
        const name = folderPath.slice(folderPath.lastIndexOf("/") + 1);
        owner = memberLoginFromFolderName(name);
      }
      if (owner) {
        const list = owned.get(owner);
        if (list) list.push(folderPath);
        else owned.set(owner, [folderPath]);
      } else {
        queue.push(folderPath);
      }
    }
  }
  const ownSet = new Set<string>(me ? (owned.get(me) ?? []) : []);
  if (explicitFolder && files.get(explicitFolder)?.folder) ownSet.add(explicitFolder);
  const own = [...ownSet].sort();
  const others: string[] = [];
  for (const [owner, paths] of owned) {
    if (me && owner === me) continue;
    for (const path of paths) if (!ownSet.has(path)) others.push(path);
  }
  others.sort();
  return { root, own, others };
}

export async function revealInPane(
  engine: SplitEngine,
  caller: Speaker,
  host: SplitHostAdapter | undefined,
  lists: ListHost | undefined,
  flush: (() => Promise<void>) | undefined,
  rawPath: string,
): Promise<Of<typeof revealFile.output>> {
  const path = rawPath.replace(/^\/+|\/+$/g, "");
  if (!path) return { pane: null, why: "missing" };
  const entry = engine.files?.get(path);
  if (engine.files && !entry) return { pane: null, why: "missing" };
  const folder = Boolean(entry?.folder);

  engine.syncClassifier(engine.context);
  const resolved = engine.resolve(engine.context);
  const vis = engine.visibility(engine.context, resolved);
  const section = engine.classifier.sectionOf(path, folder);
  const kind = folder ? null : engine.classifier.kindOf(path);
  const paneId = resolved.paneFor(path, section, folder);
  const state = visibilityOf(path, folder, section, kind, paneId, vis);

  if (!state.visible) {
    if (state.hiddenBy === "extension") return { pane: null, why: "extension" };
    if (state.hiddenBy === "records-off") return { pane: null, why: "records" };
    if (state.hiddenBy === "dot-protected" || state.hiddenBy === "dot-off" || state.hiddenBy === "dot-rule") {
      return { pane: null, why: "hidden" };
    }
    if (state.hiddenBy === "collapsed-kind" && kind) {
      await caller.call(toggleKindVisibility, {
        kind,
        pane: paneId,
        ...(parentOf(path) ? { folder: parentOf(path) } : {}),
        visible: true,
      });
    }
  }

  const layout = engine.readDeviceState(engine.context);
  if (layout.collapsed[paneId]) {
    await caller.call(togglePane, { pane: paneId, collapsed: false });
  }

  const scope = layout.scope[paneId] ?? null;
  if (scope !== null && path !== scope && !path.startsWith(scope + "/")) {
    const top = folder && !path.includes("/") ? path : topSegment(path);
    const pane = resolved.visible.find(p => p.id === paneId);
    const hasTop = top && (pane?.section !== "agent" || pane.folders.some(f => f.path.toLowerCase() === top.toLowerCase()));
    await caller.call(scopePane, { pane: paneId, folder: hasTop ? top : null });
  }

  await host?.showExplorer?.();
  await flush?.();
  lists?.select(paneId, [path]);
  return { pane: paneId, why: null };
}

export function watchFinding(
  engine: SplitEngine,
  host: SplitHostAdapter | undefined,
  actions: { readonly actor: Speaker; report(error: unknown): void } | undefined,
): { readonly currentMemberFolder: () => string | undefined } {
  const { context } = engine;
  const lists = context.has(listHost) ? context.use(listHost) : undefined;
  let discovered: string | undefined;
  let directory: Members | undefined;
  const assignedFolder = () => directory?.folder(context.me, "own");
  let generation = 0;

  if (lists && actions) {
    context.defer(lists.watchReveal(async path => {
      const layout = engine.readDeviceState(context);
      if (layout.unified || context.setting(settingLayout) === "single") return false;
      try {
        const { out } = await actions.actor.call(revealFile, { path });
        return out.pane !== null;
      } catch (error) {
        if (!context.signal.aborted) actions.report(error);
        return false;
      }
    }));
  }

  const applyMemberFolders = () => {
    generation++;
    if (context.workspace.kind !== "team" || !context.setting(settingMemberFolders)) return;
    context.work.once("member-folders", "idle", async () => {
      const turn = generation;
      if (context.signal.aborted || !context.setting(settingMemberFolders)) return;
      const layout = engine.readDeviceState(context);
      if (layout.unified || context.setting(settingLayout) === "single") return;
      const assigned = assignedFolder();
      const found = assigned && directory
        ? { own: [assigned], others: directory.list().flatMap(person => {
            const folder = directory?.folder(person.key, "own");
            return folder && folder !== assigned ? [folder] : [];
          }) }
        : await discoverMemberFolders(engine.files, context.me.replace(/^gh-/, ""), host?.currentMemberFolder);
      if (context.signal.aborted || generation !== turn) return;
      discovered = assigned ? undefined : found.own[0];
      if (!lists || (!found.own.length && !found.others.length)) return;
      engine.syncClassifier(context);
      const resolved = engine.resolve(context);
      const ownerOf = (path: string): PaneId => resolved.paneFor(path, engine.classifier.sectionOf(path, true), true);
      for (const other of found.others) {
        const pane = ownerOf(other);
        if (pane !== resolved.agentPaneId) lists.unfold(pane, other, false);
      }
      for (const own of found.own) {
        const pane = ownerOf(own);
        if (pane !== resolved.agentPaneId) lists.unfold(pane, own, true);
      }
    });
  };

  if (context.workspace.kind === "team") {
    context.defer(context.items(members, ([item]) => { directory = item?.code; applyMemberFolders(); }));
    context.hear(identityChanged, applyMemberFolders);
    if (lists?.watchMount) context.defer(lists.watchMount(applyMemberFolders));
    context.defer(context.settings([settingMemberFolders, settingLayout], applyMemberFolders));
    context.defer(context.live(panes, {}, () => applyMemberFolders()));
    context.hear(filesChanged, change => {
      if (change.files.some(f => Boolean(engine.files?.get(f.path)?.folder) || f.is === "deleted" || f.path.endsWith(`/${MEMBER_MARKER}`))) applyMemberFolders();
    });
    applyMemberFolders();
  }

  return {
    currentMemberFolder: () => assignedFolder() ?? discovered ?? host?.currentMemberFolder,
  };
}

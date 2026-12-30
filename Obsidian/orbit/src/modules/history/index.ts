import type { VersionsNeed } from "../../contracts/anchor.ts";
import type { ManagedNotes } from "../../contracts/docmodel.ts";
import { fileRegister, registerChanged, type FileRegister } from "../../contracts/document.ts";
import {
  historyModule, historyView, looks, noteVersions, type SourceId,
} from "../../contracts/history.ts";
import { pageChanged } from "../../contracts/services.ts";
import { syncChanged } from "../../contracts/sync.ts";
import { filesChanged, implement } from "../../kernel/index.ts";
import { watchPoint } from "../../shared/points.ts";
import { screens, toast } from "../../ui/index.ts";
import { createRestoreHandler } from "./restore.ts";
import { TextCache } from "./texts.ts";
import { NoteResolver } from "./resolver.ts";
import { HistoryTimeline } from "./timeline.ts";
import { createHistoryView } from "./view.ts";

function sameMarks(
  a: readonly { readonly source: SourceId; readonly mark: string }[],
  b: readonly { readonly source: SourceId; readonly mark: string }[],
): boolean {
  return a.length === b.length && a.every((entry, idx) => entry.source === b[idx]!.source && entry.mark === b[idx]!.mark);
}

export default implement(historyModule, context => {
  let managed: ManagedNotes | undefined;
  let register: FileRegister | undefined;

  const registerWatch = watchPoint(context, fileRegister, code => {
    register = code;
  });

  const texts = new TextCache();
  const resolver = new NoteResolver(context, () => register);
  const saveWaiters = new Map<string, Set<() => void>>();
  const arrivalListeners = new Set<() => void>();
  let offSourceArrival: (() => void) | undefined;

  const wakePath = (path: string) => {
    const set = saveWaiters.get(path);
    if (!set) return;
    for (const wake of [...set]) wake();
  };

  const notifyArrival = () => {
    for (const listener of [...arrivalListeners]) {
      try { listener(); } catch {}
    }
  };

  const syncSourceArrival = () => {
    if (arrivalListeners.size > 0 && !offSourceArrival && context.has(noteVersions)) {
      offSourceArrival = context.use(noteVersions).onArrival?.(notifyArrival);
    } else if (arrivalListeners.size === 0 && offSourceArrival) {
      offSourceArrival();
      offSourceArrival = undefined;
    }
  };

  context.hear(filesChanged, ({ files: changed, moved }) => {
    for (const move of moved) {
      resolver.recordMove(move.from, move.to, move.folder);
      wakePath(move.from);
      wakePath(move.to);
    }
    for (const entry of changed) wakePath(entry.path);
    if (changed.length > 0 || moved.length > 0) notifyArrival();
  });

  context.hear(pageChanged, change => {
    if (change.saved) wakePath(change.path);
  });

  context.hear(syncChanged, () => {
    notifyArrival();
  });

  context.hear(registerChanged, () => {
    notifyArrival();
  });

  const timeline = new HistoryTimeline({
    context,
    resolver,
    texts,
  });

  const runRestore = createRestoreHandler({
    context,
    resolver,
    timeline,
    getManagedNotes: () => managed,
    getRegister: () => register,
    watchSaved(path, wake) {
      let set = saveWaiters.get(path);
      if (!set) {
        set = new Set();
        saveWaiters.set(path, set);
      }
      set.add(wake);
      return () => {
        set?.delete(wake);
        if (set?.size === 0) saveWaiters.delete(path);
      };
    },
  });

  const versionProvider: VersionsNeed = {
    async getVersions(wanted, signal) {
      await registerWatch.ready;
      return timeline.getVersionsForAnchor(wanted, signal);
    },
    onArrival(tell) {
      arrivalListeners.add(tell);
      syncSourceArrival();
      return () => {
        arrivalListeners.delete(tell);
        syncSourceArrival();
      };
    },
  };

  context.defer(() => {
    registerWatch.dispose();
    offSourceArrival?.();
    offSourceArrival = undefined;
    arrivalListeners.clear();
    for (const set of [...saveWaiters.values()]) {
      for (const wake of [...set]) wake();
    }
    saveWaiters.clear();
    texts.clear();
  });

  return {
    operations: {
      async listVersions(input, eye) {
        const sources = context.use(noteVersions).sources;
        await registerWatch.ready;
        return timeline.list(input, eye, eye.signal, sources);
      },
      async getVersion(input, eye) {
        const sources = context.use(noteVersions).sources;
        await registerWatch.ready;
        return timeline.getVersion(input, eye, eye.signal, sources);
      },
      async getVersions({ requests }, eye) {
        const sources = context.use(noteVersions).sources;
        await registerWatch.ready;
        return { answers: await timeline.getVersions(requests, eye, eye.signal, sources) };
      },
      async getAuthors(input, eye) {
        const sources = context.use(noteVersions).sources;
        await registerWatch.ready;
        return timeline.getAuthors(input, eye, eye.signal, sources);
      },
      restoreVersion: {
        async run(input, turn) {
          await registerWatch.ready;
          return runRestore(input, turn);
        },
      },
      keepLook(tx, { path, marks }) {
        const key = resolver.lookKeyFor(path, tx.visible);
        const existing = tx.get(looks, key);
        const merged = new Map<SourceId, string>();
        for (const item of existing?.marks ?? []) merged.set(item.source, item.mark);
        for (const item of marks) merged.set(item.source, item.mark);
        const nextMarks = [...merged.entries()].map(([source, mark]) => ({ source, mark }));
        if (existing) {
          if (!sameMarks(existing.marks, nextMarks)) tx.change(looks, key, { marks: nextMarks });
        } else {
          tx.create(looks, { marks: nextMarks }, { key });
        }
      },
      async openHistory({ path, version }, eye) {
        await registerWatch.ready;
        const resolved = resolver.resolve(path, eye);
        const ui = context.use(screens);
        const input = version === undefined ? { path: resolved.path } : { path: resolved.path, version };
        const open = () => ui.open(historyView, input);
        if (!eye.by.agent) {
          await open();
          return { shown: "here" as const };
        }
        toast(ui.here, {
          key: "history.open:" + resolved.path,
          text: ["Agent 想给你看看这篇笔记的修改记录", "Your agent wants to show you the history of this note"],
          action: { label: ["查看修改记录", "Show history"], onPress: open },
          lasting: true,
          arrives: true,
        });
        return { shown: "offered" as const };
      },
    },
    gives: {
      "history.note": createHistoryView({
        notes: () => (context.has(screens) ? context.use(screens).notes : undefined),
        fileKeys: (path, stay) => register?.keysOf(path, stay) ?? [],
      }),
      "history.notes": notes => {
        managed = notes;
      },
      "history.versions": versionProvider,
    },
  };
});

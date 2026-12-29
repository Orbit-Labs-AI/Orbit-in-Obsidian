import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { App, EventRef } from "obsidian";
import { createObsidianIgnores } from "../../../src/platform/services/ignores.ts";

function fakeObsidianApp(options: {
  filters?: string[];
  hasIgnoreFn?: boolean;
  throwsOnIgnore?: boolean;
} = {}) {
  let filters = [...(options.filters ?? [])];
  const handlers = new Map<EventRef, (key?: string) => void>();
  let nextRef = 0;

  const vault = {
    getConfig(key: string) {
      return key === "userIgnoreFilters" ? filters : undefined;
    },
    on(name: string, fn: (key?: string) => void): EventRef {
      const ref = { id: ++nextRef, name } as unknown as EventRef;
      handlers.set(ref, fn);
      return ref;
    },
    offref(ref: EventRef) {
      handlers.delete(ref);
    },
  };

  const metadataCache = options.hasIgnoreFn === false
    ? {}
    : {
        isUserIgnored(path: string): boolean {
          if (options.throwsOnIgnore) throw new Error("cache broken");
          return filters.some(rule => path.startsWith(rule));
        },
      };

  return {
    app: { vault, metadataCache } as unknown as App,
    setFilters(next: string[], emitKey: string | undefined = "userIgnoreFilters") {
      filters = [...next];
      for (const fn of [...handlers.values()]) fn(emitKey);
    },
    emitConfig(key?: string) {
      for (const fn of [...handlers.values()]) fn(key);
    },
    get refCount() {
      return handlers.size;
    },
  };
}

test("createObsidianIgnores forwards isUserIgnored and notifies watchers only when userIgnoreFilters changes", { tags: ["document.scan-scope"] }, () => {
  const host = fakeObsidianApp({ filters: ["Ignored/"] });
  const stop = new AbortController();
  const svc = createObsidianIgnores(host.app, stop.signal);

  strictEqual(svc.ignored("Ignored/A.md"), true);
  strictEqual(svc.ignored("Notes/A.md"), false);

  let changes = 0;
  const unwatch = svc.watch(() => { changes++; });
  strictEqual(host.refCount, 1);

  host.emitConfig("baseFontSize");
  strictEqual(changes, 0);

  host.emitConfig(undefined);
  strictEqual(changes, 0);

  host.setFilters(["Ignored/", "Scratch/"], "userIgnoreFilters");
  strictEqual(changes, 1);
  strictEqual(svc.ignored("Scratch/B.md"), true);

  host.setFilters(["Scratch/"], undefined);
  strictEqual(changes, 2);
  strictEqual(svc.ignored("Ignored/A.md"), false);

  unwatch();
  strictEqual(host.refCount, 0);
  host.setFilters(["All/"], "userIgnoreFilters");
  strictEqual(changes, 2);
});

test("createObsidianIgnores fails closed if Obsidian lacks or throws in isUserIgnored and detaches on abort", { tags: ["document.scan-scope"] }, () => {
  const missing = fakeObsidianApp({ hasIgnoreFn: false });
  const stop = new AbortController();
  const svcMissing = createObsidianIgnores(missing.app, stop.signal);
  strictEqual(svcMissing.ignored("Notes/A.md"), true);

  const broken = fakeObsidianApp({ throwsOnIgnore: true });
  const svcBroken = createObsidianIgnores(broken.app, stop.signal);
  strictEqual(svcBroken.ignored("Notes/A.md"), true);

  svcMissing.watch(() => {});
  strictEqual(missing.refCount, 1);
  stop.abort();
  strictEqual(missing.refCount, 0);
});

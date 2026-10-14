import { CONTRACT, createHistory, historyPath } from "../shared/history.mjs";

// Stored in Pi session files since the first release: keep it, so earlier
// records still render, import and serve as cache entries.
export const ENTRY_TYPE = "prompt-translation";

// Only reuse entries on the active branch, not abandoned session state.
export function sessionHistory(ctx, stores) {
  const path = ctx.sessionManager.getSessionFile() ? historyPath() : undefined;
  const id = path || ctx.sessionManager.getSessionId();
  let store = stores.get(id);
  if (!store) stores.set(id, store = createHistory(path));
  return {
    get(text) {
      const branch = ctx.sessionManager.getBranch?.() || [];
      const entry = branch.findLast((e) => e.type === "custom" && e.customType === ENTRY_TYPE &&
        e.data?.status === "translated" && e.data.original === text && e.data.translated &&
        (!e.data.contract || e.data.contract === CONTRACT));
      return entry ? entry.data : store.get(text);
    },
    put: store.put,
  };
}

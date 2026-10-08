import { CONTRACT, createHistory, historyPath } from "../shared/history.mjs";

// Only reuse entries on the active branch, not abandoned session state.
export function sessionHistory(ctx, stores) {
  const path = ctx.sessionManager.getSessionFile() ? historyPath() : undefined;
  const id = path || ctx.sessionManager.getSessionId();
  let store = stores.get(id);
  if (!store) stores.set(id, store = createHistory(path));
  return {
    get(text) {
      const branch = ctx.sessionManager.getBranch?.() || [];
      for (let i = branch.length - 1; i >= 0; i--) {
        const e = branch[i];
        if (e.type === "custom" && e.customType === "prompt-translation" && // ENTRY_TYPE in input.mjs
          e.data?.status === "translated" && e.data.original === text && e.data.translated &&
          (!e.data.contract || e.data.contract === CONTRACT)) return e.data;
      }
      return store.get(text);
    },
    put: store.put,
  };
}

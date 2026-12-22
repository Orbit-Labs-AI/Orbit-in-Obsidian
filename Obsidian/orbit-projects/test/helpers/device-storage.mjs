export const OBSIDIAN_SECRET_ID = /^[a-z0-9-]+$/;
export const OBSIDIAN_SECRET_ID_MAX_LENGTH = 64;

export function obsidianSecretStorage(secrets = new Map(), { withDelete = true } = {}) {
  const valid = id => typeof id === "string" && OBSIDIAN_SECRET_ID.test(id) && id.length <= OBSIDIAN_SECRET_ID_MAX_LENGTH;
  const storage = {
    getSecret: id => (secrets.has(id) ? secrets.get(id) : null),
    setSecret: (id, val) => {
      if (!valid(id)) throw new Error("The secret ID is invalid.");
      secrets.set(id, String(val));
    },
    listSecrets: () => [...secrets.keys()],
  };
  if (withDelete) storage.deleteSecret = id => secrets.delete(id);
  return storage;
}

export function recordAdapterWrites(app) {
  const writes = [];
  const adapter = app.vault.adapter;
  for (const method of ["write", "append", "remove", "mkdir"]) {
    const original = adapter[method];
    if (typeof original !== "function") continue;
    adapter[method] = async (path, ...rest) => { writes.push({ method, path }); return original.call(adapter, path, ...rest); };
  }
  for (const method of ["create", "modify", "append", "createFolder"]) {
    const original = app.vault[method];
    if (typeof original !== "function") continue;
    app.vault[method] = async (target, ...rest) => { writes.push({ method: `vault.${method}`, path: typeof target === "string" ? target : target?.path }); return original.call(app.vault, target, ...rest); };
  }
  return writes;
}

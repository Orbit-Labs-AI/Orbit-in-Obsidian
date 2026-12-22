export function createCapabilitiesFake() {
  const entries = new Map();
  let owner;
  const orbit = Object.freeze({
    get mode() { return owner?.mode ?? "standalone"; },
    get capabilities() { return Object.freeze(Object.fromEntries([...entries].map(([name, entry]) => [name, entry.value]))); },
    capability: name => entries.get(name)?.value ?? null,
    ownerOf: name => entries.get(name)?.id ?? "",
    has: name => entries.has(name),
    list: () => Object.freeze([...entries.keys()]),
    isCollab: () => orbit.mode === "collab",
    isStandalone: () => orbit.mode === "standalone",
    isPersonal: () => orbit.mode === "personal",
  });
  function register({ mode, providerId: id, capabilities = {} }) {
    if (!id || (mode && owner && owner.id !== id && owner.mode !== mode)) throw new Error("Invalid mode owner");
    const additions = Object.entries(capabilities).filter(([, value]) => value != null);
    if (additions.some(([name]) => entries.has(name) && entries.get(name).id !== id)) throw new Error("Capability already owned");
    const claim = { id, mode };
    if (mode) owner = claim;
    for (const [name, value] of additions) {
      const plain = typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
      entries.set(name, { id, claim, value: plain ? Object.freeze({ ...value }) : value });
    }
    return () => {
      if (owner === claim) owner = null;
      for (const [key, entry] of entries) if (entry.claim === claim) entries.delete(key);
    };
  }
  return { orbit, register };
}

export function createJournalFake({ actor = null } = {}) {
  const members = new Map();
  return {
    get: (kind, id) => kind === "member" ? members.get(id) ?? null : null,
    list: kind => Object.freeze(kind === "member" ? [...members.values()] : []),
    async refresh({ paths = [] } = {}) {
      if (!Array.isArray(paths) || paths.some(path => typeof path !== "string")) throw new Error("Invalid refresh");
    },
    async mutate(kind, id, patch) {
      if (!actor || actor !== id || kind !== "member" || typeof patch?.label !== "string") throw new Error("Only the current member label is supported");
      const entry = Object.freeze({ kind, id, values: Object.freeze({ label: patch.label }), conflicts: Object.freeze({}) });
      members.set(id, entry);
      return entry;
    },
  };
}

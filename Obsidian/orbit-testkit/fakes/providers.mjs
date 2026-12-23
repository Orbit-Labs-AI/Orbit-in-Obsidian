import { createJournalFake } from "./shared.mjs";

const commentsMethods = "start dispose sourceFor location documents refresh query capture revision add edit resolve reattach react reactions open canWrite archived mutate sourcesReady".split(" ");

export function createIdentityFake({ actor = null, admins = [], journal = createJournalFake({ actor }) } = {}) {
  let registration;
  return Object.freeze({
    version: 1,
    getActor: () => actor,
    isAdmin: (name = actor) => Boolean(name && admins.includes(name)),
    membersReady: () => Boolean(actor),
    list: kind => journal.list(kind),
    get: (kind, id) => journal.get(kind, id),
    registerCommentsProvider(factory) {
      const provider = factory();
      if (provider?.version !== 1 || commentsMethods.some(key => typeof provider[key] !== "function")) throw new Error("Incompatible comments provider");
      if (registration && registration.provider !== provider) registration.provider.dispose();
      const current = registration = { provider };
      provider.start();
      return () => {
        if (registration !== current) return;
        registration = null;
        provider.dispose();
      };
    },
  });
}

export function createSyncFake() {
  const unavailable = async () => { throw new Error("No sync engine"); };
  return Object.freeze({
    version: 1,
    conflicts: () => [],
    presence: () => [],
    teamSettings: () => ({ managed: false, editable: true, maintainers: [], local: [] }),
    status: () => ({ conflicts: 0 }),
    pause: unavailable, resume: unavailable, syncNow: unavailable,
    async request() { throw Object.assign(new Error("Unknown operation"), { code: "UNKNOWN_OPERATION" }); },
  });
}

export function createNotifyFake() {
  const subscriptions = new Map();
  const withdraw = id => {
    const release = subscriptions.get(id);
    if (!subscriptions.delete(id)) return false;
    release();
    return true;
  };
  return Object.freeze({
    version: 1, heldPaths: () => [], withdraw,
    provide(id, provider) {
      if (!/^[a-z0-9][a-z0-9._:-]{0,63}$/.test(id) || typeof provider?.list !== "function") throw new TypeError("Invalid provider");
      withdraw(id);
      const off = provider.onChange?.(() => {});
      const release = () => off?.();
      subscriptions.set(id, release);
      return () => { if (subscriptions.get(id) === release) withdraw(id); };
    },
  });
}

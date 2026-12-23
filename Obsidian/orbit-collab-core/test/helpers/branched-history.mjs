import { createHash } from "node:crypto";

const MINUTE = 60000, blobOf = text => createHash("sha1").update(text).digest("hex");

export function createBranchedHistory() {
  const commits = new Map(), brought = new Set();
  const pastOf = (sha, past = new Set()) => { if (sha && !past.has(sha)) { past.add(sha); commits.get(sha).parents.forEach(parent => pastOf(parent, past)); } return past; };
  const between = (base, head) => { const known = pastOf(base), past = pastOf(head); return [...commits.values()].filter(({ sha }) => past.has(sha) && !known.has(sha)); };
  const self = {
    head: null,
    git: {
      available: async () => true, head: async () => self.head, isAncestor: async (sha, head) => pastOf(head).has(sha), upstream: async () => null, blobs: async () => new Map(), dispose() {},
      changes: async (base, head) => between(base, head).filter(({ parents }) => parents.length < 2),
      graph: async (base, head) => between(base, head).map(({ sha, parents }) => [sha, parents]).reverse(),
    },
    commit(changes, { number = commits.size + 1, parents = self.head ? [self.head] : [], login = "alice", minute = 0 } = {}) {
      const sha = String(number).padStart(40, "0");
      commits.set(sha, {
        sha, parents, login, email: "", at: Date.now() + minute * MINUTE,
        changes: changes.map(([status, path, text, from = path]) => ({ status, path, oldPath: status === "A" ? "" : from, oldBlob: status === "A" ? "" : blobOf(text), newBlob: status === "D" ? "" : blobOf(text) })),
      });
      return sha;
    },
    add(changes, options) { return (self.head = self.commit(changes, options)); },
    bring(device, { changes = [], ...options } = {}) {
      const events = device.paths("Collaboration/").filter(path => /\/events\/.*\.json$/.test(path) && !brought.has(path));
      events.forEach(path => brought.add(path));
      return self.add([...changes, ...events.map(path => ["A", path, path])], options);
    },
  };
  return self;
}

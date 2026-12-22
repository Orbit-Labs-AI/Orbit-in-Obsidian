import { MINUTE } from "./review-team.mjs";

export function recordedHistory(team) {
  const commits = [], after = sha => commits.findIndex(commit => commit.sha === sha) + 1;
  const git = {
    available: async () => true, head: async () => commits.at(-1)?.sha ?? null, isAncestor: async () => true, upstream: async () => null, blobs: async () => new Map(), dispose() {},
    changes: async (from, to) => commits.slice(from ? after(from) : 0, after(to)),
  };
  return {
    follow(device) {
      const { DocumentLifecycle } = device.load("orbit-collab-core/document-lifecycle.js");
      device.moves.git = git;
      const lifecycle = new DocumentLifecycle({ app: device.app, moves: device.moves });
      device.plugin.api.documentLifecycle = { status: path => lifecycle.status(path), history: path => lifecycle.history(path) };
    },
    async commit(...changes) {
      commits.push({
        sha: String(commits.length + 1).padStart(40, "0"), login: "alice", email: "", at: Math.floor(team.clock.now() / 1000) * 1000,
        changes: changes.map(([status, path, to = path]) => ({ status, path: status === "D" ? "" : to, oldPath: status === "A" ? "" : path, oldBlob: "", newBlob: "" })),
      });
      await team.sync();
      for (const device of team.devices) { await team.settle(device.moves.refresh()); await device.refresh(); }
      await team.pass(MINUTE);
    },
  };
}

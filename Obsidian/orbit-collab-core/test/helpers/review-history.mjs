import { createHash } from "node:crypto";
import { MINUTE } from "./review-team.mjs";

const blobOf = text => (text === undefined ? "" : createHash("sha1").update(text).digest("hex"));

export function recordedHistory(team) {
  const commits = [], after = sha => commits.findIndex(commit => commit.sha === sha) + 1;
  let tree = new Map();
  const git = {
    available: async () => true, head: async () => commits.at(-1)?.sha ?? null, isAncestor: async () => true, upstream: async () => null, blobs: async () => new Map(), dispose() {},
    changes: async (from, to) => commits.slice(from ? after(from) : 0, after(to)),
  };
  const read = async device => { await team.settle(device.moves.refresh()); await device.refresh(); };
  for (const device of team.devices) device.moves.git = git;
  return {
    async follow(device) { device.moves.git = git; await read(device); },
    async commit(...changes) {
      await team.sync();
      const next = new Map(team.shared);
      commits.push({
        sha: String(commits.length + 1).padStart(40, "0"), login: "alice", email: "", at: Math.floor(team.clock.now() / 1000) * 1000,
        changes: changes.map(([status, path, to = path]) => ({
          status, path: status === "D" ? "" : to, oldPath: status === "A" ? "" : path, oldBlob: status === "A" ? "" : blobOf(tree.get(path)), newBlob: status === "D" ? "" : blobOf(next.get(to)),
        })),
      });
      tree = next;
      for (const device of team.devices) await read(device);
      await team.pass(MINUTE);
    },
  };
}

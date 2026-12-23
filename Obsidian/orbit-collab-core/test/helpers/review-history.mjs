import { createHash } from "node:crypto";
import { MINUTE } from "./review-team.mjs";

const blobOf = text => (text === undefined ? "" : createHash("sha1").update(text).digest("hex"));

export function recordedHistory(team) {
  const commits = [], trees = [], after = sha => commits.findIndex(commit => commit.sha === sha) + 1;
  let tree = new Map();
  const textAt = spec => { const [, sha, parent, path] = /^([0-9a-f]{40})(\^?):(.+)$/.exec(spec) || []; return sha && trees[after(sha) - 1 - (parent ? 1 : 0)]?.get(path); };
  const git = {
    available: async () => true, head: async () => commits.at(-1)?.sha ?? null, isAncestor: async () => true, upstream: async () => null, dispose() {},
    blobs: async specs => new Map(specs.flatMap(spec => { const text = textAt(spec); return text === undefined ? [] : [[spec, { text, present: true }]]; })),
    changes: async (from, to) => commits.slice(from ? after(from) : 0, after(to)),
  };
  const read = async device => { await team.settle(device.moves.refresh()); await device.refresh(); };
  for (const device of team.devices) device.moves.git = git;
  const commitAs = async (login, ...changes) => {
    await team.sync();
    const next = new Map(team.shared), records = [...next.keys()].filter(path => /^Collaboration\/.*\.json$/.test(path) && !tree.has(path)).map(path => ["A", path]);
    commits.push({
      sha: String(commits.length + 1).padStart(40, "0"), login, email: "", at: Math.floor(team.clock.now() / 1000) * 1000,
      changes: [...changes, ...records].map(([status, path, to = path]) => ({
        status, path: status === "D" ? "" : to, oldPath: status === "A" ? "" : path, oldBlob: status === "A" ? "" : blobOf(tree.get(path)), newBlob: status === "D" ? "" : blobOf(next.get(to)),
      })),
    });
    tree = next;
    trees.push(next);
    for (const device of team.devices) await read(device);
    await team.pass(MINUTE);
  };
  return {
    async follow(device) { device.moves.git = git; await read(device); },
    commit: (...changes) => commitAs("alice", ...changes),
    commitAs,
  };
}

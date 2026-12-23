"use strict";

const GIT_MODULE = "../../orbit-core/node/git-history";

function gitAnswering(textBefore, { available = true } = {}) {
  const git = { instances: 0, calls: [] };
  class GitHistory {
    constructor() { git.instances += 1; }
    async available() { git.calls.push("available"); return available; }
    async blobs(specs) {
      return new Map(specs.map(spec => {
        const [, commit, path] = /^([0-9a-f]{40})\^:(.+)$/.exec(spec), text = textBefore(path, commit);
        git.calls.push(`read ${path}`);
        return [spec, text === undefined ? { missing: true } : { text }];
      }));
    }
    dispose() { git.calls.push("dispose"); }
  }
  return Object.assign(git, { overrides: { [GIT_MODULE]: { GitHistory, gitBinary: async () => "git" } } });
}

const withStartup = change => ({ app, startup }) => {
  const own = startup();
  Object.defineProperty(app, Symbol.for("orbit.startup.v1"), { value: { ...own, ...change(own) } });
};
const beforeFirstScan = withStartup(own => ({ schedule: (task, options) => (options.label === "decisions:homes" ? new Promise(() => {}) : own.schedule(task, options)) }));

module.exports = { gitAnswering, withStartup, beforeFirstScan };

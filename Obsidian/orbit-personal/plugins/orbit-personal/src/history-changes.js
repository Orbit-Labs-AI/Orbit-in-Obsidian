"use strict";
const { computeChanges } = require("../../../../orbit-core/collab/changes");

const changesOf = (commits, path, { apart = false, arrived = null } = {}) => apart
  ? commits.flatMap(c => computeChanges([c], path)).reverse() : computeChanges(commits, path, arrived);

module.exports = { changesOf };

"use strict";
const github = require("../github");
const core = require("../../../orbit-core/projects/engine");

function createProjectsData(options = {}) {
  return core.createProjectsData({ ...options, githubHelpers: github });
}

module.exports = { ...core, createProjectsData };

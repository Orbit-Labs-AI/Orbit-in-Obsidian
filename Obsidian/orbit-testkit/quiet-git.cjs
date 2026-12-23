"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const QUIET_GIT_CONFIG = "[maintenance]\n\tauto = false\n";
const FROM_THE_CALLER = /^(?:GIT_|NODE_TEST_CONTEXT$)/i;
let sharedHome = "";

function homeOfThisProcess() {
  if (!sharedHome) {
    sharedHome = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "orbit-git-home-")));
    process.once("exit", () => fs.rmSync(sharedHome, { recursive: true, force: true }));
  }
  return sharedHome;
}

const environmentWithoutGit = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !FROM_THE_CALLER.test(name)));

function gitEnvironment(home = homeOfThisProcess()) {
  const config = path.join(home, "gitconfig");
  fs.writeFileSync(config, QUIET_GIT_CONFIG);
  return {
    ...environmentWithoutGit(), HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, ".config"), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: config,
    GIT_TERMINAL_PROMPT: "0", LC_ALL: "C",
  };
}

module.exports = { environmentWithoutGit, gitEnvironment };

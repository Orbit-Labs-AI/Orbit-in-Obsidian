"use strict";

const fs = require("node:fs");
const path = require("node:path");

module.exports = function copyInstaller(root) {
  for (const name of ["installer/editions.mjs", "orbit-collab-core/install-plugin.sh", "orbit-collab-core/install.mjs", "orbit-collab-core/plugins.mjs", "orbit-collab-core/suite.json", "orbit-core/build/install-lib.mjs"]) {
    const dest = path.join(root, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.resolve(__dirname, "../../..", name), dest);
  }
};

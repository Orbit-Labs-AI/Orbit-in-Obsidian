"use strict";
const fs = require("node:fs");
const path = require("node:path");
function loadLocal(file, host, { core, overrides = {}, append = "" } = {}) {
  const cache = new Map();
  function load(filename, suffix = "") {
    filename = path.resolve(filename);
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} }; cache.set(filename, module);
    const localRequire = name => {
      if (name === "obsidian") return host;
      if (name === "./core" && core) return core;
      if (Object.hasOwn(overrides, name)) return overrides[name];
      if (!name.startsWith(".")) return require(name);
      let target = path.resolve(path.dirname(filename), name);
      if (!path.extname(target)) target += ".js";
      if (!fs.existsSync(target) && name === "./core") target = path.resolve(__dirname, "../core.js");
      return load(target);
    };
    new Function("require", "module", "exports", "__filename", "__dirname", fs.readFileSync(filename, "utf8") + suffix)(localRequire, module, module.exports, filename, path.dirname(filename));
    return module.exports;
  }
  return load(file, append);
}
module.exports = { loadLocal };

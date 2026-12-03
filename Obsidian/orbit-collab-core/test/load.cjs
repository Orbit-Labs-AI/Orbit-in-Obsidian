"use strict";
const fs = require("node:fs");
const path = require("node:path");

const MODULE_PARAMETERS = Object.freeze(["require", "module", "exports", "__filename", "__dirname"]);
const compiledFactories = new Map();
let compiledFactoryCount = 0;

function isFile(candidate) {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

const resolvedSpecifiers = new Map();

function resolveRelative(fromFile, specifier) {
  const raw = path.resolve(path.dirname(fromFile), specifier);
  const known = resolvedSpecifiers.get(raw);
  if (known) return known;
  const candidates = path.extname(raw)
    ? [raw]
    : [raw, `${raw}.js`, `${raw}.json`, path.join(raw, "index.js"), path.join(raw, "index.json")];
  const found = candidates.find(isFile);
  if (found) resolvedSpecifiers.set(raw, found);
  return found ?? (path.extname(raw) ? raw : `${raw}.js`);
}

function compiledFactory(cacheKey, source) {
  const cached = compiledFactories.get(cacheKey);
  if (cached?.source === source) return cached.factory;
  const factory = new Function(...MODULE_PARAMETERS, source);
  compiledFactories.set(cacheKey, { source, factory });
  compiledFactoryCount += 1;
  return factory;
}

function compiledModuleCount() {
  return compiledFactoryCount;
}

function loadModule(filename, scope, suffix = "") {
  const { cache, host, overrides, onModule } = scope;
  if (cache.has(filename)) return cache.get(filename).exports;
  const loaded = { exports: {} };
  cache.set(filename, loaded);
  onModule?.(filename);
  const text = fs.readFileSync(filename, "utf8");
  const extension = path.extname(filename);
  if (extension === ".css") {
    loaded.exports = text;
    return loaded.exports;
  }
  if (extension === ".json") {
    loaded.exports = JSON.parse(text);
    return loaded.exports;
  }
  const localRequire = name => {
    if (name === "obsidian") return host;
    if (Object.hasOwn(overrides, name)) return overrides[name];
    if (!name.startsWith(".")) return require(name);
    return loadModule(resolveRelative(filename, name), scope);
  };
  const factory = compiledFactory(suffix ? `${filename}\u0000${suffix}` : filename, text + suffix);
  factory(localRequire, loaded, loaded.exports, filename, path.dirname(filename));
  return loaded.exports;
}

function loadLocal(file, host, { overrides = {}, append = "", onModule } = {}) {
  return loadModule(path.resolve(file), { cache: new Map(), host, overrides, onModule }, append);
}

function createSandbox(host, { overrides = {}, onModule } = {}) {
  const scope = { cache: new Map(), host, overrides, onModule };
  return {
    require: file => loadModule(path.resolve(file), scope),
    loaded: () => [...scope.cache.keys()],
  };
}

module.exports = { loadLocal, createSandbox, compiledModuleCount };

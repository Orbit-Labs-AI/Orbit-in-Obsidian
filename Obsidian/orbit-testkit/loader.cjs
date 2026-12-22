"use strict";
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

require("./comparisons.mjs");
const { STANDARD_GLOBALS } = require("./standard-globals.cjs");

const OBSIDIAN_ROOT = path.resolve(__dirname, "..");
const REACHED_KEY = Symbol.for("orbit.testkit.reached");
const MODULE_PARAMETERS = Object.freeze(["require", "module", "exports", "__filename", "__dirname"]);
const NAME = /^[A-Za-z_$][\w$]*$/;
const LIVE_SCOPE = "__orbitLiveGlobals";
const STANDARD = new Set(STANDARD_GLOBALS);

const compiledFactories = new Map();
const resolvedSpecifiers = new Map();
let compiledFactoryCount = 0;

const reachedFiles = () => (globalThis[REACHED_KEY] ??= new Set());

function isFile(candidate) {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function resolveRelative(fromFile, specifier) {
  const raw = path.resolve(path.dirname(fromFile), specifier);
  const known = resolvedSpecifiers.get(raw);
  if (known) return known;
  const candidates = path.extname(raw)
    ? [raw]
    : [raw, `${raw}.js`, `${raw}.json`, path.join(raw, "index.js"), path.join(raw, "index.json")];
  const found = candidates.find(isFile);
  if (!found) throw Object.assign(new Error(`Cannot resolve module ${JSON.stringify(specifier)} from ${fromFile}`), { code: "MODULE_NOT_FOUND" });
  resolvedSpecifiers.set(raw, found);
  return found;
}

function compile(source, names, isLive, filename) {
  if (!names.length) {
    const factory = vm.compileFunction(source, MODULE_PARAMETERS, { filename });
    return () => factory;
  }
  const inner = `return function (${MODULE_PARAMETERS.join(", ")}) {${source}\n}`;
  return vm.compileFunction(isLive ? `with (${LIVE_SCOPE}) ${inner}` : inner, [LIVE_SCOPE, ...names], { filename });
}

function compiledFactory(filename, suffix, { names, values, live }, text) {
  const liveNames = live ? Object.keys(live).filter(name => new RegExp(`\\b${name}\\b`).test(text)) : [];
  const isLive = liveNames.length > 0;
  const cacheKey = [filename, suffix, isLive, ...names].join("\u0000");
  const source = text + suffix;
  let known = compiledFactories.get(cacheKey);
  if (known?.source !== source) {
    known = { source, factoryFor: compile(source, names, isLive, filename) };
    compiledFactories.set(cacheKey, known);
    compiledFactoryCount += 1;
  }
  return known.factoryFor(live, ...values);
}

function compiledModuleCount() {
  return compiledFactoryCount;
}

function createRealm(globals = {}) {
  const own = Object.defineProperties(Object.create(null), Object.getOwnPropertyDescriptors(globals));
  const realm = new Proxy(own, {
    get: (target, key) => (key === "globalThis" ? realm : key in target ? target[key] : STANDARD.has(key) ? globalThis[key] : undefined),
    has: (target, key) => key === "globalThis" || key in target || (STANDARD.has(key) && key in globalThis),
    set: (target, key, value) => {
      target[key] = value;
      return true;
    },
    defineProperty: (target, key, descriptor) => Reflect.defineProperty(target, key, { ...descriptor, configurable: true }),
  });
  return realm;
}

function builtinOf(builtins, name) {
  const bare = name.startsWith("node:") ? name.slice(5) : name;
  if (Object.hasOwn(builtins, bare)) return builtins[bare];
  const slash = bare.indexOf("/");
  const owner = slash > 0 ? builtins[bare.slice(0, slash)] : undefined;
  return owner?.[bare.slice(slash + 1)];
}

function loadModule(filename, scope, suffix = "") {
  const { cache, host, overrides, builtins, onModule } = scope;
  if (cache.has(filename)) return cache.get(filename).exports;
  const loaded = { exports: {} };
  cache.set(filename, loaded);
  reachedFiles().add(filename);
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
    if (name.startsWith(".")) return loadModule(resolveRelative(filename, name), scope);
    return builtinOf(builtins, name) ?? require(name);
  };
  const factory = compiledFactory(filename, suffix, scope.globalParameters, text);
  try {
    factory(localRequire, loaded, loaded.exports, filename, path.dirname(filename));
  } catch (error) {
    cache.delete(filename);
    throw error;
  }
  return loaded.exports;
}

function globalParametersOf(globals) {
  if (!globals) return { realm: globalThis, names: [], values: [], live: null };
  const realm = globals.globalThis ?? createRealm(globals);
  const descriptors = Object.getOwnPropertyDescriptors(globals);
  const isLive = name => typeof descriptors[name]?.get === "function";
  const all = [...new Set(["globalThis", ...Object.keys(descriptors)])].sort();
  for (const name of all) if (!NAME.test(name)) throw new Error(`A global needs the name of a variable: ${name}`);
  const names = all.filter(name => !isLive(name));
  const live = Object.create(null);
  for (const name of all.filter(isLive)) Object.defineProperty(live, name, descriptors[name]);
  return { realm, names, values: names.map(name => (name === "globalThis" ? realm : globals[name])), live: Object.keys(live).length ? live : null };
}

function mergeGlobals(...parts) {
  return Object.defineProperties({}, Object.assign({}, ...parts.filter(Boolean).map(part => Object.getOwnPropertyDescriptors(part))));
}

function scopeOf(host, { overrides = {}, builtins = {}, globals = null, onModule } = {}) {
  const globalParameters = globalParametersOf(globals);
  return { cache: new Map(), host, overrides, builtins, onModule, globalParameters };
}

function loadLocal(file, host, { append = "", ...options } = {}) {
  return loadModule(path.resolve(file), scopeOf(host, options), append);
}

function createSandbox(host, options = {}) {
  const scope = scopeOf(host, options);
  return {
    require: file => loadModule(path.resolve(file), scope),
    source: relativePath => loadModule(path.resolve(OBSIDIAN_ROOT, relativePath), scope),
    loaded: () => [...scope.cache.keys()],
    globalThis: scope.globalParameters.realm,
  };
}

module.exports = { OBSIDIAN_ROOT, REACHED_KEY, loadLocal, createSandbox, compiledModuleCount, reachedFiles, mergeGlobals };

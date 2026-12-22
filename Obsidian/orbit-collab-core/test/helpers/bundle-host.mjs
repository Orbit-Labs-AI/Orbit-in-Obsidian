import { EventEmitter } from "node:events";
import nodeFs from "node:fs";
import nodeOs from "node:os";
import nodePath from "node:path";
import { createRequire } from "node:module";
import { setImmediate as nextMacrotask } from "node:timers";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import {
  STUB_VIEWPORT_HEIGHT_PX,
  STUB_VIEWPORT_WIDTH_PX,
  StubElement,
  StubEvent,
  StubEventTarget,
  StubNode,
  StubText,
  connectedListenerCount,
  createDetachedElement,
  createListenerRegistry,
  createStubDocument,
  nodesUnder,
} from "./stub-dom.mjs";
import { PLUGIN_FOLDER_NAMES } from "../../plugins.mjs";
import { describeApp, describeHost, describeView, printsAs } from "../../../orbit-testkit/print.mjs";

const helperDir = nodePath.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

export const OBSIDIAN_ROOT = nodePath.resolve(helperDir, "../../..");
export const COLLAB_PLUGIN_FOLDERS = PLUGIN_FOLDER_NAMES;
export const STUB_VAULT_BASE_PATH = "/orbit-budget-vault";
export const STUB_HOME_PATH = "/orbit-budget-home";
export const STUB_OBSIDIAN_API_VERSION = "1.15.1";
export const IO_ROUND_LIMIT = 400;
export const ANIMATION_FRAME_INTERVAL_MS = 16;
export const BOOT_PROBE_KEY = "__orbitBudgetBootModules";
export const STARTUP_SCHEDULER_KEY = Symbol.for("orbit.startup.v1");

const STUB_DISK_FILES = Object.freeze({
  "Collaboration/store.json": "{\"layout\":2}\n",
  ".git/HEAD": "ref: refs/heads/collab\n",
  ".git/config": "[core]\n\trepositoryformatversion = 0\n",
});

const PURE_NODE_MODULES = new Set([
  "path", "crypto", "string_decoder", "util", "url", "events", "buffer", "querystring", "punycode", "assert", "stream", "zlib",
]);
const NETWORK_NODE_MODULES = new Set(["http", "https", "http2", "net", "tls", "dns", "dgram"]);

function bareModuleName(specifier) {
  return specifier.startsWith("node:") ? specifier.slice(5) : specifier;
}

function notFoundError(syscall, targetPath) {
  return Object.assign(new Error(`ENOENT: no such file or directory, ${syscall} '${targetPath}'`), { code: "ENOENT", errno: -2, syscall, path: targetPath });
}

export function createFakeClock() {
  const timers = new Map();
  let nextId = 1;
  let nowMs = 0;
  const add = (kind, callback, delayMs, args) => {
    const id = nextId;
    nextId += 1;
    const waitMs = Math.max(0, Number(delayMs) || 0);
    timers.set(id, { id, kind, callback, waitMs, dueAtMs: nowMs + waitMs, args });
    return id;
  };
  const clear = id => {
    timers.delete(id);
  };
  const runDueTimers = untilMs => {
    for (;;) {
      let next = null;
      for (const timer of timers.values()) if (timer.dueAtMs <= untilMs && (!next || timer.dueAtMs < next.dueAtMs)) next = timer;
      if (!next) break;
      nowMs = Math.max(nowMs, next.dueAtMs);
      if (next.kind === "interval") next.dueAtMs = nowMs + Math.max(1, next.waitMs);
      else timers.delete(next.id);
      if (typeof next.callback !== "function") continue;
      if (next.kind === "idle") next.callback({ didTimeout: false, timeRemaining: () => 0 });
      else if (next.kind === "frame") next.callback(nowMs);
      else next.callback(...next.args);
    }
    nowMs = Math.max(nowMs, untilMs);
  };
  return {
    timers,
    get nowMs() {
      return nowMs;
    },
    setTimeout: (callback, delayMs, ...args) => add("timeout", callback, delayMs, args),
    setInterval: (callback, delayMs, ...args) => add("interval", callback, delayMs, args),
    setImmediate: (callback, ...args) => add("immediate", callback, 0, args),
    requestAnimationFrame: callback => add("frame", callback, ANIMATION_FRAME_INTERVAL_MS, []),
    requestIdleCallback: (callback, options) => add("idle", callback, options?.timeout ?? 0, []),
    clear,
    advanceToNextTimer() {
      let next = null;
      for (const timer of timers.values()) if (!next || timer.dueAtMs < next.dueAtMs) next = timer;
      if (!next) return false;
      runDueTimers(next.dueAtMs);
      return true;
    },
    count(kind) {
      let total = 0;
      for (const timer of timers.values()) if (timer.kind === kind) total += 1;
      return total;
    },
    describe(kind) {
      return [...timers.values()].filter(timer => timer.kind === kind).map(timer => timer.waitMs).sort((a, b) => a - b);
    },
  };
}

function createIoQueue() {
  const pending = [];
  const log = [];
  return {
    pending,
    log,
    issue(kind, detail, settle) {
      return new Promise((resolve, reject) => {
        pending.push({ kind, detail, run: () => {
          try {
            resolve(settle());
          } catch (error) {
            reject(error);
          }
        } });
        log.push({ kind, detail });
      });
    },
    flush() {
      const round = pending.splice(0);
      for (const operation of round) operation.run();
      return round.length;
    },
  };
}

export function drainMicrotasks() {
  return new Promise(resolve => nextMacrotask(resolve));
}

class StubEvents {
  constructor() {
    this._ = {};
  }
  on(name, callback, context) {
    const ref = { e: this, name, fn: callback, ctx: context };
    (this._[name] ??= []).push(ref);
    return ref;
  }
  off(name, callback) {
    const list = this._[name];
    if (!list) return;
    const kept = list.filter(ref => ref.fn !== callback);
    if (kept.length) this._[name] = kept;
    else delete this._[name];
  }
  offref(ref) {
    const list = this._[ref?.name];
    if (!list) return;
    const index = list.indexOf(ref);
    if (index >= 0) list.splice(index, 1);
    if (!list.length) delete this._[ref.name];
  }
  trigger(name, ...data) {
    for (const ref of [...(this._[name] ?? [])]) this.tryTrigger(ref, data);
  }
  tryTrigger(ref, args) {
    ref.fn.apply(ref.ctx, args);
  }
  listenerCount() {
    let count = 0;
    for (const list of Object.values(this._)) count += list.length;
    return count;
  }
}

function permissiveStub(label, onCall = null) {
  const cache = new Map();
  const handler = {
    get(target, property) {
      if (property === "then") return undefined;
      if (property === Symbol.toPrimitive) return () => "";
      if (property === Symbol.iterator) return function* emptyIterator() {};
      if (typeof property === "symbol") return undefined;
      if (property === "prototype") return {};
      if (property === "length") return 0;
      if (property === "toString" || property === "valueOf") return () => "";
      if (!cache.has(property)) cache.set(property, permissiveStub(`${label}.${property}`, onCall));
      return cache.get(property);
    },
    apply() {
      onCall?.(label);
      return permissiveStub(`${label}()`, onCall);
    },
    construct() {
      onCall?.(`new ${label}`);
      return permissiveStub(`new ${label}`, onCall);
    },
    set() {
      return true;
    },
    has() {
      return true;
    },
  };
  return new Proxy(function permissiveTarget() {}, handler);
}

class StubDisk {
  constructor(files) {
    this.files = new Map(Object.entries(files));
  }
  relative(targetPath) {
    const text = String(targetPath ?? "").replace(/\\/g, "/");
    if (text === STUB_VAULT_BASE_PATH) return "";
    if (text.startsWith(`${STUB_VAULT_BASE_PATH}/`)) return text.slice(STUB_VAULT_BASE_PATH.length + 1);
    if (text.startsWith("/")) return null;
    return text.replace(/^\.\/+/, "").replace(/\/+$/, "");
  }
  isFile(relativePath) {
    return relativePath !== null && this.files.has(relativePath);
  }
  isFolder(relativePath) {
    if (relativePath === null) return false;
    if (relativePath === "") return true;
    for (const file of this.files.keys()) if (file.startsWith(`${relativePath}/`)) return true;
    return false;
  }
  list(relativePath) {
    const prefix = relativePath ? `${relativePath}/` : "";
    const files = new Set();
    const folders = new Set();
    for (const file of this.files.keys()) {
      if (!file.startsWith(prefix)) continue;
      const rest = file.slice(prefix.length);
      const slash = rest.indexOf("/");
      if (slash < 0) files.add(`${prefix}${rest}`);
      else folders.add(`${prefix}${rest.slice(0, slash)}`);
    }
    return { files: [...files], folders: [...folders] };
  }
  stat(relativePath) {
    if (this.isFile(relativePath)) return { type: "file", ctime: 0, mtime: 0, size: this.files.get(relativePath).length };
    if (this.isFolder(relativePath)) return { type: "folder", ctime: 0, mtime: 0, size: 0 };
    return null;
  }
}

function createRecorder() {
  return {
    processes: [],
    network: [],
    syncFileSystem: [],
    fileWrites: [],
    mermaidLoads: 0,
    electronCalls: [],
    localStorageReads: [],
    unknownHostProperties: new Set(),
    unknownObsidianExports: new Set(),
    errors: [],
  };
}

function createFakeFs({ disk, io, record }) {
  const absolute = targetPath => disk.relative(targetPath);
  const syncCall = (name, targetPath) => {
    record.syncFileSystem.push(`${name} ${targetPath}`);
    return absolute(targetPath);
  };
  const readSync = (name, targetPath) => {
    const relativePath = syncCall(name, targetPath);
    if (!disk.isFile(relativePath)) throw notFoundError(name, targetPath);
    return disk.files.get(relativePath);
  };
  const statSync = (name, targetPath) => {
    const relativePath = syncCall(name, targetPath);
    const stat = disk.stat(relativePath);
    if (!stat) throw notFoundError(name, targetPath);
    return { isFile: () => stat.type === "file", isDirectory: () => stat.type === "folder", isSymbolicLink: () => false, size: stat.size, mtimeMs: 0, ctimeMs: 0, mtime: new Date(0), ctime: new Date(0) };
  };
  const writeSync = (name, targetPath) => {
    record.fileWrites.push(`${name} ${targetPath}`);
    syncCall(name, targetPath);
  };
  const asyncResult = (name, targetPath, compute) => io.issue("fs", `${name} ${targetPath}`, compute);
  const asyncRead = (name, targetPath) => asyncResult(name, targetPath, () => {
    const relativePath = absolute(targetPath);
    if (!disk.isFile(relativePath)) throw notFoundError(name, targetPath);
    return disk.files.get(relativePath);
  });
  const asyncStat = (name, targetPath) => asyncResult(name, targetPath, () => {
    const relativePath = absolute(targetPath);
    const stat = disk.stat(relativePath);
    if (!stat) throw notFoundError(name, targetPath);
    return { isFile: () => stat.type === "file", isDirectory: () => stat.type === "folder", isSymbolicLink: () => false, size: stat.size, mtimeMs: 0, mtime: new Date(0) };
  });
  const asyncList = (name, targetPath) => asyncResult(name, targetPath, () => {
    const relativePath = absolute(targetPath);
    if (!disk.isFolder(relativePath)) throw notFoundError(name, targetPath);
    const listing = disk.list(relativePath);
    return [...listing.files, ...listing.folders].map(entry => entry.split("/").at(-1));
  });
  const asyncWrite = (name, targetPath) => {
    record.fileWrites.push(`${name} ${targetPath}`);
    return asyncResult(name, targetPath, () => undefined);
  };
  const withCallback = (promise, callback) => {
    promise.then(value => callback?.(null, value), error => callback?.(error));
  };
  const lastFunction = args => args.findLast(argument => typeof argument === "function");
  const promises = {
    readFile: targetPath => asyncRead("readFile", targetPath),
    stat: targetPath => asyncStat("stat", targetPath),
    lstat: targetPath => asyncStat("lstat", targetPath),
    access: targetPath => asyncStat("access", targetPath).then(() => undefined),
    readdir: targetPath => asyncList("readdir", targetPath),
    realpath: targetPath => asyncResult("realpath", targetPath, () => String(targetPath)),
    writeFile: targetPath => asyncWrite("writeFile", targetPath),
    appendFile: targetPath => asyncWrite("appendFile", targetPath),
    mkdir: targetPath => asyncWrite("mkdir", targetPath),
    rm: targetPath => asyncWrite("rm", targetPath),
    unlink: targetPath => asyncWrite("unlink", targetPath),
    rename: targetPath => asyncWrite("rename", targetPath),
    copyFile: targetPath => asyncWrite("copyFile", targetPath),
    open: targetPath => asyncRead("open", targetPath),
  };
  const watchers = new Set();
  const watch = targetPath => {
    record.syncFileSystem.push(`watch ${targetPath}`);
    const watcher = new EventEmitter();
    watcher.close = () => watchers.delete(watcher);
    watcher.unref = () => watcher;
    watcher.ref = () => watcher;
    watchers.add(watcher);
    return watcher;
  };
  const realpathSync = targetPath => {
    syncCall("realpathSync", targetPath);
    return String(targetPath);
  };
  realpathSync.native = realpathSync;
  const fakeFs = {
    constants: nodeFs.constants,
    watchers,
    promises,
    existsSync: targetPath => {
      const relativePath = syncCall("existsSync", targetPath);
      return disk.isFile(relativePath) || disk.isFolder(relativePath);
    },
    readFileSync: targetPath => readSync("readFileSync", targetPath),
    statSync: targetPath => statSync("statSync", targetPath),
    lstatSync: targetPath => statSync("lstatSync", targetPath),
    accessSync: targetPath => {
      statSync("accessSync", targetPath);
    },
    realpathSync,
    readdirSync: targetPath => {
      const relativePath = syncCall("readdirSync", targetPath);
      if (!disk.isFolder(relativePath)) throw notFoundError("readdirSync", targetPath);
      const listing = disk.list(relativePath);
      return [...listing.files, ...listing.folders].map(entry => entry.split("/").at(-1));
    },
    openSync: targetPath => readSync("openSync", targetPath),
    closeSync: () => {},
    writeFileSync: targetPath => writeSync("writeFileSync", targetPath),
    appendFileSync: targetPath => writeSync("appendFileSync", targetPath),
    mkdirSync: targetPath => writeSync("mkdirSync", targetPath),
    rmSync: targetPath => writeSync("rmSync", targetPath),
    unlinkSync: targetPath => writeSync("unlinkSync", targetPath),
    renameSync: targetPath => writeSync("renameSync", targetPath),
    copyFileSync: targetPath => writeSync("copyFileSync", targetPath),
    readFile: (targetPath, ...rest) => withCallback(asyncRead("readFile", targetPath), lastFunction(rest)),
    stat: (targetPath, ...rest) => withCallback(asyncStat("stat", targetPath), lastFunction(rest)),
    lstat: (targetPath, ...rest) => withCallback(asyncStat("lstat", targetPath), lastFunction(rest)),
    access: (targetPath, ...rest) => withCallback(asyncStat("access", targetPath).then(() => undefined), lastFunction(rest)),
    readdir: (targetPath, ...rest) => withCallback(asyncList("readdir", targetPath), lastFunction(rest)),
    realpath: (targetPath, ...rest) => withCallback(asyncResult("realpath", targetPath, () => String(targetPath)), lastFunction(rest)),
    writeFile: (targetPath, ...rest) => withCallback(asyncWrite("writeFile", targetPath), lastFunction(rest)),
    appendFile: (targetPath, ...rest) => withCallback(asyncWrite("appendFile", targetPath), lastFunction(rest)),
    mkdir: (targetPath, ...rest) => withCallback(asyncWrite("mkdir", targetPath), lastFunction(rest)),
    rm: (targetPath, ...rest) => withCallback(asyncWrite("rm", targetPath), lastFunction(rest)),
    unlink: (targetPath, ...rest) => withCallback(asyncWrite("unlink", targetPath), lastFunction(rest)),
    rename: (targetPath, ...rest) => withCallback(asyncWrite("rename", targetPath), lastFunction(rest)),
    watch,
    watchFile: targetPath => watch(targetPath),
    unwatchFile: () => {
      watchers.clear();
    },
    createReadStream: targetPath => {
      const stream = new EventEmitter();
      io.issue("fs", `createReadStream ${targetPath}`, () => undefined).then(() => stream.emit("error", notFoundError("open", targetPath)));
      stream.pipe = target => target;
      stream.destroy = () => {};
      return stream;
    },
  };
  return fakeFs;
}

function createFakeChildProcess({ io, record }) {
  const describe = (command, args) => [command, ...(Array.isArray(args) ? args : [])].map(String).join(" ").slice(0, 160);
  const failedChild = (command, args) => {
    record.processes.push(describe(command, args));
    const child = new EventEmitter();
    const stream = () => Object.assign(new EventEmitter(), { setEncoding() {}, write() { return true; }, end() {}, destroy() {}, pipe: target => target, resume() {}, pause() {} });
    child.stdin = stream();
    child.stdout = stream();
    child.stderr = stream();
    child.pid = undefined;
    child.exitCode = null;
    child.kill = () => true;
    child.unref = () => {};
    child.ref = () => {};
    io.issue("process", describe(command, args), () => undefined).then(() => {
      child.emit("error", Object.assign(new Error(`spawn ${command} ENOENT`), { code: "ENOENT", errno: -2, syscall: `spawn ${command}`, path: command }));
      child.emit("close", -2, null);
    });
    return child;
  };
  const withCallback = (command, args, callback) => {
    const child = failedChild(command, args);
    if (typeof callback === "function") child.once("error", error => callback(error, "", ""));
    return child;
  };
  const syncFailure = (command, args) => {
    record.processes.push(describe(command, args));
    throw Object.assign(new Error(`spawnSync ${command} ENOENT`), { code: "ENOENT", errno: -2 });
  };
  return {
    execFile: (command, args, ...rest) => withCallback(command, Array.isArray(args) ? args : [], [args, ...rest].findLast(item => typeof item === "function")),
    exec: (commandLine, ...rest) => withCallback(commandLine, [], rest.findLast(item => typeof item === "function")),
    spawn: (command, args) => failedChild(command, args),
    fork: (modulePath, args) => failedChild(modulePath, args),
    execFileSync: (command, args) => syncFailure(command, args),
    execSync: commandLine => syncFailure(commandLine, []),
    spawnSync: (command, args) => {
      record.processes.push(describe(command, args));
      return { pid: 0, status: null, signal: null, output: [], stdout: "", stderr: "", error: Object.assign(new Error(`spawnSync ${command} ENOENT`), { code: "ENOENT" }) };
    },
  };
}

function createFakeNetworkModule(name, { io, record }) {
  const request = (...args) => {
    const target = args.find(argument => typeof argument === "string" || argument instanceof URL) ?? args[0]?.hostname ?? "";
    record.network.push(`${name} ${String(target).slice(0, 120)}`);
    const emitter = new EventEmitter();
    Object.assign(emitter, { end() {}, write() { return true; }, destroy() {}, setTimeout() { return emitter; }, abort() {}, setNoDelay() {}, setKeepAlive() {}, unref() {}, ref() {} });
    io.issue("network", `${name} ${String(target).slice(0, 120)}`, () => undefined).then(() => emitter.emit("error", Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" })));
    return emitter;
  };
  const lookup = (host, ...rest) => {
    record.network.push(`${name} lookup ${host}`);
    const callback = rest.findLast(item => typeof item === "function");
    io.issue("network", `${name} lookup ${host}`, () => undefined).then(() => callback?.(Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" })));
  };
  const rejected = label => (...args) => {
    record.network.push(`${name} ${label} ${String(args[0] ?? "").slice(0, 120)}`);
    return io.issue("network", `${name} ${label}`, () => {
      throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
    });
  };
  return {
    request,
    get: request,
    connect: request,
    createConnection: request,
    Socket: class StubSocket extends EventEmitter {
      connect(...args) {
        request(...args);
        return this;
      }
      destroy() {}
      setTimeout() {
        return this;
      }
    },
    Agent: class StubAgent {},
    lookup,
    resolve: lookup,
    promises: { lookup: rejected("lookup"), resolve: rejected("resolve"), resolve4: rejected("resolve4"), resolve6: rejected("resolve6") },
    isIP: value => (/^\d+\.\d+\.\d+\.\d+$/.test(String(value)) ? 4 : String(value).includes(":") ? 6 : 0),
    isIPv4: value => /^\d+\.\d+\.\d+\.\d+$/.test(String(value)),
    isIPv6: value => String(value).includes(":"),
    STATUS_CODES: {},
    globalAgent: {},
  };
}

function createFakeOs() {
  return {
    ...nodeOs,
    homedir: () => STUB_HOME_PATH,
    tmpdir: () => "/orbit-budget-tmp",
    hostname: () => "orbit-budget-host",
    userInfo: () => ({ username: "orbit-budget", uid: 501, gid: 20, shell: "/bin/zsh", homedir: STUB_HOME_PATH }),
    platform: () => "darwin",
    type: () => "Darwin",
    EOL: "\n",
  };
}

function normalizePath(value) {
  let text = String(value ?? "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
  if (text === "") text = "/";
  return text.normalize("NFC");
}

function createObsidianModule({ host }) {
  const { record, io } = host;

  class Component {
    constructor() {
      this._loaded = false;
      this._events = [];
      this._children = [];
    }
    load() {
      if (this._loaded) return undefined;
      this._loaded = true;
      const pending = [];
      const own = this.onload();
      if (own) pending.push(own);
      for (const child of this._children.slice()) {
        const result = child.load();
        if (result) pending.push(result);
      }
      if (pending.length > 0) return Promise.all(pending).then();
      return undefined;
    }
    onload() {}
    unload() {
      if (!this._loaded) return;
      this._loaded = false;
      const { _children: children, _events: events } = this;
      while (children.length > 0) children.pop().unload();
      while (events.length > 0) events.pop()();
      this.onunload();
    }
    onunload() {}
    addChild(child) {
      this._children.push(child);
      if (this._loaded) child.load();
      return child;
    }
    removeChild(child) {
      const index = this._children.indexOf(child);
      if (index !== -1) {
        this._children.splice(index, 1);
        child.unload();
      }
      return child;
    }
    register(callback) {
      this._events.push(callback);
    }
    registerEvent(ref) {
      this.register(() => ref.e.offref(ref));
    }
    registerDomEvent(target, type, listener, options) {
      target.addEventListener(type, listener, options);
      this.register(() => target.removeEventListener(type, listener, options));
    }
    registerScopeEvent(handler) {
      this.register(() => handler.scope.unregister(handler));
    }
    registerInterval(id) {
      this.register(() => host.clock.clear(id));
      return id;
    }
  }

  class Plugin extends Component {
    constructor(app, manifest) {
      super();
      this._lastDataModifiedTime = 0;
      this.settingTab = null;
      this._userDisabled = false;
      this.app = app;
      this.manifest = manifest;
    }
    async load() {
      if (!this._loaded) {
        this._loaded = true;
        await this.onload();
        for (const child of this._children.slice()) child.load();
      }
    }
    addRibbonIcon(icon, title, callback) {
      const id = `${this.manifest.id}:${title}`;
      const element = this.app.workspace.leftRibbon.addRibbonItemButton(id, icon, title, callback);
      this.register(() => {
        this.app.workspace.leftRibbon.removeRibbonAction(id);
        element.detach();
      });
      return element;
    }
    addStatusBarItem() {
      const element = this.app.statusBar.registerStatusBarItem();
      element.addClass(`plugin-${this.manifest.id.toLowerCase().replace(/[^_a-zA-Z0-9-]/, "-")}`);
      this.register(() => element.detach());
      return element;
    }
    addCommand(command) {
      command.id = `${this.manifest.id}:${command.id}`;
      command.name = `${this.manifest.name}: ${command.name}`;
      this.app.commands.addCommand(command);
      this.register(() => this.app.commands.removeCommand(command.id));
      return command;
    }
    removeCommand(id) {
      this.app.commands.removeCommand(`${this.manifest.id}:${id}`);
    }
    addSettingTab(tab) {
      this.settingTab = tab;
      this.app.setting.addSettingTab(tab);
      this.register(() => {
        this.app.setting.removeSettingTab(tab);
        this.settingTab = null;
      });
    }
    registerView(type, factory) {
      this.app.viewRegistry.registerView(type, factory);
      this.register(() => this.app.viewRegistry.unregisterView(type));
    }
    registerHoverLinkSource(id, info) {
      this.app.workspace.registerHoverLinkSource(id, info);
      this.register(() => this.app.workspace.unregisterHoverLinkSource(id));
    }
    registerExtensions(extensions, type) {
      this.app.viewRegistry.registerExtensions(extensions, type);
      this.register(() => this.app.viewRegistry.unregisterExtensions(extensions));
    }
    registerMarkdownPostProcessor(processor) {
      host.postProcessors.add(processor);
      this.app.workspace.trigger("post-processor-change");
      this.register(() => {
        host.postProcessors.delete(processor);
        this.app.workspace.trigger("post-processor-change");
      });
      return processor;
    }
    registerMarkdownCodeBlockProcessor(language, handler) {
      host.codeBlockProcessors.set(language, handler);
      this.app.workspace.trigger("post-processor-change");
      this.register(() => {
        host.codeBlockProcessors.delete(language);
        this.app.workspace.trigger("post-processor-change");
      });
      return handler;
    }
    registerEditorExtension(extension) {
      this.app.workspace.registerEditorExtension(extension);
      this.register(() => this.app.workspace.unregisterEditorExtension(extension));
    }
    registerObsidianProtocolHandler(action, handler) {
      this.app.workspace.protocolHandler.register(action, handler);
      this.register(() => this.app.workspace.protocolHandler.unregister(action, handler));
    }
    registerEditorSuggest(suggest) {
      this.app.workspace.editorSuggest.addSuggest(suggest);
      this.register(() => this.app.workspace.editorSuggest.removeSuggest(suggest));
    }
    registerBasesView() {
      return false;
    }
    registerCliHandler() {}
    async loadData() {
      const data = await this.app.vault.readPluginData(this.manifest.dir);
      if (data && this.onExternalSettingsChange) this._lastDataModifiedTime = await this.getModifiedTime();
      return data;
    }
    async saveData(data) {
      return this.app.vault.writePluginData(this.manifest.dir, data);
    }
    async getModifiedTime() {
      try {
        return (await this.app.vault.adapter.stat(normalizePath(`${this.manifest.dir}/data.json`))).mtime;
      } catch {
        return 0;
      }
    }
    onUserEnable() {}
  }

  class View extends Component {
    constructor(leaf) {
      super();
      this.leaf = leaf;
      this.app = leaf?.app ?? host.app;
      this.containerEl = host.document.createElement("div");
      this.icon = "";
      this.navigation = false;
      this.scope = null;
    }
    getViewType() {
      return "";
    }
    getDisplayText() {
      return "";
    }
    getIcon() {
      return this.icon;
    }
    getState() {
      return {};
    }
    async setState() {}
    getEphemeralState() {
      return {};
    }
    setEphemeralState() {}
    onPaneMenu() {}
    onResize() {}
    async onOpen() {}
    async onClose() {}
  }
  printsAs(View, describeView);

  class ItemView extends View {
    constructor(leaf) {
      super(leaf);
      this.contentEl = this.containerEl.createDiv({ cls: "view-content" });
    }
    addAction(icon, title, callback) {
      const element = this.containerEl.createDiv({ cls: "view-action" });
      element.addEventListener("click", callback);
      return element;
    }
  }
  printsAs(ItemView, describeView);

  class Modal {
    constructor(app) {
      this.app = app;
      this.containerEl = host.document.createElement("div");
      this.modalEl = this.containerEl.createDiv({ cls: "modal" });
      this.titleEl = this.modalEl.createDiv({ cls: "modal-title" });
      this.contentEl = this.modalEl.createDiv({ cls: "modal-content" });
      this.scope = new Scope();
      this.shouldRestoreSelection = false;
    }
    open() {
      host.document.body.appendChild(this.containerEl);
      this.onOpen();
    }
    close() {
      this.containerEl.detach();
      this.onClose();
    }
    onOpen() {}
    onClose() {}
    setTitle(title) {
      this.titleEl.setText(title);
      return this;
    }
    setContent(content) {
      this.contentEl.setText(content);
      return this;
    }
  }

  class Scope {
    constructor(parent) {
      this.parent = parent ?? null;
      this.keys = [];
    }
    register(modifiers, key, callback) {
      const handler = { scope: this, modifiers, key, func: callback };
      this.keys.push(handler);
      return handler;
    }
    unregister(handler) {
      this.keys = this.keys.filter(item => item !== handler);
    }
  }

  class Notice {
    constructor(message, durationMs) {
      host.notices.push(typeof message === "string" ? message : "[fragment]");
      this.noticeEl = host.document.createElement("div");
      this.messageEl = this.noticeEl;
      this.containerEl = this.noticeEl;
      this.durationMs = durationMs;
    }
    setMessage(message) {
      this.noticeEl.setText(typeof message === "string" ? message : "");
      return this;
    }
    hide() {}
  }

  const chain = () => function chainable() {
    return this;
  };

  class BaseComponent {
    constructor(containerEl) {
      this.containerEl = containerEl ?? host.document.createElement("div");
      this.disabled = false;
    }
    setDisabled(disabled) {
      this.disabled = Boolean(disabled);
      return this;
    }
    then(callback) {
      callback?.(this);
      return this;
    }
  }

  class ValueComponent extends BaseComponent {
    constructor(containerEl) {
      super(containerEl);
      this.value = undefined;
    }
    getValue() {
      return this.value;
    }
    setValue(value) {
      this.value = value;
      return this;
    }
    onChange(callback) {
      this.changeHandler = callback;
      return this;
    }
    registerOptionListener() {
      return this;
    }
  }

  class InputComponent extends ValueComponent {
    constructor(containerEl, tag = "input") {
      super(containerEl);
      this.inputEl = this.containerEl.createEl(tag);
      this.selectEl = this.inputEl;
      this.toggleEl = this.inputEl;
      this.sliderEl = this.inputEl;
      this.buttonEl = this.inputEl;
      this.extraSettingsEl = this.inputEl;
    }
    setPlaceholder() {
      return this;
    }
    onChanged() {}
    addOption() {
      return this;
    }
    addOptions() {
      return this;
    }
    setLimits() {
      return this;
    }
    setDynamicTooltip() {
      return this;
    }
    setButtonText() {
      return this;
    }
    setIcon() {
      return this;
    }
    setTooltip() {
      return this;
    }
    setCta() {
      return this;
    }
    setWarning() {
      return this;
    }
    setClass(className) {
      this.inputEl.addClass(className);
      return this;
    }
    onClick(callback) {
      this.clickHandler = callback;
      return this;
    }
    setInstant() {
      return this;
    }
    setDefaultFormat() {
      return this;
    }
    setSampleEl() {
      return this;
    }
  }

  class Setting {
    constructor(containerEl) {
      this.settingEl = (containerEl ?? host.document.createElement("div")).createDiv({ cls: "setting-item" });
      this.infoEl = this.settingEl.createDiv({ cls: "setting-item-info" });
      this.nameEl = this.infoEl.createDiv({ cls: "setting-item-name" });
      this.descEl = this.infoEl.createDiv({ cls: "setting-item-description" });
      this.controlEl = this.settingEl.createDiv({ cls: "setting-item-control" });
      this.components = [];
    }
    setName(name) {
      this.nameEl.setText(typeof name === "string" ? name : "");
      return this;
    }
    setDesc(description) {
      this.descEl.setText(typeof description === "string" ? description : "");
      return this;
    }
    setClass(className) {
      this.settingEl.addClass(className);
      return this;
    }
    setTooltip() {
      return this;
    }
    setHeading() {
      this.settingEl.addClass("setting-item-heading");
      return this;
    }
    setDisabled() {
      return this;
    }
    then(callback) {
      callback?.(this);
      return this;
    }
    clear() {
      this.controlEl.empty();
      return this;
    }
  }
  for (const name of ["addButton", "addExtraButton", "addToggle", "addText", "addSearch", "addTextArea", "addMomentFormat", "addDropdown", "addColorPicker", "addProgressBar", "addSlider", "addComponent"]) {
    Setting.prototype[name] = function addSettingComponent(callback) {
      const component = new InputComponent(this.controlEl);
      this.components.push(component);
      callback?.(component);
      return this;
    };
  }

  class PluginSettingTab {
    constructor(app, plugin) {
      this.app = app;
      this.plugin = plugin;
      this.containerEl = host.document.createElement("div");
    }
    display() {}
    hide() {}
  }

  class Menu {
    constructor() {
      this.items = [];
    }
    addItem(callback) {
      const item = new Proxy({}, { get: (target, property) => (property in target ? target[property] : property === "then" ? undefined : chain()) });
      callback?.(item);
      this.items.push(item);
      return this;
    }
    addSeparator() {
      return this;
    }
    setNoIcon() {
      return this;
    }
    setUseNativeMenu() {
      return this;
    }
    showAtMouseEvent() {
      return this;
    }
    showAtPosition() {
      return this;
    }
    hide() {
      return this;
    }
    close() {}
    onHide() {}
    static forEvent() {
      return new Menu();
    }
  }

  class TAbstractFile {
    constructor(filePath = "", vault = null) {
      this.path = filePath;
      this.name = filePath.split("/").at(-1) ?? "";
      this.vault = vault;
      this.parent = null;
    }
  }
  class TFile extends TAbstractFile {
    constructor(filePath = "", vault = null) {
      super(filePath, vault);
      const dot = this.name.lastIndexOf(".");
      this.basename = dot > 0 ? this.name.slice(0, dot) : this.name;
      this.extension = dot > 0 ? this.name.slice(dot + 1) : "";
      this.stat = { ctime: 0, mtime: 0, size: 0 };
    }
  }
  class TFolder extends TAbstractFile {
    constructor(filePath = "", vault = null) {
      super(filePath, vault);
      this.children = [];
    }
    isRoot() {
      return this.path === "/" || this.path === "";
    }
  }

  class EditorSuggest {
    constructor(app) {
      this.app = app;
      this.limit = 100;
      this.scope = new Scope();
      this.suggestEl = host.document.createElement("div");
    }
    setInstructions() {}
    close() {}
  }

  class HoverPopover extends Component {
    constructor(parent, targetEl) {
      super();
      this.parent = parent;
      this.targetEl = targetEl;
      this.hoverEl = host.document.createElement("div");
    }
  }

  class MarkdownRenderChild extends Component {
    constructor(containerEl) {
      super();
      this.containerEl = containerEl;
    }
  }

  const debounce = (callback, waitMs = 0, resetTimer = false) => {
    let timer = null;
    let lastArgs = [];
    const debounced = (...args) => {
      lastArgs = args;
      if (timer !== null && !resetTimer) return debounced;
      if (timer !== null) host.clock.clear(timer);
      timer = host.clock.setTimeout(() => {
        timer = null;
        callback(...lastArgs);
      }, waitMs);
      return debounced;
    };
    debounced.cancel = () => {
      if (timer !== null) host.clock.clear(timer);
      timer = null;
      return debounced;
    };
    debounced.run = () => {
      if (timer === null) return undefined;
      host.clock.clear(timer);
      timer = null;
      return callback(...lastArgs);
    };
    return debounced;
  };

  const requestNetwork = label => request => {
    const url = typeof request === "string" ? request : request?.url ?? "";
    record.network.push(`${label} ${String(url).slice(0, 120)}`);
    return io.issue("network", `${label} ${String(url).slice(0, 120)}`, () => {
      throw Object.assign(new Error("net::ERR_INTERNET_DISCONNECTED"), { status: 0 });
    });
  };

  const moment = Object.assign(() => permissiveStub("moment()"), { locale: () => "zh-cn", isMoment: () => false, duration: () => permissiveStub("moment.duration()") });

  const exportsByName = {
    Component,
    Plugin,
    Events: StubEvents,
    View,
    ItemView,
    FileView: class FileView extends ItemView {},
    TextFileView: class TextFileView extends ItemView {},
    EditableFileView: class EditableFileView extends ItemView {},
    MarkdownView: class MarkdownView extends ItemView {},
    MarkdownPreviewView: class MarkdownPreviewView extends MarkdownRenderChild {},
    MarkdownRenderChild,
    MarkdownRenderer: class MarkdownRenderer extends MarkdownRenderChild {
      static async render(app, markdown, element) {
        element?.setText?.(String(markdown ?? ""));
      }
      static async renderMarkdown(markdown, element) {
        element?.setText?.(String(markdown ?? ""));
      }
    },
    Modal,
    SuggestModal: class SuggestModal extends Modal {},
    FuzzySuggestModal: class FuzzySuggestModal extends Modal {},
    PopoverSuggest: class PopoverSuggest {
      constructor(app) {
        this.app = app;
      }
    },
    AbstractInputSuggest: class AbstractInputSuggest {
      constructor(app, inputEl) {
        this.app = app;
        this.inputEl = inputEl;
      }
    },
    EditorSuggest,
    HoverPopover,
    Notice,
    Setting,
    SettingGroup: class SettingGroup {
      constructor(containerEl) {
        this.containerEl = containerEl;
      }
      setHeading() {
        return this;
      }
      addSetting(callback) {
        callback?.(new Setting(this.containerEl));
        return this;
      }
    },
    PluginSettingTab,
    SettingTab: PluginSettingTab,
    Menu,
    MenuItem: class MenuItem {},
    MenuSeparator: class MenuSeparator {},
    Scope,
    Keymap: { isModEvent: () => false, isModifier: () => false },
    Platform: { isDesktop: true, isDesktopApp: true, isMobile: false, isMobileApp: false, isMacOS: true, isWin: false, isLinux: false, isIosApp: false, isAndroidApp: false, isPhone: false, isTablet: false, isSafari: false, resourcePathPrefix: "app://local/" },
    TAbstractFile,
    TFile,
    TFolder,
    FileSystemAdapter: class FileSystemAdapter {},
    WorkspaceLeaf: class WorkspaceLeaf {},
    WorkspaceItem: class WorkspaceItem {},
    WorkspaceSplit: class WorkspaceSplit {},
    WorkspaceRoot: class WorkspaceRoot {},
    WorkspaceSidedock: class WorkspaceSidedock {},
    BaseComponent,
    ValueComponent,
    ButtonComponent: InputComponent,
    ExtraButtonComponent: InputComponent,
    ToggleComponent: InputComponent,
    TextComponent: InputComponent,
    TextAreaComponent: InputComponent,
    SearchComponent: InputComponent,
    DropdownComponent: InputComponent,
    SliderComponent: InputComponent,
    ColorComponent: InputComponent,
    MomentFormatComponent: InputComponent,
    ProgressBarComponent: InputComponent,
    requestUrl: requestNetwork("requestUrl"),
    request: requestNetwork("request"),
    normalizePath,
    debounce,
    setIcon: element => element,
    getIcon: () => null,
    addIcon() {},
    removeIcon() {},
    getIconIds: () => [],
    setTooltip() {},
    displayTooltip() {},
    sanitizeHTMLToDom: html => {
      const fragment = host.document.createDocumentFragment();
      fragment.appendChild(host.document.createTextNode(String(html ?? "").replace(/<[^>]*>/g, "")));
      return fragment;
    },
    htmlToMarkdown: html => String(html ?? ""),
    parseYaml: () => ({}),
    stringifyYaml: () => "",
    parseFrontMatterAliases: () => [],
    parseFrontMatterTags: () => [],
    parseFrontMatterEntry: () => null,
    parseFrontMatterStringArray: () => [],
    getFrontMatterInfo: () => ({ exists: false, frontmatter: "", from: 0, to: 0, contentStart: 0 }),
    getAllTags: () => [],
    parseLinktext: linktext => ({ path: String(linktext ?? ""), subpath: "" }),
    resolveSubpath: () => null,
    getLinkpath: linktext => String(linktext ?? ""),
    stripHeading: text => String(text ?? ""),
    stripHeadingForLink: text => String(text ?? ""),
    prepareFuzzySearch: () => () => null,
    prepareSimpleSearch: () => () => null,
    prepareQuery: query => ({ query }),
    fuzzySearch: () => null,
    renderMatches() {},
    renderResults() {},
    sortSearchResults() {},
    renderMath: () => host.document.createElement("span"),
    finishRenderMath: async () => {},
    loadMathJax: async () => {},
    loadPrism: async () => permissiveStub("prism"),
    loadPdfJs: async () => permissiveStub("pdfjs"),
    loadMermaid: () => {
      record.mermaidLoads += 1;
      return io.issue("script", "loadMermaid lib/pele.min.js", () => permissiveStub("mermaid"));
    },
    arrayBufferToBase64: buffer => Buffer.from(buffer).toString("base64"),
    base64ToArrayBuffer: text => Uint8Array.from(Buffer.from(String(text), "base64")).buffer,
    arrayBufferToHex: buffer => Buffer.from(buffer).toString("hex"),
    hexToArrayBuffer: text => Uint8Array.from(Buffer.from(String(text), "hex")).buffer,
    iterateCacheRefs() {},
    iterateRefs() {},
    getBlobArrayBuffer: async blob => blob.arrayBuffer(),
    requireApiVersion: () => true,
    apiVersion: STUB_OBSIDIAN_API_VERSION,
    moment,
    getLanguage: () => "zh",
    editorEditorField: permissiveStub("editorEditorField"),
    editorInfoField: permissiveStub("editorInfoField"),
    editorLivePreviewField: permissiveStub("editorLivePreviewField"),
    editorViewField: permissiveStub("editorViewField"),
    livePreviewState: permissiveStub("livePreviewState"),
  };
  return new Proxy(exportsByName, {
    get(target, property) {
      if (property in target) return target[property];
      if (property === "then" || typeof property === "symbol" || property === "__esModule" || property === "default") return undefined;
      record.unknownObsidianExports.add(String(property));
      return permissiveStub(`obsidian.${String(property)}`);
    },
  });
}

function createApp({ host, manifest }) {
  const { document, io, disk, record } = host;
  const vaultPathOf = file => (typeof file === "string" ? file : file?.path ?? "");
  const adapterRead = (name, targetPath) => io.issue("adapter", `${name} ${targetPath}`, () => {
    const relativePath = disk.relative(targetPath);
    if (!disk.isFile(relativePath)) throw notFoundError(name, targetPath);
    return disk.files.get(relativePath);
  });
  const adapterWrite = (name, targetPath, content) => {
    record.fileWrites.push(`${name} ${targetPath}`);
    return io.issue("adapter", `${name} ${targetPath}`, () => {
      if (typeof content === "string") disk.files.set(disk.relative(targetPath), content);
    });
  };
  const adapter = {
    basePath: STUB_VAULT_BASE_PATH,
    getBasePath: () => STUB_VAULT_BASE_PATH,
    getName: () => "orbit-budget-vault",
    getFullPath: targetPath => `${STUB_VAULT_BASE_PATH}/${targetPath}`,
    getFilePath: targetPath => `file://${STUB_VAULT_BASE_PATH}/${targetPath}`,
    getResourcePath: targetPath => `app://local${STUB_VAULT_BASE_PATH}/${targetPath}`,
    exists: targetPath => io.issue("adapter", `exists ${targetPath}`, () => {
      const relativePath = disk.relative(targetPath);
      return disk.isFile(relativePath) || disk.isFolder(relativePath);
    }),
    stat: targetPath => io.issue("adapter", `stat ${targetPath}`, () => disk.stat(disk.relative(targetPath))),
    list: targetPath => io.issue("adapter", `list ${targetPath}`, () => {
      const relativePath = disk.relative(targetPath);
      if (!disk.isFolder(relativePath)) throw notFoundError("scandir", targetPath);
      return disk.list(relativePath);
    }),
    read: targetPath => adapterRead("read", targetPath),
    readBinary: targetPath => adapterRead("readBinary", targetPath).then(text => Uint8Array.from(Buffer.from(text)).buffer),
    write: (targetPath, content) => adapterWrite("write", targetPath, content),
    writeBinary: targetPath => adapterWrite("writeBinary", targetPath),
    append: targetPath => adapterWrite("append", targetPath),
    process: targetPath => adapterWrite("process", targetPath),
    mkdir: targetPath => adapterWrite("mkdir", targetPath),
    remove: targetPath => adapterWrite("remove", targetPath),
    rmdir: targetPath => adapterWrite("rmdir", targetPath),
    rename: targetPath => adapterWrite("rename", targetPath),
    copy: targetPath => adapterWrite("copy", targetPath),
    trashSystem: targetPath => adapterWrite("trashSystem", targetPath),
    trashLocal: targetPath => adapterWrite("trashLocal", targetPath),
  };
  const obsidian = host.obsidian;
  const root = new obsidian.TFolder("/");
  root.name = "";
  const vault = Object.assign(new StubEvents(), {
    adapter,
    configDir: ".obsidian",
    getName: () => "orbit-budget-vault",
    getRoot: () => root,
    getAbstractFileByPath: () => null,
    getFileByPath: () => null,
    getFolderByPath: targetPath => (targetPath === "/" || targetPath === "" ? root : null),
    getMarkdownFiles: () => [],
    getFiles: () => [],
    getAllLoadedFiles: () => [root],
    getAllFolders: () => [],
    getConfig: () => null,
    setConfig() {},
    getAvailablePath: (base, extension) => `${base}.${extension}`,
    getResourcePath: file => `app://local/${vaultPathOf(file)}`,
    exists: targetPath => adapter.exists(targetPath),
    readRaw: targetPath => adapter.read(targetPath),
    read: file => adapter.read(vaultPathOf(file)),
    cachedRead: file => adapter.read(vaultPathOf(file)),
    readBinary: file => adapter.readBinary(vaultPathOf(file)),
    readConfigJson: name => io.issue("adapter", `readConfigJson ${name}`, () => null),
    writeConfigJson: name => adapterWrite("writeConfigJson", name),
    readPluginData: directory => io.issue("adapter", `readPluginData ${directory}/data.json`, () => ({})),
    writePluginData: directory => adapterWrite("writePluginData", `${directory}/data.json`),
    create: file => adapterWrite("create", vaultPathOf(file)),
    createBinary: file => adapterWrite("createBinary", vaultPathOf(file)),
    createFolder: file => adapterWrite("createFolder", vaultPathOf(file)),
    modify: file => adapterWrite("modify", vaultPathOf(file)),
    modifyBinary: file => adapterWrite("modifyBinary", vaultPathOf(file)),
    append: file => adapterWrite("appendFile", vaultPathOf(file)),
    process: file => adapterWrite("processFile", vaultPathOf(file)),
    delete: file => adapterWrite("delete", vaultPathOf(file)),
    trash: file => adapterWrite("trash", vaultPathOf(file)),
    rename: file => adapterWrite("renameFile", vaultPathOf(file)),
    copy: file => adapterWrite("copyFile", vaultPathOf(file)),
  });
  const workspaceContainer = document.body.createDiv({ cls: "workspace" });
  const ribbonContainer = workspaceContainer.createDiv({ cls: "workspace-ribbon side-dock-ribbon mod-left" });
  const statusBarContainer = document.body.createDiv({ cls: "status-bar" });
  const split = side => ({ containerEl: workspaceContainer.createDiv({ cls: `workspace-split mod-${side}-split` }), collapsed: side !== "root", children: [], collapse() {}, expand() {}, toggle() {} });
  const leaf = () => ({ view: null, app: null, containerEl: document.createElement("div"), getViewState: () => ({ type: "empty" }), setViewState: async () => {}, openFile: async () => {}, detach() {}, getRoot: () => null, getContainer: () => null, isDeferred: false, loadIfDeferred: async () => {} });
  const protocolHandlers = new Map();
  const hoverLinkSources = {};
  const editorExtensions = new Set();
  const suggests = new Set();
  const workspace = Object.assign(new StubEvents(), {
    layoutReady: false,
    containerEl: workspaceContainer,
    rootSplit: split("root"),
    leftSplit: split("left"),
    rightSplit: split("right"),
    floatingSplit: { children: [] },
    leftRibbon: {
      containerEl: ribbonContainer,
      addRibbonItemButton(id, icon, title, callback) {
        const element = ribbonContainer.createDiv({ cls: "side-dock-ribbon-action", attr: { "aria-label": title, "data-ribbon-id": id } });
        element.addEventListener("click", callback);
        return element;
      },
      removeRibbonAction() {},
    },
    rightRibbon: { containerEl: document.createElement("div"), addRibbonItemButton: () => document.createElement("div"), removeRibbonAction() {} },
    activeLeaf: null,
    activeEditor: null,
    hoverLinkSources,
    protocolHandler: {
      register: (action, handler) => protocolHandlers.set(action, handler),
      unregister: action => protocolHandlers.delete(action),
    },
    editorSuggest: { suggests: [], addSuggest: suggest => suggests.add(suggest), removeSuggest: suggest => suggests.delete(suggest) },
    layoutReadyCallbacks: [],
    onLayoutReady(callback) {
      if (this.layoutReady) callback();
      else this.layoutReadyCallbacks.push(callback);
    },
    getLeavesOfType: () => [],
    getActiveViewOfType: () => null,
    getActiveFile: () => null,
    getLastOpenFiles: () => [],
    getLeafById: () => null,
    getMostRecentLeaf: () => null,
    getGroupLeaves: () => [],
    getLeaf: () => leaf(),
    getRightLeaf: () => leaf(),
    getLeftLeaf: () => leaf(),
    createLeafBySplit: () => leaf(),
    createLeafInParent: () => leaf(),
    ensureSideLeaf: async () => leaf(),
    revealLeaf: async () => {},
    setActiveLeaf() {},
    iterateAllLeaves() {},
    iterateRootLeaves() {},
    detachLeavesOfType() {},
    getLayout: () => ({}),
    changeLayout: async () => {},
    requestSaveLayout: Object.assign(() => {}, { run() {}, cancel() {} }),
    registerHoverLinkSource: (id, info) => {
      hoverLinkSources[id] = info;
    },
    unregisterHoverLinkSource: id => {
      delete hoverLinkSources[id];
    },
    registerEditorExtension: extension => editorExtensions.add(extension),
    unregisterEditorExtension: extension => editorExtensions.delete(extension),
    updateOptions() {},
    openLinkText: async () => {},
    openPopoutLeaf: () => leaf(),
    moveLeafToPopout: () => leaf(),
    duplicateLeaf: async () => leaf(),
  });
  const metadataCache = Object.assign(new StubEvents(), {
    initialized: false,
    resolvedLinks: {},
    unresolvedLinks: {},
    getFileCache: () => null,
    getCache: () => null,
    getFirstLinkpathDest: () => null,
    getLinkpathDest: () => [],
    fileToLinktext: file => vaultPathOf(file),
    isUserIgnored: () => false,
    getTags: () => ({}),
    getBacklinksForFile: () => ({ data: new Map(), keys: () => [] }),
  });
  const viewRegistry = Object.assign(new StubEvents(), {
    viewByType: {},
    typeByExtension: {},
    registerView(type, factory) {
      this.viewByType[type] = factory;
    },
    unregisterView(type) {
      delete this.viewByType[type];
    },
    registerExtensions(extensions, type) {
      for (const extension of extensions) this.typeByExtension[extension] = type;
    },
    unregisterExtensions(extensions) {
      for (const extension of extensions) delete this.typeByExtension[extension];
    },
    getViewCreatorByType(type) {
      return this.viewByType[type] ?? null;
    },
    getTypeByExtension(extension) {
      return this.typeByExtension[extension];
    },
    isExtensionRegistered(extension) {
      return Object.hasOwn(this.typeByExtension, extension);
    },
  });
  const localStorageValues = new Map();
  const app = {
    appId: "orbit-budget",
    title: "orbit-budget-vault",
    isMobile: false,
    lastEvent: null,
    vault,
    workspace,
    metadataCache,
    viewRegistry,
    statusBar: { containerEl: statusBarContainer, registerStatusBarItem: () => statusBarContainer.createDiv({ cls: "status-bar-item" }) },
    commands: {
      commands: {},
      editorCommands: {},
      addCommand(command) {
        this.commands[command.id] = command;
      },
      removeCommand(id) {
        delete this.commands[id];
      },
      executeCommandById: () => false,
      findCommand(id) {
        return this.commands[id];
      },
      listCommands() {
        return Object.values(this.commands);
      },
    },
    setting: { pluginTabs: [], settingTabs: [], addSettingTab(tab) { this.pluginTabs.push(tab); }, removeSettingTab(tab) { this.pluginTabs = this.pluginTabs.filter(item => item !== tab); }, open() {}, close() {}, openTabById() {} },
    plugins: {
      plugins: {},
      manifests: { [manifest.id]: manifest },
      enabledPlugins: new Set([manifest.id]),
      getPlugin(id) {
        return this.plugins[id] ?? null;
      },
      isEnabled: () => true,
      enablePlugin: async () => {},
      disablePlugin: async () => {},
      enablePluginAndSave: async () => {},
      disablePluginAndSave: async () => {},
      loadManifests: async () => {},
      getPluginFolder: () => ".obsidian/plugins",
    },
    internalPlugins: { plugins: {}, config: {}, getPluginById: () => null, getEnabledPluginById: () => null, getEnabledPlugins: () => [] },
    fileManager: {
      processFrontMatter: file => adapterWrite("processFrontMatter", vaultPathOf(file)),
      renameFile: file => adapterWrite("renameFile", vaultPathOf(file)),
      trashFile: file => adapterWrite("trashFile", vaultPathOf(file)),
      generateMarkdownLink: file => `[[${vaultPathOf(file)}]]`,
      getNewFileParent: () => root,
      getAvailablePathForAttachment: async name => name,
    },
    keymap: { pushScope() {}, popScope() {}, getRootScope: () => new obsidian.Scope() },
    scope: new obsidian.Scope(),
    hotkeyManager: { getHotkeys: () => [], getDefaultHotkeys: () => [], customKeys: {}, bakedIds: [] },
    customCss: { styleEl: document.head.createEl("style"), enabledSnippets: new Set(), snippets: [], theme: "", setCssEnabledStatus() {}, readSnippets: async () => {} },
    dom: { appContainerEl: document.body, workspaceEl: workspaceContainer },
    loadLocalStorage(key) {
      record.localStorageReads.push(String(key));
      return localStorageValues.has(key) ? localStorageValues.get(key) : null;
    },
    saveLocalStorage(key, value) {
      if (value === null || value === undefined) localStorageValues.delete(key);
      else localStorageValues.set(key, value);
    },
    getTheme: () => "obsidian",
    isDarkMode: () => false,
    getAppTitle: () => "Obsidian",
    openWithDefaultApp: async () => {},
    showInFolder: async () => {},
    nextFrame: callback => host.clock.requestAnimationFrame(callback),
  };
  printsAs(app, describeApp);
  return new Proxy(app, {
    get(target, property) {
      if (property in target) return target[property];
      if (typeof property === "string" && property !== "then" && property !== "toJSON") record.unknownHostProperties.add(`app.${property}`);
      return undefined;
    },
  });
}

class StubObserverRegistry {
  constructor() {
    this.live = new Set();
  }
  classFor(kind) {
    const registry = this;
    return class StubObserver {
      constructor(callback) {
        this.kind = kind;
        this.callback = callback;
        this.targets = new Set();
      }
      observe(target) {
        this.targets.add(target);
        registry.live.add(this);
      }
      unobserve(target) {
        this.targets.delete(target);
        if (!this.targets.size) registry.live.delete(this);
      }
      disconnect() {
        this.targets.clear();
        registry.live.delete(this);
      }
      takeRecords() {
        return [];
      }
    };
  }
}

function installGlobal(name, value) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true, enumerable: false });
}

export function freezeDate(baseMs, elapsedMs = () => 0) {
  const RealDate = Date;
  class FrozenDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(baseMs + elapsedMs());
      else super(...args);
    }
    static now() {
      return baseMs + elapsedMs();
    }
  }
  installGlobal("Date", FrozenDate);
  return () => installGlobal("Date", RealDate);
}

export function createBundleHost({ folder, obsidianRoot = OBSIDIAN_ROOT }) {
  const manifest = JSON.parse(nodeFs.readFileSync(nodePath.join(obsidianRoot, folder, "manifest.json"), "utf8"));
  const pluginManifest = { ...manifest, dir: `.obsidian/plugins/${manifest.id}` };
  const registry = createListenerRegistry();
  const document = createStubDocument(registry);
  const clock = createFakeClock();
  const io = createIoQueue();
  const record = createRecorder();
  const disk = new StubDisk({ ...STUB_DISK_FILES, [`${pluginManifest.dir}/data.json`]: "{}\n", [`${pluginManifest.dir}/manifest.json`]: JSON.stringify(manifest) });
  const observers = new StubObserverRegistry();
  const mediaQueries = new Set();
  const host = { folder, manifest: pluginManifest, registry, document, clock, io, record, disk, observers, mediaQueries, notices: [], postProcessors: new Set(), codeBlockProcessors: new Map() };
  host.obsidian = createObsidianModule({ host });
  host.fs = createFakeFs({ disk, io, record });
  host.childProcess = createFakeChildProcess({ io, record });
  host.os = createFakeOs();
  host.networkModules = new Map([...NETWORK_NODE_MODULES].map(name => [name, createFakeNetworkModule(name, { io, record })]));
  host.codeMirror = new Map();
  host.electron = permissiveStub("electron", label => record.electronCalls.push(label));
  host.require = specifier => {
    const text = String(specifier);
    if (text === "obsidian") return host.obsidian;
    if (text === "electron") return host.electron;
    if (text.startsWith("@codemirror/") || text.startsWith("@lezer/")) {
      if (!host.codeMirror.has(text)) host.codeMirror.set(text, permissiveStub(text));
      return host.codeMirror.get(text);
    }
    const bare = bareModuleName(text);
    if (bare === "fs") return host.fs;
    if (bare === "fs/promises") return host.fs.promises;
    if (bare === "child_process") return host.childProcess;
    if (bare === "os") return host.os;
    if (NETWORK_NODE_MODULES.has(bare)) return host.networkModules.get(bare);
    if (bare === "dns/promises") return host.networkModules.get("dns").promises;
    if (PURE_NODE_MODULES.has(bare)) return nodeRequire(`node:${bare}`);
    throw new Error(`The budget host does not provide the module ${text}; extend test/helpers/bundle-host.mjs`);
  };
  host.app = null;
  return printsAs(host, describeHost);
}

export function installHostGlobals(host) {
  const { document, clock, registry, record, observers, io } = host;
  const window = globalThis;
  const windowTarget = new StubEventTarget(registry);
  document.defaultView = window;
  const localStorageValues = new Map();
  const storage = {
    getItem: key => {
      record.localStorageReads.push(String(key));
      return localStorageValues.has(String(key)) ? localStorageValues.get(String(key)) : null;
    },
    setItem: (key, value) => {
      localStorageValues.set(String(key), String(value));
    },
    removeItem: key => {
      localStorageValues.delete(String(key));
    },
    clear: () => localStorageValues.clear(),
    key: index => [...localStorageValues.keys()][index] ?? null,
    get length() {
      return localStorageValues.size;
    },
  };
  const performanceMarks = [];
  const fetchRecorder = (input) => {
    const url = typeof input === "string" ? input : input?.url ?? "";
    record.network.push(`fetch ${String(url).slice(0, 120)}`);
    return io.issue("network", `fetch ${String(url).slice(0, 120)}`, () => {
      throw new TypeError("Failed to fetch");
    });
  };
  const recordedConstructor = label => class RecordedConnection extends EventEmitter {
    constructor(url) {
      super();
      record.network.push(`${label} ${String(url).slice(0, 120)}`);
      this.readyState = 0;
    }
    addEventListener() {}
    removeEventListener() {}
    close() {}
    send() {}
    open() {}
    setRequestHeader() {}
    abort() {}
  };
  const globals = {
    window,
    self: window,
    top: window,
    parent: window,
    frames: window,
    opener: null,
    document,
    activeDocument: document,
    activeWindow: window,
    app: undefined,
    navigator: { language: "zh-CN", languages: ["zh-CN", "en"], userAgent: "Mozilla/5.0 (Macintosh) Obsidian/1.15.1 Electron/43.8.4", platform: "MacIntel", onLine: true, clipboard: { writeText: async () => {}, readText: async () => "" }, hardwareConcurrency: 8 },
    location: { href: "app://obsidian.md/index.html", origin: "app://obsidian.md", protocol: "app:", host: "obsidian.md", pathname: "/index.html", search: "", hash: "", reload() {} },
    localStorage: storage,
    sessionStorage: storage,
    innerWidth: STUB_VIEWPORT_WIDTH_PX,
    innerHeight: STUB_VIEWPORT_HEIGHT_PX,
    outerWidth: STUB_VIEWPORT_WIDTH_PX,
    outerHeight: STUB_VIEWPORT_HEIGHT_PX,
    devicePixelRatio: 2,
    screen: { width: STUB_VIEWPORT_WIDTH_PX, height: STUB_VIEWPORT_HEIGHT_PX, availWidth: STUB_VIEWPORT_WIDTH_PX, availHeight: STUB_VIEWPORT_HEIGHT_PX },
    addEventListener: (...args) => windowTarget.addEventListener(...args),
    removeEventListener: (...args) => windowTarget.removeEventListener(...args),
    dispatchEvent: event => windowTarget.dispatchEvent(event),
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clear,
    setInterval: clock.setInterval,
    clearInterval: clock.clear,
    setImmediate: clock.setImmediate,
    clearImmediate: clock.clear,
    requestAnimationFrame: clock.requestAnimationFrame,
    cancelAnimationFrame: clock.clear,
    requestIdleCallback: clock.requestIdleCallback,
    cancelIdleCallback: clock.clear,
    performance: {
      now: () => clock.nowMs,
      timeOrigin: 0,
      mark: (name, options) => {
        performanceMarks.push(String(name));
        return { name, startTime: clock.nowMs, detail: options?.detail ?? null };
      },
      measure: name => ({ name, duration: 0 }),
      getEntriesByType: () => [],
      getEntriesByName: () => [],
      clearMarks() {},
      clearMeasures() {},
    },
    getComputedStyle: element => element?.style ?? { getPropertyValue: () => "" },
    matchMedia: query => {
      const target = new StubEventTarget(registry);
      const list = { media: String(query), matches: false, onchange: null, addEventListener: (...args) => target.addEventListener(...args), removeEventListener: (...args) => target.removeEventListener(...args), addListener: listener => target.addEventListener("change", listener), removeListener: listener => target.removeEventListener("change", listener), target };
      host.mediaQueries.add(list);
      return list;
    },
    getSelection: () => document.getSelection(),
    scrollTo() {},
    focus() {},
    blur() {},
    open: () => null,
    close() {},
    print() {},
    alert() {},
    confirm: () => false,
    prompt: () => null,
    fetch: fetchRecorder,
    XMLHttpRequest: recordedConstructor("XMLHttpRequest"),
    WebSocket: recordedConstructor("WebSocket"),
    EventSource: recordedConstructor("EventSource"),
    Worker: recordedConstructor("Worker"),
    SharedWorker: recordedConstructor("SharedWorker"),
    Notification: Object.assign(class StubNotification {
      constructor(title) {
        host.notices.push(`notification ${title}`);
      }
      close() {}
    }, { permission: "default", requestPermission: async () => "default" }),
    Event: StubEvent,
    CustomEvent: StubEvent,
    KeyboardEvent: StubEvent,
    MouseEvent: StubEvent,
    PointerEvent: StubEvent,
    FocusEvent: StubEvent,
    InputEvent: StubEvent,
    WheelEvent: StubEvent,
    DragEvent: StubEvent,
    ClipboardEvent: StubEvent,
    UIEvent: StubEvent,
    EventTarget: StubEventTarget,
    Node: StubNode,
    Element: StubElement,
    HTMLElement: StubElement,
    HTMLDivElement: StubElement,
    HTMLSpanElement: StubElement,
    HTMLInputElement: StubElement,
    HTMLTextAreaElement: StubElement,
    HTMLSelectElement: StubElement,
    HTMLButtonElement: StubElement,
    HTMLAnchorElement: StubElement,
    HTMLImageElement: StubElement,
    HTMLCanvasElement: StubElement,
    HTMLStyleElement: StubElement,
    HTMLIFrameElement: StubElement,
    HTMLDetailsElement: StubElement,
    SVGElement: StubElement,
    SVGSVGElement: StubElement,
    Text: StubText,
    Comment: StubText,
    DocumentFragment: StubNode,
    Document: Object.getPrototypeOf(document).constructor,
    Range: class StubRange {},
    Selection: class StubSelection {},
    DOMParser: class StubDomParser {
      parseFromString(text) {
        const parsed = createStubDocument(registry);
        parsed.body.textContent = String(text ?? "").replace(/<[^>]*>/g, "");
        return parsed;
      }
    },
    Image: class StubImage extends StubElement {
      constructor() {
        super(registry, document, "img");
      }
    },
    MessageChannel: class StubMessageChannel {
      constructor() {
        const first = { onmessage: null, closed: false };
        const second = { onmessage: null, closed: false };
        for (const [port, peer] of [[first, second], [second, first]]) {
          port.postMessage = data => {
            if (port.closed) return;
            clock.setTimeout(() => {
              if (!peer.closed && typeof peer.onmessage === "function") peer.onmessage({ data });
            }, 0);
          };
          port.close = () => {
            port.closed = true;
          };
          port.start = () => {};
          port.addEventListener = (type, listener) => {
            if (type === "message") port.onmessage = listener;
          };
          port.removeEventListener = () => {
            port.onmessage = null;
          };
        }
        this.port1 = first;
        this.port2 = second;
      }
    },
    MutationObserver: observers.classFor("mutation"),
    ResizeObserver: observers.classFor("resize"),
    IntersectionObserver: observers.classFor("intersection"),
    PerformanceObserver: Object.assign(observers.classFor("performance"), { supportedEntryTypes: [] }),
    CSS: { escape: value => String(value).replace(/["\\]/g, "\\$&"), supports: () => true },
    createEl: (tag, options, callback) => createDetachedElement(document, tag, options, callback),
    createDiv: (options, callback) => createDetachedElement(document, "div", options, callback),
    createSpan: (options, callback) => createDetachedElement(document, "span", options, callback),
    createSvg: (tag, options, callback) => {
      const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
      if (options?.parent) options.parent.appendChild(element);
      callback?.(element);
      return element;
    },
    createFragment: callback => {
      const fragment = document.createDocumentFragment();
      callback?.(fragment);
      return fragment;
    },
    sleep: delayMs => new Promise(resolve => clock.setTimeout(resolve, delayMs)),
    nextFrame: () => new Promise(resolve => clock.requestAnimationFrame(resolve)),
    fish: selector => document.querySelector(selector),
    fishAll: selector => document.querySelectorAll(selector),
    isBoolean: value => typeof value === "boolean",
  };
  for (const [name, value] of Object.entries(globals)) installGlobal(name, value);
  host.window = window;
  host.windowTarget = windowTarget;
  host.performanceMarks = performanceMarks;
  host.app = createApp({ host, manifest: host.manifest });
  installGlobal("app", host.app);
  host.baselineDocumentNodes = nodesUnder(document);
  return host;
}

export function obsidianWrapper(source, id) {
  return `(function anonymous(require,module,exports){${source}\n})\n//# sourceURL=plugin:${id}\n`;
}

export function probedWrapper(source, id) {
  const probe = `\n;globalThis[${JSON.stringify(BOOT_PROBE_KEY)}] = () => (typeof __orbitCache === "undefined" ? null : [...__orbitCache.keys()]);\n;globalThis[${JSON.stringify(`${BOOT_PROBE_KEY}All`)}] = () => (typeof __orbitModules === "undefined" ? null : Object.keys(__orbitModules));`;
  return `(function anonymous(require,module,exports){${source}${probe}\n})\n//# sourceURL=plugin:${id}\n`;
}

export function evaluateBundle(host, source) {
  const pluginModule = { exports: {} };
  const evaluated = { exports: null, error: null, bootModules: null, bundledModules: null };
  installGlobal(BOOT_PROBE_KEY, null);
  installGlobal(`${BOOT_PROBE_KEY}All`, null);
  try {
    const wrapper = new vm.Script(probedWrapper(source, host.manifest.id), { filename: `plugin:${host.manifest.id}` }).runInThisContext();
    wrapper(host.require, pluginModule, pluginModule.exports);
  } catch (error) {
    evaluated.error = error;
  }
  evaluated.exports = pluginModule.exports;
  evaluated.bootModules = evaluatedModules();
  evaluated.bundledModules = typeof globalThis[`${BOOT_PROBE_KEY}All`] === "function" ? globalThis[`${BOOT_PROBE_KEY}All`]() : null;
  return evaluated;
}

export function evaluatedModules() {
  return typeof globalThis[BOOT_PROBE_KEY] === "function" ? globalThis[BOOT_PROBE_KEY]() : null;
}

export async function settle(host, promise, { countRounds = true } = {}) {
  let state = "pending";
  let failure = null;
  Promise.resolve(promise).then(() => {
    state = "resolved";
  }, error => {
    state = "rejected";
    failure = error;
  });
  let rounds = 0;
  let timerWaits = 0;
  for (let attempt = 0; attempt < IO_ROUND_LIMIT; attempt += 1) {
    await drainMicrotasks();
    if (state !== "pending") break;
    if (host.io.pending.length) {
      host.io.flush();
      if (countRounds) rounds += 1;
      continue;
    }
    if (!host.clock.advanceToNextTimer()) break;
    timerWaits += 1;
  }
  return { state, failure, rounds, timerWaits };
}

export async function drainBackground(host) {
  let rounds = 0;
  for (let attempt = 0; attempt < IO_ROUND_LIMIT; attempt += 1) {
    await drainMicrotasks();
    if (!host.io.pending.length) break;
    host.io.flush();
    rounds += 1;
  }
  await drainMicrotasks();
  return { rounds, exhausted: host.io.pending.length > 0 };
}

export async function runStartupToIdle(host) {
  const scheduler = host.app[STARTUP_SCHEDULER_KEY];
  let rounds = 0;
  let timerWaits = 0;
  for (let attempt = 0; attempt < IO_ROUND_LIMIT; attempt += 1) {
    await drainMicrotasks();
    if (host.io.pending.length) {
      host.io.flush();
      rounds += 1;
      continue;
    }
    if (typeof scheduler?.reached !== "function" || scheduler.reached("idle")) break;
    if (!host.clock.advanceToNextTimer()) break;
    timerWaits += 1;
  }
  await drainMicrotasks();
  return { rounds, timerWaits, idle: typeof scheduler?.reached === "function" ? scheduler.reached("idle") : null };
}

export function resourceSnapshot(host) {
  const { clock, registry, document, observers, mediaQueries } = host;
  const app = host.app;
  const appListeners = ["workspace", "vault", "metadataCache", "viewRegistry"].reduce((total, name) => total + (app[name]?.listenerCount?.() ?? 0), 0);
  let mediaQueryListeners = 0;
  for (const list of mediaQueries) mediaQueryListeners += list.target.listenerCount();
  return {
    intervals: clock.count("interval"),
    intervalPeriodsMs: clock.describe("interval"),
    timeouts: clock.count("timeout") + clock.count("immediate"),
    animationFrames: clock.count("frame"),
    idleCallbacks: clock.count("idle"),
    windowListeners: host.windowTarget.listenerCount(),
    windowListenerTypes: host.windowTarget.listenerTypes(),
    documentListeners: document.listenerCount(),
    documentListenerTypes: document.listenerTypes(),
    elementListeners: connectedListenerCount(registry, { window: host.windowTarget, document }) - host.windowTarget.listenerCount() - document.listenerCount(),
    mediaQueryListeners,
    appEventListeners: appListeners,
    observers: observers.live.size,
    fileWatchers: host.fs.watchers.size,
    documentNodesAdded: nodesUnder(document) - host.baselineDocumentNodes,
  };
}

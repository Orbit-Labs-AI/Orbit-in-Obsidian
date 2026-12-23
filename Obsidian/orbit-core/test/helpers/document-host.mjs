import { createRequire } from "node:module";
import { describeApp, printsAs } from "../../../orbit-testkit/print.mjs";

const require = createRequire(import.meta.url);
const layout = require("../../collab/store-layout.js");
const { openTaskStore } = require("../../collab/document-store.js");
const { PathMoves } = require("../../../orbit-collab-core/path-moves.js");

export const FOLDER = "Collaboration/records/tasks-db";
const DEVICES = Object.freeze({ alice: "11111111-1111-4111-8111-111111111111", bob: "22222222-2222-4222-8222-222222222222", carol: "33333333-3333-4333-8333-333333333333" });
const failure = (code, path) => Object.assign(new Error(`${code}: ${path}`), { code });

export const fileOf = (login, at = new Date().toISOString()) => `${FOLDER}/${at.slice(0, 7)}/${login}--${DEVICES[login]}.jsonl`;
export const lineOf = (login, path, patch, extra = {}) => `${JSON.stringify({ schema: 1, eventId: globalThis.crypto.randomUUID(), kind: "doc-meta", op: "update", path, at: new Date().toISOString(), seq: 1, actor: login, device: DEVICES[login], patch, ...extra })}\n`;
export const turns = async (count = 25) => { for (let turn = 0; turn < count; turn++) await new Promise(resolve => setImmediate(resolve)); };

export function createVault({ files = {}, pages = {} } = {}) {
  layout.setStoreRoot("Collaboration");
  layout.setLayout(2);
  const texts = new Map(), stats = new Map(), notes = new Map(Object.entries(pages));
  const hooks = { before: null };
  let tick = 0;
  const put = (path, text) => { texts.set(path, text); stats.set(path, { size: Buffer.byteLength(text), mtime: ++tick }); };
  for (const [path, text] of Object.entries(files)) put(path, text);
  const step = async (op, path, text) => { await hooks.before?.(op, path, text); };
  const present = path => texts.has(path) || [...texts.keys()].some(key => key.startsWith(`${path}/`));
  const adapter = {
    exists: async path => present(path),
    stat: async path => (stats.has(path) ? { ...stats.get(path) } : null),
    list: async path => {
      await step("list", path);
      if (!present(path)) throw failure("ENOENT", path);
      const below = [...texts.keys()].filter(key => key.startsWith(`${path}/`)).map(key => key.slice(path.length + 1));
      return { files: below.filter(rest => !rest.includes("/")).map(rest => `${path}/${rest}`), folders: [...new Set(below.filter(rest => rest.includes("/")).map(rest => `${path}/${rest.split("/")[0]}`))] };
    },
    read: async path => {
      await step("read", path);
      if (!texts.has(path)) throw failure("ENOENT", path);
      return texts.get(path);
    },
    append: async (path, text) => { await step("append", path, text); put(path, (texts.get(path) || "") + text); },
    write: async (path, text) => { await step("write", path, text); put(path, text); },
    mkdir: async () => {},
  };
  return { texts, notes, hooks, put, adapter, lines: () => [...texts].filter(([path]) => path.startsWith(FOLDER)).flatMap(([, text]) => text.split("\n").filter(Boolean)).map(line => { try { return JSON.parse(line); } catch { return line; } }) };
}

export function createHistory() {
  const shaOf = number => number.toString(16).padStart(40, "c"), commits = [{ sha: shaOf(1), parents: [], email: "", login: "alice", at: 0, changes: [] }];
  const position = sha => commits.findIndex(commit => commit.sha === sha), blob = "1".repeat(40);
  const commit = (changes, { by = "alice", at = new Date().toISOString(), on = [commits.at(-1).sha] } = {}) => {
    commits.push({ sha: shaOf(commits.length + 1), parents: on, email: `${by}@users.noreply.github.com`, login: by, at: Math.floor(Date.parse(at) / 1000) * 1000, changes });
    return commits.at(-1).sha;
  };
  return {
    rename: (from, to, options) => commit([{ status: "R", oldPath: from, path: to, oldBlob: blob, newBlob: blob }], options),
    remove: (path, options) => commit([{ status: "D", oldPath: path, oldBlob: blob }], options),
    add: (path, options) => commit([{ status: "A", path, newBlob: shaOf(commits.length + 1) }], options),
    merge: (on, options) => commit([], { ...options, on }),
    clone: () => {
      let head = commits.length;
      return {
        pull: () => { head = commits.length; }, available: async () => true, head: async () => commits[head - 1].sha, isAncestor: async () => true,
        changes: async (base, to) => commits.slice(position(base) + 1, position(to) + 1), dispose() {},
        graph: async (base, to) => commits.slice(position(base) + 1, position(to) + 1).reverse().map(({ sha, parents }) => [sha, parents]),
      };
    },
  };
}

export function openDevice(vault, login, { admins = [], adminsKnown = () => true, history = createHistory(), indexed = true, plugins = null, places, storage = new Map(), ...host } = {}) {
  const handlers = new Map(), told = [], warnings = [];
  const emitter = () => ({ on: (name, handler) => { handlers.set(name, [...(handlers.get(name) || []), handler]); return { name, handler }; }, offref: ref => { handlers.set(ref.name, (handlers.get(ref.name) || []).filter(handler => handler !== ref.handler)); } });
  const emit = (name, ...args) => { for (const handler of handlers.get(name) || []) handler(...args); };
  const app = {
    vault: { ...emitter(), adapter: vault.adapter, getAbstractFileByPath: path => (vault.notes.has(path) || vault.texts.has(path) ? { path } : null) },
    workspace: { ...emitter(), trigger: (name, detail) => { if (name === "orbit-documents:changed") told.push(detail.paths); emit(name, detail); } },
    metadataCache: { ...emitter(), getFileCache: file => (file && vault.notes.has(file.path) ? { frontmatter: vault.notes.get(file.path) } : null) },
    loadLocalStorage: key => structuredClone(storage.get(key) ?? null), saveLocalStorage: (key, value) => { storage.set(key, structuredClone(value)); },
    ...(plugins ? { plugins } : {}),
  };
  printsAs(app, describeApp);
  const git = history.clone(), index = new PathMoves({ app, git, index: null, places, actor: () => device.actor, onChange: () => emit("orbit-moves:changed") });
  const pull = async () => { git.pull(); await index.refresh(); };
  const device = { app, told, warnings, emit, git, index, pull, actor: login };
  if (indexed) void index.start();
  device.open = () => {
    const close = openTaskStore(app, {
      actor: () => device.actor, device: () => DEVICES[login], isAdmin: who => admins.includes(who), adminsKnown,
      moves: () => index, places: () => places, logger: { warn: (event, data) => warnings.push({ event, ...data }) }, ...host,
    });
    device.close = async () => { await close(); index.dispose(); };
    return device;
  };
  return device.open();
}

export function renamePage(vault, device, from, to) {
  vault.notes.set(to, vault.notes.get(from));
  vault.notes.delete(from);
  device.emit("rename", { path: to }, from);
}

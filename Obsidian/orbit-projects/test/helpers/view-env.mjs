import { createRequire } from "node:module";
import { renderEnv } from "../../../orbit-core/test/helpers/render-dom.mjs";
import { createMockApp, installObsidianMock } from "./mock-env.mjs";
import { createFakeGitHub } from "./fake-github.mjs";

installObsidianMock();
const require = createRequire(import.meta.url);
const obsidian = require("obsidian");

export const BASE = "https://api.github.com";
export const MANIFEST = Object.freeze({ id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects", version: "0.1.0" });
export const menus = [];

function children(owner) {
  if (!owner.componentChildren) owner.componentChildren = [];
  return owner.componentChildren;
}
function cleanups(owner) {
  if (!owner.componentCleanups) owner.componentCleanups = [];
  return owner.componentCleanups;
}

class Component {
  load() { this.loaded = true; }
  unload() {
    for (const child of children(this).splice(0)) child.unload?.();
    for (const cleanup of cleanups(this).splice(0)) cleanup();
    this.loaded = false;
  }
  addChild(child) { children(this).push(child); child.load?.(); return child; }
  removeChild(child) {
    const list = children(this), index = list.indexOf(child);
    if (index >= 0) list.splice(index, 1);
    child.unload?.();
    return child;
  }
  register(cleanup) { cleanups(this).push(cleanup); }
}

class Menu {
  constructor() { this.items = []; menus.push(this); }
  addItem(build) {
    const item = { title: "", icon: "", run: null, setTitle(value) { this.title = value; return this; }, setIcon(value) { this.icon = value; return this; }, onClick(run) { this.run = run; return this; }, setSection() { return this; } };
    build(item);
    this.items.push(item);
    return this;
  }
  addSeparator() { return this; }
  showAtPosition(position) { this.position = position; }
  showAtMouseEvent(event) { this.event = event; }
}

obsidian.Component ||= Component;
obsidian.Menu ||= Menu;
for (const name of ["addChild", "removeChild", "register"]) obsidian.ItemView.prototype[name] ||= Component.prototype[name];

const OrbitProjectsPlugin = require("../../src/plugin.js");
const auth = require("../../src/auth.js");
const { ProjectsView } = require("../../src/workspace-view.js");

export const BINDINGS = Object.freeze({ schema: 1, projects: { demo: { name: "Demo", folder: "Projects/Demo", repo: "o/r" } } });

export function identityApi(state) {
  return {
    version: 1,
    getActor: () => state.actor,
    isAdmin: login => Boolean(state.maintainer && login === state.actor),
    access: { can: () => ({ ok: true, enforced: true, owners: [state.actor] }) },
  };
}

const shimmed = new WeakSet();
function shimFocusWithin(env) {
  const proto = Object.getPrototypeOf(env.doc.createElement("div"));
  if (shimmed.has(proto)) return;
  shimmed.add(proto);
  const matches = proto.matches;
  const querySelectorAll = proto.querySelectorAll, querySelector = proto.querySelector;
  const scoped = selector => /^\s*:scope\s*>\s*/.exec(String(selector));
  proto.querySelectorAll = function querySelectorAllScoped(selector) {
    const match = scoped(selector);
    if (!match) return querySelectorAll.call(this, selector);
    const rest = String(selector).slice(match[0].length);
    return this.children.filter(child => child.matches(rest));
  };
  proto.querySelector = function querySelectorScoped(selector) {
    return scoped(selector) ? this.querySelectorAll(selector)[0] || null : querySelector.call(this, selector);
  };
  proto.matches = function matchesWithFocusWithin(selector) {
    const text = String(selector);
    if (!text.includes(":focus-within")) return matches.call(this, selector);
    const active = this.ownerDocument?.activeElement;
    const focused = Boolean(active && active !== this.ownerDocument.body && this.contains(active));
    const rest = text.split(",").map(part => part.trim()).filter(part => !part.includes(":focus-within"));
    return focused || (rest.length > 0 && matches.call(this, rest.join(", ")));
  };
}

const fragmentReady = new WeakSet();
function shimFragments(env) {
  const doc = env.doc, proto = Object.getPrototypeOf(doc.createElement("div"));
  if (!doc.createDocumentFragment) {
    doc.createDocumentFragment = () => {
      const fragment = doc.createElement("div");
      fragment.isFragment = true;
      return fragment;
    };
  }
  if (fragmentReady.has(proto)) return;
  fragmentReady.add(proto);
  const insertBefore = proto.insertBefore;
  proto.insertBefore = function insertFragmentChildren(node, reference) {
    if (!node?.isFragment) return insertBefore.call(this, node, reference);
    for (const child of [...node.childNodes]) insertBefore.call(this, child, reference ?? null);
    return node;
  };
}

export async function mountView({ app, plugin, fake = null, env = null, hidden = false, open = true, tab = "pulls", scope = "mine" } = {}) {
  const dom = env || renderEnv({ hidden });
  shimFocusWithin(dom);
  shimFragments(dom);
  const view = new ProjectsView({ app }, plugin);
  const container = dom.doc.createElement("div");
  const content = dom.doc.createElement("div");
  container.className = "workspace-leaf-content";
  content.className = "view-content";
  container.appendChild(content);
  dom.doc.body.appendChild(container);
  view.containerEl = container;
  view.contentEl = content;
  view.app = app;
  view.view.tab = tab;
  view.view.scope = scope;
  const harness = { env: dom, app, plugin, view, fake };
  harness.settle = rounds => settle(harness, rounds);
  harness.close = async () => {
    if (!view.closed) await view.onClose();
    plugin.onunload();
    await settle(harness, 20);
  };
  if (open) {
    try {
      view.onOpen();
      await harness.settle();
    } catch (error) {
      await harness.close().catch(() => null);
      throw error;
    }
  }
  return harness;
}

export async function createViewEnv({
  repos = {}, viewer = "alice", actor = viewer, connected = true, files = {}, fileStats = null, bindings = BINDINGS, identity = true,
  maintainer = false, hidden = false, fake = null, localStorage = {}, open = true, tab = "pulls", scope = "mine",
} = {}) {
  const server = fake || createFakeGitHub({ viewer, repos });
  const identityState = { actor, maintainer };
  const app = createMockApp({
    files: { "Tools/obsidian/projects.json": JSON.stringify(bindings), "Projects/Demo/README.md": "# Demo\n", ...files },
    fileStats,
    plugins: identity ? { "orbit-identity": { api: identityApi(identityState) } } : {},
    enabledPlugins: identity ? ["orbit-identity"] : [],
    data: connected ? { source: "token" } : null,
    localStorage,
  });
  if (connected) app.secretStorage.setSecret(auth.secretKeyFor(actor || viewer), JSON.stringify({ base: BASE, token: `ghp_token_of_${actor || viewer}` }));
  const plugin = new OrbitProjectsPlugin(app, { ...MANIFEST });
  await plugin.onload();
  plugin.http = server.request;
  const harness = await mountView({ app, plugin, fake: server, hidden, open, tab, scope });
  harness.identity = identityState;
  return harness;
}

export async function settle({ env, fake }, rounds = 400) {
  let quiet = 0;
  for (let round = 0; round < rounds; round++) {
    await new Promise(resolve => setImmediate(resolve));
    if (env.task()) { quiet = 0; continue; }
    const pending = env.pending();
    if (pending.frames) { env.frame(); quiet = 0; continue; }
    if (pending.idles) { env.idle(); quiet = 0; continue; }
    if (fake?.state?.inFlight) { quiet = 0; continue; }
    if (++quiet >= 4) return round;
  }
  return rounds;
}

export function rowsOf(view) {
  return view.bodyEl.querySelectorAll(".orbit-projects-row");
}

export function shownRows(view, tab = view.view.tab) {
  const list = view.bodyEl.querySelector(`.orbit-projects-list[data-list="${tab}"]`);
  return list ? list.querySelectorAll(".orbit-projects-row") : [];
}

export function apiCalls(fake) {
  return fake.log.filter(entry => entry.path !== "/user");
}

export function click(env, target) {
  const event = env.event("click", { bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

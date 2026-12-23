import assert from "node:assert/strict";
import { createNetwork } from "../../../orbit-testkit/network.mjs";
import { createObsidian } from "../../../orbit-testkit/obsidian.mjs";
import { extensionRegistrations } from "../../../orbit-testkit/obsidian/extensions.mjs";

export const ID = "orbit-tweet-card";
export const MANIFEST = { id: ID, name: "Orbit Cards", version: "0.0.11", dir: `.obsidian/plugins/${ID}` };
export const CACHE = `${MANIFEST.dir}/cache.json`;
export const PUBLIC = "93.184.216.34";

export const tokens = (...ranges) => ({
  resolveInner(pos, side) {
    const found = ranges.find(({ from, to }) => (side < 0 ? from < pos && to >= pos : from <= pos && to > pos));
    return { type: { name: found?.name || "Document" }, parent: null };
  },
});

export async function startCards(t, { addresses = { "example.org": PUBLIC, "x.example": PUBLIC, "cdn.syndication.twimg.com": PUBLIC, "publish.x.com": PUBLIC, "api.github.com": PUBLIC }, language = "en", cache = null, files, tree = tokens(), ...options } = {}) {
  const network = createNetwork({ addresses, clock: options.clock });
  const overrides = extensionRegistrations(), decorations = overrides["@codemirror/view"].Decoration;
  for (const kind of ["replace", "widget"]) decorations[kind] = spec => ({ kind, ...spec });
  overrides["@codemirror/language"].syntaxTree = () => tree;
  overrides["@codemirror/state"].RangeSetBuilder = class {
    items = [];
    add(from, to, value) {
      assert.ok(!this.items.length || from >= this.items.at(-1).from, "ranges must be added in order");
      this.items.push({ from, to, value });
    }
    finish() { return this.items; }
  };
  const host = createObsidian({ ...options, network, overrides, files: { ...files, ...(cache ? { [CACHE]: JSON.stringify({ schema: 1, entries: cache }) } : {}) } });
  host.app.plugins.plugins["orbit-personal"] = { settings: { language } };
  const sandbox = host.sandbox(), source = name => sandbox.source(`orbit-personal/plugins/${ID}/src/${name}.js`);
  await host.vault.load();
  const plugin = await host.load({ ...MANIFEST, Plugin: source("plugin") });
  t.after(async () => {
    if (host.app.plugins.plugins[ID]) await host.unload(ID);
    await plugin.store.writeQueue;
    await host.vault.adapter.queue(() => {});
    delete host.app.plugins.plugins["orbit-personal"];
    await host.dispose();
    assert.equal(network.pending(), 0, "no request is left in flight");
    host.clock.assertIdle();
  });
  const settled = () => host.clock.advance(0);
  const page = (url, title, extra = "") => network.route("GET", url, { headers: { "content-type": "text/html" }, body: `<html><head><title>${title}</title>${extra}</head><body>` });
  return Object.assign(host, { network, plugin, source, settled, page, said: () => host.notices.map(notice => notice.messageEl.textContent) });
}

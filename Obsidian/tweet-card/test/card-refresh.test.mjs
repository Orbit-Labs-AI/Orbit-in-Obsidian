import assert from "node:assert/strict";
import test from "node:test";
import { answer, cardUrl, projectSession } from "../../orbit-projects/test/helpers/project-session.mjs";
import { CACHE_PATH, ID, startCards } from "./cards.mjs";

test("refreshing a note keeps the complete X post and its original age on a text fallback, but not on deletion", async t => {
  const url = "https://x.com/reader/status/7";
  const { app, workspace, vault, plugin, network, clock, dom, source, disk } = await startCards(t, { files: { "Posts.md": url } });
  await workspace.loadLayout();
  const leaf = workspace.getLeaf();
  await leaf.openFile(vault.getFileByPath("Posts.md"));
  const syndication = url => url.hostname === "cdn.syndication.twimg.com";
  network.route("GET", syndication, { json: { id_str: "7", user: { name: "Reader", screen_name: "reader" }, text: "Full post", favorite_count: 25 } });
  const ref = source("registry").resolve(url, false);
  const host = dom.document.body.createDiv("tweet-card-host");
  plugin.mount(host, ref, null, { view: leaf.view.editor.cm });
  await clock.advance(0);
  const { fetched } = plugin.store.entries.get(ref.id);
  assert.equal(host.orbitCard.shown.data.likes, 25);
  await clock.advance(100);
  network.route("GET", syndication, { status: 429 });
  network.route("GET", url => url.hostname === "publish.x.com", { json: { html: "<blockquote><p>Text only</p></blockquote>", author_name: "Reader" } });
  const refresh = app.commands.findCommand(ID + ":refresh-cards");
  refresh.callback();
  assert.equal(host.orbitCard.shown.data.likes, 25);
  await clock.advance(0);
  assert.equal(network.calls.at(-1).url, "https://publish.x.com/oembed");
  assert.equal(host.orbitCard.shown.data.likes, 25);
  assert.match(host.textContent, /Full post/);
  await plugin.writeCache();
  const saved = JSON.parse(disk.text(CACHE_PATH)).entries[ref.id];
  assert.equal(saved.data.likes, 25);
  assert.equal(saved.fetched, fetched);
  assert.ok(!saved.partial);
  network.route("GET", syndication, { status: 404 });
  refresh.callback();
  await clock.advance(0);
  assert.equal(host.orbitCard.shown.state, "gone");
  await plugin.writeCache();
  assert.ok(!JSON.parse(disk.text(CACHE_PATH)).entries[ref.id]);
});

test("a GitHub card marked unavailable stays unavailable when the note reopens and recovers on refresh", async t => {
  const projects = await projectSession(t, () => answer({ number: 1, title: "Withdrawn", state: "open" }));
  const api = {
    connected: () => projects.plugin.connected(),
    lookup: url => projects.plugin.lookup(url),
    fetchCard: (url, options) => projects.plugin.fetchCard(url, options),
  };
  const { plugin, dom, source, app, clock } = await startCards(t, { plugins: { "orbit-projects": { api } } });
  projects.app.workspace.on("orbit-projects:changed", detail => app.workspace.trigger("orbit-projects:changed", detail));
  const ref = source("registry").resolve(cardUrl, true);
  const mount = async () => {
    const host = dom.document.body.createDiv("tweet-card-host");
    plugin.mount(host, ref, null, { view: {} });
    await clock.advance(0);
    return host;
  };
  const note = '[Issue](' + cardUrl + ' "card")';
  const first = await mount();
  assert.equal(first.orbitCard.shown.data.title, "Withdrawn");
  projects.request = () => answer({}, 410);
  plugin.refreshCardsOf(note);
  await clock.advance(0);
  assert.equal(first.orbitCard.shown.state, "gone");
  plugin.unwatch(first);
  first.remove();
  const second = await mount();
  assert.equal(second.orbitCard.shown.state, "gone");
  assert.ok(!second.textContent.includes("Withdrawn"));
  assert.equal(projects.calls.length, 2);
  projects.request = () => answer({ number: 1, title: "Restored", state: "open" });
  plugin.refreshCardsOf(note);
  await clock.advance(0);
  assert.equal(second.orbitCard.shown.data.title, "Restored");
  assert.equal(projects.calls.length, 3);
});

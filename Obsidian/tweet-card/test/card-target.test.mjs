import assert from "node:assert/strict";
import test from "node:test";
import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";
import { startCards } from "./cards.mjs";

for (const [kind, url] of [
  ["GitHub", "https://github.com/owner/repo/pull/12#discussion_r10"],
  ["web", "https://example.org/report#chapter-"],
]) {
  test("a " + kind + " fragment change reuses the cache but not the old link or its actions", async t => {
    const { plugin, dom, source } = await startCards(t);
    plugin.setOffline(true);
    const { resolve } = source("registry");
    const { CardWidget } = source("live-preview");
    const before = resolve(url + "1", true), after = resolve(url + "2", true);
    assert.equal(after.id, before.id);
    const editor = createEditor({ text: '[Review|400](' + after.url + ' "card")', livePreview: true });
    const view = editor.cm;
    view.state.field = () => ({ file: null });
    view.posAtDOM = () => 0;
    view.requestMeasure = () => {};
    const first = new CardWidget(plugin, before, 400);
    const second = new CardWidget(plugin, after, 400);
    const host = first.toDOM(view);
    dom.document.body.appendChild(host);
    assert.deepEqual([second.eq(first), second.updateDOM(host, view)], [false, false]);
    first.destroy(host);
    host.remove();
    const fresh = second.toDOM(view);
    dom.document.body.appendChild(fresh);
    assert.equal(fresh.querySelector("a").getAttribute("href"), after.url);
    assert.equal(new CardWidget(plugin, after, 480).updateDOM(fresh, view), true);
    assert.equal(await plugin.switchCard(fresh, false), true);
    assert.equal(editor.getValue(), "[Review](" + after.url + ")");
    second.destroy(fresh);
  });
}

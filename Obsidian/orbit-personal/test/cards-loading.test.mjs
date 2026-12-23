import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";
import { CACHE, ID, startCards } from "./helpers/cards.mjs";

const URL_A = "https://example.org/a";
const POST = "https://x.com/reader/status/12345";
const HOUR = 3600e3;
const isSyndication = url => url.hostname === "cdn.syndication.twimg.com", isOembed = url => url.hostname === "publish.x.com";
const web = (title, extra = {}) => ({ kind: "web", url: URL_A, site: "example.org", title, description: "", image: "", ...extra });
const seen = async kit => { await kit.clock.advance(40); };

function mounted(kit, url = URL_A, onResize = null) {
  const host = kit.dom.document.body.createDiv("orbit-card-host");
  kit.dom.place(host, { top: 10, left: 0, width: 500, height: 120 });
  kit.plugin.mount(host, url, null, onResize);
  return host;
}
const title = host => host.querySelector(".orbit-card__title, .orbit-card__text")?.textContent;
const request = (kit, operation, args) => kit.plugin.api.request({ operation, args });

describe("a card that this device has kept", () => {
  it("stays when the page cannot be reached, when it is old and when the person refreshes it", async t => {
    const kit = await startCards(t, { cache: [[URL_A, { card: web("Kept"), fetched: 1 }]], files: { "Note.md": `[A](${URL_A} "card")\n` } });
    kit.network.route("GET", URL_A, { status: 503 });
    const host = mounted(kit);
    assert.equal(title(host), "Kept");
    await seen(kit);
    assert.equal(kit.network.calls.length, 1);
    assert.equal(title(host), "Kept");
    await request(kit, "cards.refresh", { path: "Note.md" });
    const again = mounted(kit);
    await seen(kit);
    assert.equal(kit.network.calls.length, 2, "the refresh asked the page again");
    assert.equal(title(again), "Kept");
    mounted(kit);
    await seen(kit);
    assert.equal(kit.network.calls.length, 2, "a page that just failed is not asked for every card");
    kit.page(URL_A, "New");
    await kit.clock.advance(61e3);
    const later = mounted(kit);
    await seen(kit);
    assert.equal(title(later), "New");
  });

  it("is replaced by the notice that the page is gone, for 404 and for 410", async t => {
    for (const status of [404, 410]) {
      const kit = await startCards(t, { cache: [[URL_A, { card: web("Kept"), fetched: 1 }]] });
      kit.network.route("GET", URL_A, { status });
      const host = mounted(kit);
      await seen(kit);
      assert.match(host.textContent, /Content is unavailable/, String(status));
      await kit.plugin.store.writeQueue;
      assert.deepEqual(JSON.parse(kit.disk.text(CACHE)).entries, []);
    }
  });

  it("keeps the complete X post when a refresh gets only its text", async t => {
    const kit = await startCards(t);
    const full = { json: { id_str: "12345", text: "Complete", user: { name: "Reader", screen_name: "reader" }, mediaDetails: [{ media_url_https: "https://pbs.twimg.com/media/a.jpg" }] } };
    const closeFull = kit.network.route("GET", isSyndication, full);
    await kit.plugin.store.resolve(POST);
    closeFull();
    kit.network.route("GET", isSyndication, { status: 429 });
    kit.network.route("GET", isOembed, { json: { author_name: "Reader", html: "<p>Only the text</p>" } });
    await request(kit, "cards.refresh", { url: POST });
    const host = mounted(kit, POST);
    await seen(kit);
    assert.equal(title(host), "Complete");
    assert.equal(host.querySelectorAll("img").length, 1);
    await kit.clock.advance(61e3);
    kit.network.route("GET", isSyndication, { json: { ...full.json, text: "Edited" } });
    const later = mounted(kit, POST);
    await seen(kit);
    assert.equal(title(later), "Edited", "the post is asked for again soon");
  });

  it("is asked for again after the computer's clock was set back", async t => {
    const kit = await startCards(t);
    kit.network.route("GET", URL_A, { status: 503 }, { times: 1 });
    assert.equal((await kit.plugin.store.resolve(URL_A)).state, "error");
    kit.clock.setWallClock(kit.clock.now() - HOUR);
    kit.page(URL_A, "Back");
    assert.equal((await kit.plugin.store.resolve(URL_A)).card?.title, "Back");
    kit.clock.setWallClock(kit.clock.now() - HOUR);
    assert.equal(kit.plugin.store.peek(URL_A).stale, true);
  });

  it("is one card for the note's address and for the address that Obsidian shows", async t => {
    const kit = await startCards(t);
    kit.page("https://example.org/", "Home");
    await kit.plugin.store.resolve("https://example.org");
    assert.equal(kit.plugin.store.peek("https://example.org/").card.title, "Home");
  });
});

describe("a page that never finishes", () => {
  it("ends as a card with Retry instead of loading for ever", async t => {
    const kit = await startCards(t);
    let state = "loading";
    kit.plugin.store.resolve(URL_A, () => new Promise(() => {})).then(result => { state = result.state; });
    await kit.clock.advance(21e3);
    assert.equal(state, "error");
  });
});

describe("Offline mode", () => {
  it("drops what is under way, keeps the cards of this device and loads no picture", async t => {
    const picture = "https://pbs.twimg.com/a.jpg", kit = await startCards(t, { cache: [[URL_A, { card: web("Kept", { image: picture }), fetched: 1 }]] });
    const gate = Promise.withResolvers();
    kit.network.route("GET", "https://example.org/slow", async () => { await gate.promise; return { status: 200, body: "<title>Slow</title>" }; });
    const slow = mounted(kit, "https://example.org/slow");
    await seen(kit);
    kit.app.commands.findCommand(`${ID}:toggle-offline`).callback();
    assert.match(kit.said().at(-1), /: on$/i);
    gate.resolve();
    await seen(kit);
    assert.equal(kit.plugin.store.map.size, 1, "an answer that comes too late is not kept");
    assert.equal(kit.plugin.store.failures.size, 0);
    assert.equal(kit.network.pending(), 0);
    assert.match(slow.textContent, /Offline mode/);
    await request(kit, "cards.refresh", { url: URL_A });
    const kept = mounted(kit);
    await seen(kit);
    assert.equal(title(kept), "Kept");
    assert.equal(kept.querySelectorAll("img").length, 0);
    assert.equal(kit.network.calls.length, 1);
    kit.app.commands.findCommand(`${ID}:toggle-offline`).callback();
    kit.page(URL_A, "Fresh");
    const online = mounted(kit);
    assert.equal(online.querySelectorAll("img").length, 1);
    await seen(kit);
    assert.equal(title(online), "Fresh");
  });
});

describe("turning Orbit Cards off", () => {
  it("ends a drag without changing the note, and the requests under way", async t => {
    const kit = await startCards(t, { cache: [[URL_A, { card: web("Kept"), fetched: Date.parse("2026-11-20T09:00:00.000Z") }]] });
    const widths = [], host = mounted(kit, URL_A, width => { widths.push(width); return true; });
    const handle = host.querySelector(".orbit-card__resize"), { document, window } = kit.dom;
    const pointer = (type, target, clientX) => target.dispatchEvent(Object.assign(new window.Event(type, { bubbles: true, cancelable: true }), { clientX, button: 0 }));
    kit.network.route("GET", "https://example.org/slow", { latency: 5000, body: "<title>Slow</title>" });
    const slow = kit.plugin.store.resolve("https://example.org/slow");
    await kit.settled();
    pointer("pointerdown", handle, 100);
    pointer("pointermove", document, 200);
    assert.equal(host.style.getPropertyValue("--orbit-card-w"), "600px");
    await kit.unload(ID);
    assert.equal(host.style.getPropertyValue("--orbit-card-w"), "");
    pointer("pointerup", document, 200);
    assert.deepEqual(widths, []);
    assert.equal((await slow).state, "error");
    assert.equal(kit.network.pending(), 0);
  });
});

describe("dragging the edge of a card", () => {
  it("writes the width once, and nothing for a click or a cancelled drag", async t => {
    const line = `[Report](${URL_A} "card")`, text = `Intro\n${line}\n${line}\n`;
    const kit = await startCards(t, { cache: [[URL_A, { card: web("Kept"), fetched: Date.parse("2026-11-20T09:00:00.000Z") }]] });
    const editor = createEditor({ text }), view = editor.cm, at = text.lastIndexOf(line) + line.length;
    view.posAtDOM = () => at;
    const host = mounted(kit, URL_A, width => kit.plugin.commitResize(view, host, width, URL_A));
    const handle = host.querySelector(".orbit-card__resize"), { document, window } = kit.dom;
    const drag = (from, to, end = "pointerup") => {
      for (const [type, target, clientX] of [["pointerdown", handle, from], ["pointermove", document, to], [end, document, to]]) {
        target.dispatchEvent(Object.assign(new window.Event(type, { bubbles: true, cancelable: true }), { clientX, button: 0 }));
      }
    };
    drag(100, 101);
    drag(100, 200, "pointercancel");
    assert.equal(editor.getValue(), text);
    assert.equal(host.style.getPropertyValue("--orbit-card-w"), "");
    drag(100, 160);
    assert.equal(editor.getValue(), `Intro\n${line}\n${line.replace("Report", "Report|560")}\n`);
    editor.undo();
    assert.equal(editor.getValue(), text, "one undo takes the width back");
    editor.setValue(text.replaceAll("/a", "/b"));
    drag(100, 160);
    assert.equal(editor.getValue(), text.replaceAll("/a", "/b"), "another link in that place is not touched");
    assert.match(kit.said().at(-1), /single matching link/);
  });
});

describe("cards while a note is open", () => {
  const decorate = (kit, editor, ranges) => kit.plugin.constructor.buildDecorations(kit.plugin, { state: { ...editor.cm.state, field: () => true }, visibleRanges: ranges });

  it("draws one card for a line in two visible parts, and none for an example or a line that is hidden", async t => {
    const kit = await startCards(t), line = `[A](${URL_A} "card")`;
    const text = [line, "~~~", line, "~~~", "%%", line, "%%", line].join("\n"), editor = createEditor({ text: `\n${text}` });
    const drawn = decorate(kit, editor, [{ from: 0, to: 10 }, { from: 14, to: text.length + 1 }]);
    assert.deepEqual(drawn.filter(({ value }) => value.kind === "widget").map(({ from }) => from), [line.length + 1, text.length + 1]);
  });

  it("asks for an address only once the person has stopped typing it", async t => {
    const kit = await startCards(t);
    kit.network.route("GET", isSyndication, { json: { id_str: "12345", text: "Post", user: { name: "Reader", screen_name: "reader" } } });
    let host = null;
    for (let end = POST.length - 3; end <= POST.length; end++) {
      const editor = createEditor({ text: POST.slice(0, end) });
      const { value } = decorate(kit, editor, [{ from: 0, to: end }]).find(item => item.value.kind === "widget");
      if (host) value.widget.destroy(host);
      host = value.widget.toDOM({ dom: kit.dom.document.body });
      await kit.clock.advance(200);
    }
    assert.equal(kit.network.calls.length, 0);
    await kit.clock.advance(500);
    assert.equal(kit.network.calls.length, 1);
    assert.equal(title(host), "Post");
  });
});

describe("cards in Reading view", () => {
  function read(kit, links, info) {
    const root = kit.dom.document.body.createDiv(), children = [];
    for (const [label, href, name] of links) root.createEl("p").createEl("a", { cls: "external-link", text: label, attr: { href, ...(name ? { title: name } : {}) } });
    for (const process of kit.postProcessors) process(root, { sourcePath: "Note.md", getSectionInfo: () => info, addChild: child => { children.push(child); child.load(); } });
    return { root, children, widths: () => [...root.querySelectorAll(".orbit-card-host")].map(host => host.style.getPropertyValue("--orbit-card-w")) };
  }

  it("have the width that the note gives them, each its own, and never a number of the link's text", async t => {
    const kit = await startCards(t);
    const text = ["~~~", `[A|700](${URL_A} "card")`, "~~~", `- [A|400](${URL_A} "card")`, `- [A|500](${URL_A} "card")`, `- [Part\\|300](${URL_A} "card")`, `- [Report|2026](${URL_A} "card")`].join("\n");
    const shown = ["A|400", "A|500", "Part|300", "Report|2026"].map(label => [label, URL_A, "card"]);
    assert.deepEqual(read(kit, shown, { text, lineStart: 0, lineEnd: 6 }).widths(), ["400px", "500px", "", ""]);
    assert.deepEqual(read(kit, [["A|480", URL_A, "card"]], null).widths(), ["480px"], "an embed or a callout has no source line");
    assert.deepEqual(read(kit, [["A|480", URL_A, "card"]], { text: "", lineStart: 0, lineEnd: 0 }).widths(), ["480px"], "a long note whose source comes later");
  });

  it("show the address of an X post alone on its line as a card, as the editor does", async t => {
    const kit = await startCards(t), text = `${POST}\n\nSee ${POST} here`;
    assert.equal(read(kit, [[POST, POST]], { text, lineStart: 0, lineEnd: 0 }).root.querySelectorAll(".orbit-card-host").length, 1);
    assert.equal(read(kit, [[POST, POST]], { text, lineStart: 2, lineEnd: 2 }).root.querySelectorAll(".orbit-card-host").length, 0);
  });

  it("are let go with their part of the page", async t => {
    const kit = await startCards(t), { children } = read(kit, [["A", URL_A, "card"]], null);
    assert.equal(kit.plugin.hosts.size, 1);
    children[0].unload();
    assert.equal(kit.plugin.hosts.size, 0);
    await seen(kit);
    assert.equal(kit.network.calls.length, 0);
  });
});

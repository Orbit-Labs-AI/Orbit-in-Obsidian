import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "preact";
import type { StandPlace } from "../../../src/ui/host.ts";
import { beforeCleaning, StandInRegistry } from "../../../src/ui/stand-ins.ts";
import { readingStandIns } from "../../../src/ui/shell/stand-ins.ts";
import { domHost } from "../dom-host.ts";

const url = "https://example.org/page";
const source = '[Page|420](' + url + ' "card")';

function page(path = "Note.md") {
  const env = domHost(), doc = env.win.document, section = doc.createElement("div");
  const registry = new StandInRegistry(), places: StandPlace[] = [];
  let ended = 0, reads = 0, release = () => {};
  const info = { text: source, lineStart: 0, lineEnd: 0 };
  const registration = registry.register({ where: "line", of: link => link.title === "card" ? {
    key: link.to,
    draw(place, _, life) {
      places.push(place);
      life.own(() => { ended++; });
      return () => createElement("button", null, "Load");
    },
  } : null });
  const process = readingStandIns(env.host, registry, (element, end) => {
    assert.ok(element === section);
    release = end;
    return {} as never;
  });
  function link() {
    const p = doc.createElement("p"), a = doc.createElement("a");
    a.className = "external-link";
    a.setAttribute("href", url);
    a.title = "card";
    a.textContent = "Page|420";
    p.append(a);
    section.append(p);
    return p;
  }
  function render() {
    process(section, { sourcePath: path, getSectionInfo() { reads++; return info; }, addChild() {} });
  }
  return { ...env, section, info, link, render, places, registration, release: () => release(), counts: () => [reads, ended] };
}

test("card.show: only standalone outer links incur section work", { tags: ["card.show"] }, t => {
  const p = page();
  t.after(p.dispose);
  p.link().append(" prose");
  p.render();
  assert.deepEqual(p.counts(), [0, 0]);
  assert.equal(p.places.length, 0);
});

test("card.show: callouts resolve the line at press time and decline ambiguous targets", { tags: ["card.show"] }, t => {
  const p = page();
  t.after(p.dispose);
  p.link();
  p.render();
  const place = p.places[0]!;
  assert.equal(place.link.label, "Page|420");
  assert.equal(place.line(), 1);
  Object.assign(p.info, { text: "intro\n> [!note]\n> " + source, lineStart: 1, lineEnd: 2 });
  assert.equal(place.line(), 3);
  p.info.text += "\n> " + source;
  p.info.lineEnd++;
  assert.equal(place.line(), null);
  p.info.text = "intro\n\u0060\u0060\u0060\n" + source + "\n\u0060\u0060\u0060";
  assert.equal(place.line(), null);
});

test("card.show: detached canvas cards stay read-only, refresh, and end with their section", { tags: ["card.show"] }, t => {
  const p = page("Plan.canvas");
  t.after(p.dispose);
  p.link();
  p.render();
  assert.equal(p.places[0]!.line(), null);
  assert.ok(p.section.querySelector("button"));
  p.registration.again();
  assert.equal(p.places.length, 2);
  p.release();
  p.registration.again();
  assert.equal(p.places.length, 2);
  assert.equal(p.counts()[1], 2);
  assert.ok(p.section.querySelector("a"));
});

test("card.show: field cards come after cleaning, strangers keep only links", { tags: ["card.show"] }, t => {
  for (const strict of [false, true]) {
    const p = page();
    t.after(p.dispose);
    const parent = p.win.document.createElement("div");
    parent.append(p.section);
    const cleaned = beforeCleaning(parent, strict);
    p.link();
    p.render();
    assert.equal(p.places.length, 0);
    cleaned();
    assert.equal(Boolean(p.section.querySelector("button")), !strict);
    if (!strict) assert.equal(p.places[0]!.line(), null);
    assert.equal(p.counts()[0], 0);
  }
});

test("card.show: paper has no writable line and a closed window drops the registry watcher", { tags: ["card.show"] }, t => {
  const p = page();
  t.after(p.dispose);
  p.section.dataset.orbitPaper = "";
  p.link();
  p.render();
  assert.equal(p.places[0]!.in, "paper");
  assert.equal(p.places[0]!.line(), null);
  p.win.dispatchEvent(new p.win.Event("unload"));
  p.registration.again();
  assert.equal(p.places.length, 1);
  assert.deepEqual(p.counts(), [0, 1]);
});

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import loader from "../../orbit-testkit/loader.cjs";
import { QUIET, openPage } from "./helpers/page.mjs";

function setup() {
  const page = openPage(), { sentinel } = loader.createSandbox({}, { globals: page.dom.globals() }).source("orbit-core/ui/windowed-list.js");
  const host = page.doc.body.createDiv();
  const watched = () => page.dom.observers().flatMap(observer => observer.targets).length;
  return { ...page, host, watched, sentinel: options => sentinel(host, options) };
}

describe("windowed list end marker", () => {
  it("more runs once at a time", async () => {
    const { clock, sentinel } = setup(), pages = [];
    const end = sentinel({ more: () => { pages.push(Promise.withResolvers()); return pages.at(-1).promise; } });
    end.update(60);
    await clock.drain();
    assert.equal(pages.length, 1, "the marker is in view");
    end.el.querySelector("button").click();
    await clock.drain();
    assert.equal(pages.length, 1, "the first page is still on its way");
    pages[0].resolve();
    await clock.drain();
    assert.equal(pages.length, 2, "what was asked meanwhile comes next");
  });

  it("an intersection that arrives while more is still running loads the next page once more settles", async () => {
    const { clock, sentinel } = setup(), pages = [];
    const end = sentinel({
      more: () => {
        pages.push(Promise.withResolvers());
        end.update(90 - pages.length * 30);
        return pages.at(-1).promise;
      },
    });
    end.update(90);
    for (const count of [1, 2, 3, 3]) {
      await clock.drain();
      assert.equal(pages.length, count);
      pages.at(-1).resolve();
    }
  });

  it("an end marker whose rows are still being drawn watches for the view only once they are drawn", async () => {
    const { clock, sentinel, watched } = setup(), drawing = Promise.withResolvers();
    const end = sentinel({ more() {}, label: count => `Show ${count} more` });
    end.update(41, { after: drawing.promise });
    assert.equal(end.el.hidden, false);
    assert.equal(end.el.querySelector(".orbit-ui-sentinel-more").textContent, "Show 41 more");
    assert.equal(watched(), 0, "nothing watches while the rows above it are pending");
    drawing.resolve();
    await clock.settle();
    assert.equal(watched(), 1);
  });

  it("a newer update of the end marker wins over one whose rows are still being drawn", async () => {
    const { clock, sentinel, watched } = setup(), drawing = Promise.withResolvers();
    const end = sentinel({ more() {} });
    end.update(41, { after: drawing.promise });
    end.update(0);
    drawing.resolve();
    await clock.settle();
    assert.equal(watched(), 0, "nothing is left to show, so nothing watches");
    assert.equal(end.el.hidden, true);
    end.update(11, { after: Promise.reject(new Error("the drawing was cancelled")) });
    await clock.settle();
    assert.equal(watched(), 1, "a drawing that ends in an error still re-arms the marker");
  });

  it("reads no layout and keeps no timer", () => {
    const { dom, pending, sentinel, watched } = setup();
    const end = sentinel({ more() {}, label: count => `Show ${count} more` });
    end.update(10);
    end.update(0);
    end.update(5);
    assert.equal(watched(), 1);
    end.disconnect();
    assert.equal(dom.counts.layoutReads, 0);
    assert.equal(watched(), 0);
    assert.deepEqual(pending(), QUIET);
  });
});

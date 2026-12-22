import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { createClock } from "../clock.mjs";
import { createDom } from "../dom.mjs";
import { DOM_PROGRAMS } from "./helpers/dom-programs.mjs";

const { browser, answers } = JSON.parse(readFileSync(path.join(import.meta.dirname, "helpers/dom-answers.json"), "utf8"));
const PLAIN = value => JSON.parse(JSON.stringify(value));

function worldOf(dom) {
  const { document, window } = dom;
  const lines = [];
  const at = selector => document.querySelector(selector);
  const user = {
    click: async (selector, options) => dom.click(document.elementFromPoint(...Object.values(centre(at(selector)))) ?? at(selector), options),
    pressAndRelease: async (from, to) => dom.pressAndRelease(at(from), at(to)),
    press: async (key, options) => dom.press(key, options),
    type: async text => dom.type(text),
    compose: async (steps, text) => dom.compose(steps, text),
    hover: async selector => dom.hover(at(selector)),
    drag: async (from, to) => { dom.drag(at(from), at(to)); },
    frame: () => dom.clock.advance(40),
  };
  const centre = element => { const { left, top, width, height } = dom.layoutOf(element); return { x: left + width / 2, y: top + height / 2 }; };
  const thrown = work => { try { work(); return "no error"; } catch (error) { return error.name; } };
  return { document, window, user, thrown, log: Object.assign(line => { lines.push(String(line)); }, { lines }) };
}

describe("the DOM answers as " + browser + " did", () => {
  for (const [name, run] of Object.entries(DOM_PROGRAMS)) {
    it(name, async () => {
      const dom = createDom({ clock: createClock() });
      const answer = PLAIN(await run(worldOf(dom)));
      assert.deepEqual(answer, answers[name]);
      dom.dispose();
    });
  }

  it("every recorded answer has its program", () => {
    assert.deepEqual(Object.keys(answers).sort(), Object.keys(DOM_PROGRAMS).sort());
  });
});

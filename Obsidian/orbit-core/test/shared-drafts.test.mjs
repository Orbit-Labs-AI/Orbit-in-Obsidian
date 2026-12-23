import test from "node:test";
import assert from "node:assert/strict";
import { createRandom } from "../../orbit-testkit/random.mjs";
import { loadCore, makeDom, makeObsidian } from "./helpers/kit-timeline-diff-dom.mjs";

const KEY = "orbit-ui-draft:item";
const wordsIn = text => new Set(text.match(/\bw\d+\b/g) || []);

function createDesk() {
  const dom = makeDom({}), obsidian = makeObsidian(), stored = new Map(), sending = [];
  const module = loadCore("ui/timeline.js", { obsidian: obsidian.module });
  const component = new obsidian.module.Component();
  component.load();
  const app = {
    scope: {}, keymap: { pushScope() {}, popScope() {} }, workspace: { activeEditor: null },
    loadLocalStorage: key => stored.has(key) ? JSON.parse(stored.get(key)) : null,
    saveLocalStorage: (key, value) => value ? stored.set(key, JSON.stringify(value)) : stored.delete(key),
  };
  const open = () => {
    const host = dom.doc.createElement("div");
    dom.doc.body.appendChild(host);
    return module.composer(host, {
      app, component, draftKey: "item", submit: { label: "Send" },
      onSubmit: (_, text) => new Promise(resolve => sending.push({ text, resolve })),
    });
  };
  const write = (panel, text) => {
    panel.focus();
    panel.editor.input.value = text;
    panel.editor.input.dispatchEvent(new dom.Event("input"));
  };
  const turn = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  return { open, write, turn, sending, idle: () => dom.clock.advance(module.COMPOSER_DRAFT_SAVE_MS), drain: () => dom.clock.drain(), draft: () => app.loadLocalStorage(KEY)?.text || "" };
}

test("no order of typing, saving, sending, closing and reopening two panels of one item loses a word that was not sent", async () => {
  for (let run = 1; run <= 60; run++) {
    const desk = createDesk(), { int, weighted } = createRandom(run), panels = [desk.open(), desk.open()], unsent = new Set();
    const answer = async () => {
      const { text, resolve } = desk.sending.shift();
      for (const word of wordsIn(text)) unsent.delete(word);
      resolve(true);
      await desk.turn();
    };
    for (let step = 0; step < 30; step++) {
      const at = int(0, 1), panel = panels[at], move = weighted([[5, "type"], [2, "wait"], [1, "close"], [1, "send"], [1, "answer"]]);
      if (!panel) panels[at] = desk.open();
      else if (move === "type" && !panel.editor.disabled) {
        unsent.add("w" + step);
        desk.write(panel, (panel.value + " w" + step).trim());
      } else if (move === "wait") await desk.idle();
      else if (move === "close") { panel.dispose(); panels[at] = null; }
      else if (move === "send") { void panel.submit(); await desk.turn(); }
      else if (move === "answer" && desk.sending.length) await answer();
    }
    while (desk.sending.length) await answer();
    for (const panel of panels) panel?.dispose();
    const kept = wordsIn(desk.draft());
    assert.deepEqual([...unsent].filter(word => !kept.has(word)), [], "words lost in history " + run);
    await desk.drain();
  }
});

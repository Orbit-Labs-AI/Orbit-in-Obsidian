import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { explore } from "../../orbit-testkit/schedule.mjs";
import { createStory, shortest, tell } from "./note-story.mjs";

const A = 0, B = 1, source = note => ({ note, mode: "source" }), preview = note => ({ note, mode: "preview" });
const member = (pane, act, extra = {}) => ({ who: "member", pane, act, ...extra });
const type = (pane, word, at, joined = false) => member(pane, "type", { word, at, joined }), card = (word, now = true) => member(0, "card", { word, now });
const plugin = (note, word, at, joined = false) => ({ who: "plugin", act: "edit", note, word, at, joined }), team = (act, extra = {}) => ({ who: "team", act, ...extra });
const push = (note, word, at, joined = false) => team("push", { note, word, at, joined }), sync = team("sync"), wait = who => ({ who, act: "wait" }), fails = kind => ({ who: "disk", act: "fail", kind });

const NAMED = {
  "goes to the team although a closing pane and a plugin changed neighbouring lines": { panes: [source(A), preview(A)], steps: [type(0, "typed1x", 0.09, true), member(0, "close"), plugin(A, "plugin1x", 0.15)] },
  "goes to the team after a full disk cut its save off while a second pane opened": { panes: [source(A), source(A)], steps: [member(0, "open", { note: A, mode: "preview" }), type(0, "typed1x", 0.73), member(0, "save"), fails("cut")] },
  "is never sent half-written, and is finished when the disk has room again": { seed: 2, panes: [source(A), source(B)], steps: [member(1, "close"), type(0, "typed1x", 0.259, true), plugin(A, "plugin1x", 0.9376, true), push(A, "team1x", 0.101, true), sync, fails("cut")] },
  "keeps the other version on record when the first write after a dispute fails": { panes: [source(A), preview(B)], steps: [type(0, "typed1x", 0.629, true), type(0, "typed2x", 0.2956, true), plugin(A, "plugin1x", 0.4285), plugin(A, "plugin2x", 0.3507), wait("disk"), fails("write")] },
  "keeps a word removed that was removed again just before a sync": { panes: [source(A), source(A)], steps: [type(0, "typed1x", 0.1), member(0, "remove"), push(B, "team1x", 0.5), sync] },
  "keeps the words of one pane when another pane opens beside it and is typed in at once": { panes: [source(A), source(B)], steps: [type(1, "typed1x", 0.5, true), wait("member"), member(0, "go", { note: B }), type(0, "typed2x", 0.1, true)] },
  "keeps the words of a pane that closes while another pane opens beside it": { panes: [source(A), source(B)], steps: [type(1, "typed1x", 0.74, true), member(2, "open", { note: B, mode: "source" }), member(1, "close")] },
  "keeps what is typed into a tab that is about to show another note": { panes: [source(A), source(B)], steps: [type(0, "typed1x", 0.5, true), member(0, "go", { note: B }), type(0, "typed2x", 0.9)] },
  "holds the words of a closing tab once, and those typed in another pane meanwhile": { panes: [source(A), source(A)], steps: [type(1, "typed1x", 0.515), member(0, "go", { note: B }), member(1, "close"), type(0, "typed2x", 0.53, true)] },
  "takes the words along when the team renames it while they are typed": { panes: [source(A), preview(A)], steps: [type(0, "typed1x", 0.5, true), team("rename"), sync] },
  "has the words typed while the team renamed it once, although a full disk cut them off and a plugin changed it before they were written again": { seed: 335, panes: [source(A), preview(A)], steps: [type(0, "typed1x", 0.1777), plugin(B, "plugin1x", 0.2842), plugin(A, "plugin2x", 0.0404, true), team("rename"), sync, wait("disk"), wait("disk"), fails("cut")] },
  "leaves a line out under its new name that the member removes while the team renames the note and the pane changes to Reading view": { seed: 1712, panes: [source(A), source(A)], steps: [member(2, "close"), type(1, "typed1x", 0.6692), member(0, "mode"), member(0, "remove"), team("rename"), sync] },
  "takes the words of a closing tab along when the team renames it, and does not come back under the old name": { panes: [source(A), preview(B)], steps: [type(0, "typed1x", 0.5, true), member(0, "close"), team("rename"), sync, fails("read")] },
  "keeps the words of a card and of a pane": { panes: [source(A), preview(B)], card: B, steps: [member(0, "go", { note: B }), card("card1x", false), type(0, "typed1x", 0.5, true), wait("member"), card("card2x")] },
  "keeps the words of a card once when a full disk cut its save off": { panes: [source(A), preview(A)], card: B, steps: [card("card1x"), plugin(B, "plugin1x", 0.88, true), fails("cut")] },
  "loses a line that came with a pull and was removed at once, although another pane had not seen it yet": { panes: [source(A), source(A)], card: A, steps: [member(3, "open", { note: B, mode: "preview" }), member(0, "save"), wait("member"), member(1, "open", { note: B, mode: "source" }), member(1, "save"), type(0, "typed1x", 0.38, true), member(3, "remove"), push(B, "team1x", 0.0538), sync] },
  "loses a line that a plugin writes and the member removes before the write ends, although its tab is closed at once": { seed: 397, panes: [source(A), source(B)], steps: [member(0, "remove"), member(2, "close"), plugin(A, "plugin1x", 0.573, true)] },
  "loses such a line also when the member goes to Reading view and closes the tab": { panes: [source(A), source(B)], steps: [member(0, "remove"), member(0, "mode"), member(0, "close"), plugin(A, "plugin1x", 0.3)] },
  "loses such a line also when the disk refuses one of the writes": { panes: [source(A), source(B)], steps: [member(0, "remove"), member(0, "close"), wait("disk"), fails("write"), plugin(A, "plugin1x", 0.3)] },
  "loses such a line also when its tab shows another note at once": { seed: 1178, panes: [source(A), preview(B)], steps: [member(2, "remove"), member(0, "go", { note: B }), plugin(A, "plugin1x", 0.8992)] },
  "loses such a line also when the member saves, types on and closes the tab before the write ends": { panes: [source(A), source(B)], steps: [member(0, "remove"), member(0, "save"), type(0, "typed1x", 0.9), member(0, "close"), plugin(A, "plugin1x", 0.3)] },
  "has a word once when the member composes or types on while a plugin writes the note, and closes the tab": { seed: 1885, panes: [source(A), source(B)], steps: [type(3, "typed1x", 0.6768), member(3, "compose"), type(1, "typed2x", 0.4326), member(3, "close"), plugin(B, "plugin1x", 0.6289, true)] },
  "keeps a word that is composed while a card shows the same note and a full disk cuts off a plugin's write": { seed: 1841, panes: [source(A), source(A)], card: B, steps: [member(0, "close"), member(3, "go", { note: B }), wait("member"), member(0, "compose"), type(2, "typed1x", 0.7736, true), plugin(A, "plugin1x", 0.6736), plugin(B, "plugin2x", 0.6485), wait("disk"), fails("cut")] },
  "loses a line that a plugin writes and the member removes, saves and closes, although another pane that composes has not seen it": { seed: 5226, panes: [source(A), source(A)], steps: [member(0, "mode"), wait("member"), member(1, "save"), wait("member"), member(3, "remove"), member(0, "mode"), member(3, "compose"), wait("member"), member(0, "save"), member(0, "remove"), member(2, "close"), wait("member"), plugin(A, "plugin1x", 0.0038, true), plugin(A, "plugin2x", 0.8462)] },
  "loses a line that one pane types and another removes while a full disk cuts off a plugin's write": { seed: 61, panes: [source(A), source(A), source(A)], steps: [member(2, "close"), type(2, "typed1x", 0.2006), member(1, "remove"), member(1, "save"), member(1, "save"), member(1, "save"), member(1, "save"), plugin(A, "plugin1x", 0.4897), plugin(A, "plugin2x", 0.6165), fails("cut")] },
  "loses a line that the member removes in a tab just opened, although the other tab still holds it unsaved": { seed: 9, panes: [source(A), source(B)], steps: [member(0, "go", { note: B }), type(1, "typed1x", 0.17), member(0, "remove"), push(B, "team1x", 0.25, true), sync] },
  "loses such a line also when a third tab between the two takes no changes": { seed: 9, panes: [source(A), source(B), source(B)], steps: [member(0, "go", { note: B }), member(1, "refuse"), type(2, "typed1x", 0.17), member(0, "remove"), push(B, "team1x", 0.25, true), sync] },
  "loses a line that one tab types and saves while it closes, and another tab removes before it closes too": { seed: 2, panes: [source(A), source(A), source(B)], steps: [type(0, "typed1x", 0.29), member(0, "close"), member(0, "remove"), member(0, "close")] },
  "loses a line that the member removes after a full disk cut off its save, although the tab is closed at once": { panes: [source(A), source(B)], steps: [type(0, "typed1x", 0.29), member(0, "save"), member(0, "remove"), member(0, "close"), fails("cut")] },
  "has a word once when one tab removes a line that the other tab has just changed": { panes: [source(A), source(A)], steps: [type(1, "typed1x", 0.95, true), type(0, "typed2x", 0.24, true), type(0, "typed3x", 0.85, true), member(1, "remove")] },
  "loses a line that one tab types beside a plugin's line and removes after the other tab has typed on in it": { seed: 88, panes: [source(A), source(A)], steps: [member(1, "compose"), wait("member"), type(1, "typed1x", 0.9473, true), type(0, "typed2x", 0.2366, true), type(0, "typed3x", 0.8473, true), member(1, "remove"), plugin(A, "plugin1x", 0.8965, true), sync, push(A, "team1x", 0.3894, true)] },
  "is not emptied by a tab that could not save its last note and is still reading this one": { seed: 519, panes: [source(A), source(B)], steps: [type(2, "typed1x", 0.4516, true), member(2, "save"), member(2, "go", { note: B }), type(3, "typed2x", 0.7477, true), wait("member"), type(2, "typed3x", 0.318, true), plugin(B, "plugin1x", 0.0235), plugin(A, "plugin2x", 0.9068, true), push(B, "team1x", 0.1246, true), sync, fails("write")] },
};

describe("an open note", () => {
  for (const [name, { seed = 1, ...story }] of Object.entries(NAMED)) it(name, () => explore(tell({ card: -1, ...story }), { orders: "random", runs: 60, seed }));
});

describe("typing, saves, pulls, plugins, renames and changing panes at the same time", () => {
  for (let seed = 1; seed <= 24; seed++) {
    it(`lose no word and bring no removed line back without a record, and leave every pane, the disk and the team with one text (story ${seed})`, async () => {
      const story = createStory(seed), options = { orders: "random", runs: 8, seed };
      try { await explore(tell(story), options); }
      catch (error) { const { panes, card: note, steps } = await shortest(story, options) || story; assert.fail(`${error.message}\n\nThe shortest story:\n${JSON.stringify({ panes, card: note })}\n${steps.map(step => JSON.stringify(step)).join("\n")}`); }
    });
  }
});

import { deepStrictEqual, ok } from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bench } from "./page/page.ts";
import { pages } from "./page/visit.ts";

declare const property: Bench;
const on = pages(), DELTA = "Projects/Delta.md";
describe("properties of an open note, drawn by us", { concurrency: 3 }, () => {
  test("Obsidian may empty and draw a row as often as it likes: the same element of ours stands in it, and Obsidian's own field rests", { tags: ["property.people-fields"] }, t => on(t, "", async ({ screen }) => {
    deepStrictEqual(await screen.run(async path => {
      const note = property.open(path, { Author: ["ada"], project: "Estuary" }), heard = property.draw(["Author"]), first = heard[0]!.place.el, own = () => note.row("Author").value.querySelector(".multi-select-container")!;
      const seen = [first.parentElement === note.row("Author").value, getComputedStyle(own()).display];
      note.write(property.textOf({ Author: ["ada", "ben"], project: "Estuary" }));
      note.row("Author").draw(["ben"], true);
      await Promise.resolve();
      return [...seen, heard.length, first.isConnected && first.parentElement === note.row("Author").value, getComputedStyle(own()).display, note.row("project").value.childElementCount, heard[0]!.values.map(({ Author }) => Author)];
    }, DELTA), [true, "none", 1, true, "none", 1, [["ada"], ["ada", "ben"]]]);
  }));

  test("words in the text tell nobody; a change of the head is heard before the note is saved, and one from outside too", { tags: ["property.people-fields"] }, t => on(t, "", async ({ screen }) => {
    deepStrictEqual(await screen.run(async path => {
      const note = property.open(path, { Author: ["ada"] }), [one] = property.draw(["Author"]), count = () => one!.values.length, counts = [count()];
      note.write(property.textOf({ Author: ["ada"] }, "# Delta\n\nThe coast retreats."));
      counts.push(count());
      note.write(property.textOf({ Author: ["ben"] }));
      counts.push(count());
      note.bring(property.textOf({ Author: ["marta"] }));
      await Promise.resolve();
      counts.push(count());
      return [counts, one!.values.at(-1)!["Author"], property.host.values(path)];
    }, DELTA), [[1, 1, 2, 3], ["marta"], null]);
  }));

  test("a row that goes on with another note gets a place of its own for it, also after a rename; the one before has ended", { tags: ["property.people-fields"] }, t => on(t, "", async ({ screen }) => {
    deepStrictEqual(await screen.run(path => {
      const note = property.open(path, { Author: ["ada"] }), heard = property.draw(["Author"]), row = note.row("Author").el;
      note.show("Projects/Coast.md", property.textOf({ Author: ["ben"] }));
      property.app.rename(note, "Projects/Shore.md");
      return [note.row("Author").el === row, heard.map(({ path, place }) => [path, place.signal.aborted, place.el.isConnected]), document.querySelectorAll(".orbit-property-place").length];
    }, DELTA), [true, [[DELTA, true, false], ["Projects/Coast.md", true, false], ["Projects/Shore.md", false, true]], 1]);
  }));

  test("a value that isn't taken stays Obsidian's own, and changes hands as soon as the values do", { tags: ["property.people-fields"] }, t => on(t, "", async ({ screen }) => {
    deepStrictEqual(await screen.run(async path => {
      const note = property.open(path, { Owner: "?" }), heard = property.draw(["owner"], (_, values) => values["Owner"] !== "?"), own = () => getComputedStyle(note.row("Owner").value.querySelector(".multi-select-container")!).display;
      const seen: unknown[] = [heard.length, own()];
      note.write(property.textOf({ Owner: "ada" }));
      await Promise.resolve();
      seen.push(heard.length, own());
      note.write(property.textOf({ Owner: "?" }));
      await Promise.resolve();
      return [...seen, heard[0]!.place.signal.aborted, own()];
    }, DELTA), [0, "flex", 1, "none", true, "flex"]);
  }));

  test("a drawing that fails is told once and leaves Obsidian its field", { tags: ["property.people-fields"] }, t => on(t, "", async ({ screen }) => {
    deepStrictEqual(await screen.run(async path => {
      const note = property.open(path, { Author: ["ada"] });
      property.host.draw(["Author"], () => true, () => { throw new Error("broken"); }, new AbortController().signal);
      note.write(property.textOf({ Author: ["ben"] }));
      await new Promise(done => setTimeout(done, 30));
      return [property.problems.splice(0), getComputedStyle(note.row("Author").value.querySelector(".multi-select-container")!).display];
    }, DELTA), [["Error: broken"], "flex"]);
  }));

  test("by keys: Enter on a row or on its name goes into our value, Escape and Shift+Tab come back to the row, and an input method keeps its keys", { tags: ["property.people-fields"] }, t => on(t, "", async ({ screen }) => {
    await screen.run(path => { property.open(path, { Author: ["ada"], Owner: "ada" }); property.draw(["Author"]); }, DELTA);
    const where = () => screen.run(() => { const at = document.activeElement!; return at.matches(".metadata-property") ? "row" : at.closest(".orbit-property-place") ? "ours" : at.matches(".metadata-property-key-input") ? "name" : at.tagName; });
    const go = (what: "el" | "key", name = "Author") => screen.run((what, name) => { property.app.notes[0]!.row(name)[what].focus(); }, what, name);
    const seen: string[] = [];
    for (const [from, key] of [["el", "Enter"], ["el", "Tab"], ["key", "Enter"], ["key", "Tab"]] as const) { await go(from); await screen.key(key); seen.push(await where()); }
    await screen.key("Escape");
    seen.push(await where());
    await screen.key("Enter");
    await screen.key("Shift+Tab");
    seen.push(await where());
    await go("el", "Owner");
    await screen.key("Enter");
    seen.push(await where());
    await go("el");
    await screen.run(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true })); });
    seen.push(await where());
    deepStrictEqual(seen, ["ours", "ours", "ours", "ours", "row", "row", "INPUT", "row"]);
  }));

  test("the title bar shows a property only while the note doesn't, and only where there is room", { tags: ["property.people-fields"] }, t => on(t, "", async ({ screen, until }) => {
    await screen.run(path => {
      const note = property.open(path, { Author: ["ada"] });
      property.host.drawTitle("Author", (_, { Author }) => Boolean(Author), place => { place.el.append("Ada"); }, new AbortController().signal);
      Object.assign(window, { rows: note.metadataEditor.containerEl });
    }, DELTA);
    const inTitle = (count: number) => document.querySelectorAll(".view-header-title-container > .orbit-property-place").length === count, rows = (work: (rows: HTMLElement) => void) => screen.run((work: string) => { (0, eval)(`(${work})`)((window as unknown as { rows: HTMLElement }).rows); }, String(work));
    await screen.rest(40);
    ok(await screen.run(inTitle, 0), "the row says it already");
    await rows(rows => { rows.classList.add("is-collapsed"); });
    await until("it stands in the title while the properties are folded", inTitle, 1);
    await screen.size(300, 800);
    await until("no room", inTitle, 0);
    await screen.size(1100, 800);
    await until("room again", inTitle, 1);
    await rows(rows => { rows.classList.remove("is-collapsed"); });
    await until("the row says it again", inTitle, 0);
    await screen.run(() => { property.app.notes[0]!.write(property.textOf({ project: "Estuary" })); });
    await screen.rest(40);
    ok(await screen.run(inTitle, 0), "nothing to show");
  }));

  test("when it ends, nothing of ours is left: no element, no place, nobody who listens", { tags: ["property.people-fields"] }, t => on(t, "", async ({ screen }) => {
    deepStrictEqual(await screen.run(path => {
      const ends = new AbortController(), before = property.app.listeners, note = property.open(path, { Author: ["ada"] }), other = property.open("Projects/Coast.md", { Author: ["ben"] });
      const heard = property.draw(["Author"], undefined, ends.signal), during = property.app.listeners > before;
      property.app.close(other);
      const closed = heard.map(({ place }) => place.signal.aborted);
      ends.abort();
      note.write(property.textOf({ Author: ["ben", "marta"] }));
      return [during, closed, property.app.listeners === before, document.querySelectorAll(".orbit-property-place").length, heard.map(({ values }) => values.length), getComputedStyle(note.row("Author").value.firstElementChild!).display];
    }, DELTA), [true, [false, true], true, 0, [1, 1], "flex"]);
    ok(await screen.alive("MutationObserver") === 0 && await screen.alive("ResizeObserver") === 0);
  }));

  test("others hear of saved, renamed and deleted notes, see who is writing in the properties, and where templates lie; each kind is told once", { tags: ["property.type-names", "property.model"] }, t => on(t, "", async ({ screen }) => {
    deepStrictEqual(await screen.run(path => {
      const { app, host } = property, ends = new AbortController(), told: string[] = [], note = property.open(path, { Author: ["ada"] });
      host.changed(path => { told.push(path); }, ends.signal);
      app.save(note);
      const values = host.values(path), idle = host.isEditing(path);
      note.row("Author").value.querySelector("input")!.focus();
      const editing = [host.isEditing(path), host.isEditing("Projects/Coast.md")];
      app.rename(note, "Projects/Shore.md");
      ends.abort();
      app.save(note);
      host.kinds({ added: "date", Agent: "multitext" }, ends.signal);
      const late = property.kinds.length, live = new AbortController().signal;
      for (let turn = 0; turn < 2; turn++) host.kinds({ added: "date", Agent: "multitext" }, live);
      return [values, idle, editing, told, late, property.kinds, host.templates()];
    }, DELTA), [{ Author: ["ada"] }, false, [true, false], [DELTA, DELTA, "Projects/Shore.md"], 0, ["added date", "Agent multitext"], ["Templates", "Agent/templates"]]);
  }));
});

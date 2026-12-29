import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, test } from "node:test";
import type { Bench } from "./page/page.ts";
import { pages, type Page } from "./page/visit.ts";

declare const property: Bench;
const on = pages(), DELTA = "Projects/Delta.md", TEAM = { Author: ["ada", "gus", "agent"], Owner: "ada", Reviewer: ["ben", "zoe"], Agent: ["Claude Code · Opus 5.6"] };
const open = ({ screen }: Page, path: string, lists: Record<string, readonly string[] | string>) => screen.run((path, lists) => { property.fields(); property.open(path, lists); }, path, lists);
const row = (name: string) => `.metadata-property[data-property-key="${name.toLowerCase()}"]`;
const shown = ({ screen }: Page, name: string) => screen.run((row: string) => [...document.querySelectorAll<HTMLElement>(`${row} .orbit-person-mark`)].map(one => [...one.children].filter(part => part.getAttribute("aria-hidden") !== "true").map(part => part.textContent!.trim()).filter(Boolean).join(" ")), row(name));
const calls = ({ screen }: Page) => screen.run(() => property.calls);
/** A picture for whoever builds this: ORBIT_PICTURES names the folder. */
async function picture({ screen }: Page, name: string) {
  const folder = process.env["ORBIT_PICTURES"];
  if (folder) { mkdirSync(folder, { recursive: true }); writeFileSync(`${folder}/${name}.png`, await screen.picture()); }
}

describe("people and agents in the properties of a note", { concurrency: 3 }, () => {
  test("a row says who it is and nothing else: no frame, no line, no sign to press; what is empty stays empty", { tags: ["property.people-fields"] }, t => on(t, "team&lang=en", async page => {
    await open(page, DELTA, { ...TEAM, Reviewer: [] });
    deepStrictEqual([await shown(page, "Author"), await shown(page, "Owner"), await shown(page, "Reviewer"), await shown(page, "Agent")], [["Ada Okafor", "Gus Nan left the team", "Agent"], ["Ada Okafor"], [], ["Claude Code Opus 5.6"]]);
    await picture(page, "team-rest");
    strictEqual(await page.screen.run(() => document.querySelectorAll('.metadata-container button .orbit-person-mark-orbit > .orbit-icon[aria-hidden="true"]').length), 2);
    deepStrictEqual(await page.screen.run(() => [...document.querySelectorAll<HTMLElement>(".metadata-container button")].map(one => { const { borderTopWidth, borderBottomWidth, backgroundColor, boxShadow } = getComputedStyle(one); return [borderTopWidth, borderBottomWidth, backgroundColor, boxShadow, one.querySelectorAll(".orbit-icon:not(.orbit-person-mark-orbit > .orbit-icon)").length, Math.round(one.getBoundingClientRect().height)]; })),
      Array.from({ length: 4 }, () => ["0px", "0px", "rgba(0, 0, 0, 0)", "none", 0, 29]));
    deepStrictEqual(await page.screen.run(() => {
      const fields = document.querySelector<HTMLElement>(".metadata-container")!;
      fields.style.setProperty("--input-height", "30px");
      return [...fields.querySelectorAll("button")].map(one => one.getBoundingClientRect().height);
    }), [30, 30, 30, 30]);
  }));

  test("a renamed member is shown on the open note without changing its author key", { tags: ["property.people-fields"] }, t => on(t, "team&lang=en", async page => {
    await open(page, DELTA, { Author: ["ada"] });
    deepStrictEqual(await shown(page, "Author"), ["Ada Okafor"]);
    await page.screen.run(() => property.rename("ada", "Ada Mills"));
    await page.until("the current name", () => document.querySelector(".orbit-person-mark")?.textContent?.includes("Ada Mills"));
    deepStrictEqual(await shown(page, "Author"), ["Ada Mills"]);
    deepStrictEqual(await calls(page), []);
  }));

  test("ticks are written once, when the list closes, as what was added and what was taken out; then the keyboard is where it was", { tags: ["property.people-fields", "property.change-authors"] }, t => on(t, "team&lang=en", async page => {
    const { screen, until, press } = page;
    await open(page, DELTA, { Author: ["ada", "gus"], Owner: "ada" });
    await screen.click(await screen.at(`${row("Author")} button`));
    await press("Marta Silva");
    await picture(page, "team-list");
    await press("Gus Nan");
    await press("Ben Lind");
    await press("Ben Lind");
    deepStrictEqual(await calls(page), []);
    await screen.key("Escape");
    await until("the note says so", () => property.app.notes[0]!.data.includes("Author: [ada, marta]"));
    deepStrictEqual(await calls(page), [{ by: "property.update-people", input: { path: DELTA, authors: { add: ["marta"], remove: ["gus"] } } }]);
    deepStrictEqual(await shown(page, "Author"), ["Ada Okafor", "Marta Silva"]);
    ok(await screen.run((row: string) => document.activeElement === document.querySelector(`${row} button`), row("Author")), "the keyboard is back at the value");
    await screen.key("Enter");
    await screen.key("Escape");
    strictEqual((await calls(page)).length, 1, "a look writes nothing");
  }));

  test("whom somebody else adds while the list is open stays, and only what the person himself has ticked is written", { tags: ["property.people-fields", "property.change-reviewers"] }, t => on(t, "team&lang=en", async page => {
    const { screen, until, press } = page;
    await open(page, DELTA, { Reviewer: ["ben"] });
    await screen.click(await screen.at(`${row("Reviewer")} button`));
    await press("Marta Silva");
    await press("Ben Lind");
    await screen.run(() => { const [note] = property.app.notes; property.change(note!, "Reviewer", ["ben", "ada"]); });
    await until("both", () => [...document.querySelectorAll(".orbit-picker-list [aria-selected=true]")].map(one => (one as HTMLElement).dataset["opt"]).join() === "ada,marta");
    await press("Done");
    await until("the note says so", () => property.app.notes[0]!.data.includes("Reviewer: [ada, marta]"));
    deepStrictEqual((await calls(page)).map(({ input }) => input), [{ path: DELTA, reviewers: { add: ["marta"], remove: ["ben"] } }]);
  }));

  test("a write of which Obsidian tells nobody, because the keyboard is in the row, still counts: the next choice starts from it, and an undo is seen", { tags: ["property.people-fields"] }, t => on(t, "team&lang=en", async page => {
    const { screen, until, press } = page, value = `${row("Author")} button`;
    await open(page, DELTA, { Author: ["ada", "gus"] });
    await screen.run(() => { property.settings.quiet = true; });
    await screen.click(await screen.at(value));
    await press("Gus Nan");
    await press("Marta Silva");
    await screen.key("Escape");
    await until("it is in the note", () => property.app.notes[0]!.data.includes("Author: [ada, marta]"));
    await screen.key("Enter");
    await press("Marta Silva");
    await screen.key("Escape");
    await until("she is out again", () => property.app.notes[0]!.data.includes("Author: [ada]"));
    deepStrictEqual((await calls(page)).map(({ input }) => (input as { authors: object }).authors), [{ add: ["marta"], remove: ["gus"] }, { remove: ["marta"] }]);
    await screen.run(() => { property.app.notes[0]!.write(property.textOf({ Author: ["ada", "gus"] })); });
    await screen.rest(40);
    deepStrictEqual(await shown(page, "Author"), ["Ada Okafor", "Gus Nan left the team"]);
  }));

  test("what is ticked while the write before is still under way stays ticked, and is written by itself", { tags: ["property.people-fields"] }, t => on(t, "team&lang=en", async page => {
    const { screen, until, press } = page, value = `${row("Author")} button`;
    await open(page, DELTA, { Author: ["ada"] });
    await screen.run(() => { property.settings.wait = 900; });
    await screen.click(await screen.at(value));
    await press("Ben Lind");
    await screen.key("Escape");
    await screen.key("Enter");
    await press("Marta Silva");
    strictEqual(await screen.run(() => property.app.notes[0]!.data.includes("ben")), false, "the first write is still under way");
    await until("the first is in the note", () => property.app.notes[0]!.data.includes("Author: [ada, ben]"));
    await screen.rest(60);
    deepStrictEqual(await shown(page, "Author"), ["Ada Okafor", "Ben Lind", "Marta Silva"]);
    await screen.key("Escape");
    await until("so is the second", () => property.app.notes[0]!.data.includes("Author: [ada, ben, marta]"));
    deepStrictEqual((await calls(page)).map(({ input }) => (input as { authors: object }).authors), [{ add: ["ben"] }, { add: ["marta"] }]);
  }));

  test("a write that is answered late doesn't bring back what somebody has changed since", { tags: ["property.people-fields"] }, t => on(t, "team&lang=en", async page => {
    const { screen, until, press } = page;
    await open(page, DELTA, { Author: ["ada"] });
    await screen.run(() => { property.settings.late = 150; });
    await screen.click(await screen.at(`${row("Author")} button`));
    await press("Ben Lind");
    await press("Done");
    await until("it is in the note", () => property.app.notes[0]!.data.includes("Author: [ada, ben]"));
    await screen.run(() => { const [note] = property.app.notes; property.change(note!, "Author", ["ada", "marta"]); });
    await screen.rest(250);
    deepStrictEqual(await shown(page, "Author"), ["Ada Okafor", "Marta Silva"]);
  }));

  test("what is refused is said, and the row shows again what the note says", { tags: ["property.people-fields"] }, t => on(t, "team&lang=en", async page => {
    const { screen, until, press } = page;
    await open(page, DELTA, { Author: ["ada"] });
    await screen.run(() => { property.settings.refuse = "This note changed a moment ago. Try again"; });
    await screen.click(await screen.at(`${row("Author")} button`));
    await press("Ben Lind");
    await press("Done");
    await until("it is said", () => property.errors.length === 1);
    deepStrictEqual([await screen.run(() => property.errors.splice(0)), await shown(page, "Author")], [["This note changed a moment ago. Try again"], ["Ada Okafor"]]);
  }));

  test("handing over asks first and says what follows; it names whom it was taken from, and choosing oneself asks nothing", { tags: ["property.people-fields", "property.transfer-owner"] }, t => on(t, "team&lang=en", async page => {
    const { screen, until, press } = page;
    await open(page, DELTA, { Owner: "ben" });
    const choose = async (name: string) => { await screen.click(await screen.at(`${row("Owner")} button`)); await press(name); };
    await choose("Marta Silva");
    await until("the question", () => document.querySelector("[role=alertdialog]")?.textContent?.includes("Only Marta Silva or a maintainer can hand it on."));
    await picture(page, "team-hand-over");
    deepStrictEqual([await calls(page), await shown(page, "Owner")], [[], ["Ben Lind"]]);
    await press("Cancel");
    deepStrictEqual(await calls(page), []);
    await choose("Marta Silva");
    await press("Hand over");
    await until("the note says so", () => property.app.notes[0]!.data.includes("Owner: marta"));
    await choose("Ada Okafor");
    await until("the note says so", () => property.app.notes[0]!.data.includes("Owner: ada"));
    deepStrictEqual((await calls(page)).map(({ by, input }) => [by, input]), [["property.hand-over", { path: DELTA, to: "marta", from: "ben" }], ["property.hand-over", { path: DELTA, to: "ada", from: "marta" }]]);
    strictEqual(await screen.run(() => document.querySelectorAll("[role=alertdialog]").length), 0);
  }));

  test("alone there are agents only, a new name can be typed and is never taken for a similar one, and no word is about colleagues", { tags: ["property.people-fields"] }, t => on(t, "lang=zh", async page => {
    const { screen, until, press } = page;
    await open(page, DELTA, { Agent: ["Claude Code · Opus 5.6"], Author: ["ada"], Owner: "ada" });
    strictEqual(await screen.run(() => document.querySelectorAll(".metadata-container .orbit-property-place").length), 1);
    await press("Claude Code");
    ok(!/作者|审阅|所有者|成员|同事/.test(await screen.run(() => document.querySelector<HTMLElement>(".orbit-layer")!.innerText)));
    await picture(page, "solo-list");
    await screen.type("Codex");
    await screen.key("Enter");
    await screen.type("Gemini CLI");
    await screen.key("Enter");
    await press("AlphainO");
    await screen.key("Escape");
    await until("the note says so", () => property.app.notes[0]!.data.includes("Agent: [Claude Code · Opus 5.6, Codex, Gemini CLI, AlphainO]"));
    deepStrictEqual((await calls(page)).map(({ by, input }) => [by, input]), [["property.update", { path: DELTA, agents: { add: ["Codex", "Gemini CLI", "AlphainO"] } }]]);
  }));

  test("who may not change it reads the names, and a press opens nothing; the moment he may, it does", { tags: ["property.people-fields"] }, t => on(t, "team&lang=en", async page => {
    const { screen, until } = page;
    await screen.run(() => { property.settings.may = false; });
    await open(page, DELTA, TEAM);
    const lists = () => document.querySelectorAll(".orbit-picker-list").length;
    await screen.click(await screen.at(`${row("Author")} button`));
    await screen.rest(60);
    deepStrictEqual([await shown(page, "Owner"), await screen.run(lists), await screen.run((row: string) => document.querySelector(`${row} button`)!.getAttribute("aria-disabled"), row("Author"))], [["Ada Okafor"], 0, "true"]);
    await screen.run(() => { property.settings.may = true; property.turn(); });
    await screen.rest(30);
    await screen.click(await screen.at(`${row("Author")} button`));
    await until("the list", () => document.querySelectorAll(".orbit-picker-list").length === 1);
  }));

  test("without a scheme nothing is drawn and no kind is told; a template and a value that can't be read stay Obsidian's; a change of the setting holds at once", { tags: ["property.people-fields", "property.type-names"] }, t => on(t, "team&lang=en", async ({ screen }) => {
    deepStrictEqual(await screen.run(async path => {
      property.settings.scheme = "none";
      property.fields();
      const note = property.open(path, { Author: ["ada"], Owner: "?" }), places = () => [...document.querySelectorAll<HTMLElement>(".metadata-container .orbit-property-place")].map(one => one.closest<HTMLElement>(".metadata-property")!.dataset["propertyKey"]), seen: unknown[] = [places(), [...property.kinds]];
      property.settings.scheme = "seven";
      property.again();
      seen.push(places(), [...property.kinds]);
      note.show("Templates/Meeting.md", property.textOf({ Author: ["ada"] }));
      seen.push(places());
      note.show(path, property.textOf({ orbit_author: "ada", Reviewer: [] }));
      seen.push(places());
      note.show(path, property.textOf({ orbit_author: "ada", Author: ["ben"] }));
      seen.push(places());
      property.settings.scheme = "none";
      property.again();
      return [...seen, places()];
    }, DELTA), [[], [], ["author"], ["added date", "updated date", "Agent multitext", "Types multitext", "Author multitext", "Owner text", "Reviewer multitext"], [], ["orbit_author", "reviewer"], ["author"], []]);
  }));

  test("a note whose scheme has only dates keeps Obsidian's own field for its agents, so nothing that stands there is covered", { tags: ["property.people-fields"] }, t => on(t, "lang=en", async ({ screen }) => {
    strictEqual(await screen.run(path => {
      property.settings.scheme = "dates";
      property.fields();
      property.open(path, { Agent: ["Claude Code · Opus 5.6"] });
      return document.querySelectorAll(".metadata-container .orbit-property-place").length;
    }, DELTA), 0);
  }));

  test("the title bar names the authors by their seals while the properties are folded, three at most and a count, and a press there opens the same list", { tags: ["property.people-fields"] }, t => on(t, "team&lang=en", async page => {
    const { screen, until, press } = page;
    await open(page, DELTA, { Author: ["ada", "ben", "marta", "gus", "agent"] });
    await screen.run(() => { property.app.notes[0]!.metadataEditor.containerEl.classList.add("is-collapsed"); });
    const seen = () => [...document.querySelectorAll(".view-header-title-container button .orbit-person-mark > *, .view-header-title-container button .orbit-picker-val > :last-child")].filter(one => one.getBoundingClientRect().width > 1).map(one => one.textContent).join("");
    await until("the title", (seen: string) => (0, eval)(`(${seen})`)() === "ABM+2", String(seen));
    await picture(page, "team-title");
    strictEqual(await screen.run(() => document.querySelector(".view-header-title-container button")!.textContent!.includes("Ada Okafor")), true, "read aloud");
    await screen.click(await screen.at(".view-header-title-container button"));
    await press("Gus Nan");
    await press("Done");
    await until("the note says so", () => property.app.notes[0]!.data.includes("Author: [ada, ben, marta, agent]"));
  }));

  for (const [name, width, height] of [["phone", 390, 844], ["tablet", 820, 1180], ["tablet on its side", 1180, 820]] as const) test(`for a finger every value is 44 px high, and the list stands in the window: ${name}`, { tags: ["property.people-fields"] }, t => on(t, "team&lang=zh", async page => {
    await open(page, DELTA, TEAM);
    ok((await page.screen.run(() => [...document.querySelectorAll(".metadata-container button")].map(one => one.getBoundingClientRect().height))).every(height => height >= 44));
    await page.press("Gus Nan");
    await picture(page, `touch-${width}`);
    deepStrictEqual(await page.screen.run(() => { const { left, right, bottom } = document.querySelector(".orbit-layer")!.getBoundingClientRect(); return [document.documentElement.scrollWidth <= innerWidth, left >= 0 && right <= innerWidth && bottom <= innerHeight]; }), [true, true]);
  }, [width, height, true]));
});

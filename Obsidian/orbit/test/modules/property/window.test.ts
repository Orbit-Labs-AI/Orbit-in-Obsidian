import assert from "node:assert/strict";
import test from "node:test";
import type { Look, Tidied } from "../../../src/contracts/property.ts";
import type { Bench } from "./page/page.ts";
import { pages } from "./page/visit.ts";
import { TidySession } from "../../../src/modules/property/session.ts";
import { TidyDesk } from "./tidying.ts";

const old = (body: string) => `---\ncreated: 2026-12-28\nproject: Estuary\ntags: [coast]\n---\n${body}`;
const files = { "A/Coast.md": old("A"), "B/Coast.md": old("B") };
const session = (desk: TidyDesk) => new TidySession(desk.orbit.me, error => { throw error; });

test("the window starts with the suggested tags only and tidies the precise folder and choices shown", { tags: ["property.tidy-choices", "property.normalize-all", "property.undo"] }, async t => {
  const desk = await new TidyDesk().start(files), page = session(desk);
  t.after(() => desk.close());
  await desk.world.finish(page.open(false));
  assert.deepEqual(page.preview.value!.choice.removeTags, ["coast"]);
  assert.deepEqual(page.preview.value!.choice.removeProperties, []);
  page.folder.value = "A";
  await desk.world.finish(page.scan());
  assert.equal(page.preview.value!.notes, 1);
  await desk.world.finish(page.choose("removeTags", "coast", false));
  await desk.world.finish(page.choose("removeProperties", "project", true));
  assert.deepEqual(page.preview.value!.choice.removeTags, []);
  assert.deepEqual(page.preview.value!.choice.removeProperties, ["project"]);
  await desk.world.finish(page.tidy());
  assert.equal(page.result.value!.notes, 1);
  assert.match(desk.text("A/Coast.md"), /coast/);
  assert.doesNotMatch(desk.text("A/Coast.md"), /project/);
  assert.equal(desk.text("B/Coast.md"), files["B/Coast.md"]);
  const history = session(desk);
  await desk.world.finish(history.open(true));
  assert.equal(history.result.value!.run, page.result.value!.run);
  await desk.world.finish(history.undo());
  assert.equal(history.result.value!.state, "undone");
  assert.deepEqual(Object.fromEntries(desk.pages.files), files);
});

test("Stop keeps an interrupted run at the top on reopening and Go on uses its saved choices", { tags: ["property.normalize-all", "property.undo"] }, async t => {
  const desk = await new TidyDesk().start(files), page = session(desk);
  t.after(() => desk.close());
  await desk.world.finish(page.open(false));
  desk.pages.meanwhile = when => { if (when === "replaced") page.stop(); };
  await desk.world.finish(page.tidy());
  desk.pages.meanwhile = () => {};
  assert.equal(page.result.value!.state, "writing");
  const next = session(desk);
  await desk.world.finish(next.open(false));
  assert.equal(next.result.value!.run, page.result.value!.run);
  assert.equal(next.preview.value, null);
  await desk.world.finish(next.resume());
  assert.equal(next.result.value!.state, "done");
  assert.equal(desk.all().length, 1);
  for (const path of Object.keys(files)) assert.doesNotMatch(desk.text(path), /coast/);
  await desk.world.finish(next.undo());
  assert.deepEqual(Object.fromEntries(desk.pages.files), files);
});

const on = pages();
declare const property: Bench;

test("the window groups repeated changes and reasons, pages the paths and keeps one primary action in the foot", { tags: ["property.normalize-all", "property.undo"] }, t => on(t, "lang=en", async ({ screen, until, press }) => {
  const rows = Array.from({ length: 301 }, (_, i) => ({
    path: "Field/" + i + ".md", changes: [{ what: "set" as const, name: i ? "updated" : "added" }], kept: [], missing: [], refused: null,
  }));
  const preview: Look = {
    choice: { look: "look", notes: rows.length, removeTags: [], removeProperties: [] },
    notes: rows.length, rows, tags: [], properties: [], next: null,
  };
  const result: Tidied = {
    run: "run:field", name: "Field", at: new Date(0).toISOString() as Tidied["at"], state: "done", notes: rows.length, left: 3,
    rows: [{ path: "Field/0.md", why: "gone" }, { path: "Field/1.md", why: "changed" }, { path: "Field/2.md", why: "changed" }], next: null,
  };
  await screen.run((preview, result) => property.tidy(preview, result), preview, result);
  const folds = (label: string) => screen.run(label => {
    const group = [...document.querySelectorAll(".orbit-disclosure")].find(node => node.querySelector("[hidden]")?.textContent === label);
    return group && [...group.querySelectorAll(".orbit-disclosure-word")].map(node => node.textContent!.trim());
  }, label);
  const primary = () => screen.run(() => [...document.querySelectorAll('button[data-tone="main"]')].map(node => node.closest(".orbit-setting-sheet-act") ? node.textContent!.trim() : "outside the foot"));
  await until("preview", () => document.body.innerText.includes("Tidy 301 notes"));
  assert.deepEqual(await folds("Notes that change"), ["Update updated · 300 notes", "Update added · 1 note"]);
  assert.deepEqual(await primary(), ["Tidy 301 notes"]);
  await press("300 notes");
  await until("page of paths", () => document.body.innerText.includes("Next page"));
  const paths = () => screen.run(() => [...document.querySelectorAll(".orbit-disclosure-body .orbit-setting-item")].map(row => row.textContent!.match(/Field\/\d+\.md/)?.[0]));
  assert.deepEqual(await paths(), rows.slice(1, 11).map(row => row.path));
  await press("Next page");
  assert.deepEqual(await paths(), rows.slice(11, 21).map(row => row.path));
  await press("Tidy 301 notes");
  await until("result", () => document.body.innerText.includes("Tidied 298 notes"));
  assert.deepEqual(await folds("Notes left unchanged"), ["it was changed since · 2 notes", "the note is no longer there · 1 note"]);
  assert.deepEqual(await primary(), ["Undo"]);
  await press("2 notes");
  assert.deepEqual(await paths(), ["Field/1.md", "Field/2.md"]);
}));

for (const changedLook of [true, false]) {
  test(changedLook ? "a different preview starts each open fold on page one" : "a shrinking fold cannot stay past its last page", { tags: ["property.normalize-all", "property.tidy-choices"] }, t => on(t, "lang=en", async ({ screen, until, press }) => {
    const rows = Array.from({ length: 21 }, (_, i) => ({
      path: "Field/" + i + ".md", changes: [{ what: "set" as const, name: "updated" }], kept: [], missing: [], refused: null,
    }));
    const preview: Look = {
      choice: { look: "first", notes: rows.length, removeTags: [], removeProperties: [] },
      notes: rows.length, rows, tags: [], properties: [{ name: "project", notes: 1, examples: [] }], next: null,
    };
    const size = changedLook ? 12 : 2;
    const changed: Look = { ...preview, rows: rows.slice(0, size), choice: { ...preview.choice, look: changedLook ? "second" : "first", notes: size, removeProperties: ["project"] } };
    await screen.run((preview, changed) => property.tidy(preview, undefined, changed), preview, changed);
    await press("Update updated");
    await press("Next page");
    await until("second page", () => document.body.innerText.includes("Field/10.md"));
    await press("Custom properties:");
    await screen.run(() => document.querySelector<HTMLInputElement>(".orbit-checkbox input")!.click());
    await until("new preview", size => document.body.innerText.includes("Tidy " + size + " notes"), size);
    const shown = await screen.run(() => [...document.querySelectorAll(".orbit-disclosure-body .orbit-setting-item")].map(row => row.textContent!.match(/Field\/\d+\.md/)?.[0]));
    assert.deepEqual(shown, changed.rows.slice(0, 10).map(row => row.path));
  }));
}

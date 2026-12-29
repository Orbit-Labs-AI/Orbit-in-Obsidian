import assert from "node:assert/strict";
import { test } from "node:test";
import { ChangeSet, Text } from "@codemirror/state";
import { ensureFile } from "../../../src/contracts/document.ts";
import { editorModule, noteMarks, type NoteEditStep, type NoteMark, type NoteMarkHost, type NoteMarksCode, type NoteViewMode } from "../../../src/contracts/editor.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { archiveFolder, archiveNote, deleteNote, impact, lifecycleModule, noteLinks, type NoteLinks } from "../../../src/contracts/lifecycle.ts";
import { offer, updateSettings, type Module, type Setup } from "../../../src/kernel/index.ts";
import { createFakeSurroundings } from "../../kit/services/surroundings.ts";
import { surroundings } from "../../../src/contracts/services.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "../document/harness.ts";

const lifecycle: Module = { of: lifecycleModule, load: () => import("../../../src/modules/lifecycle/index.ts") };
const editor: Module = { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") };
const guardMod: Module = { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") };

class MarksDevice extends VaultDevice {
  readonly #extra: Partial<Setup>;
  constructor(world: World, extra: Partial<Setup> = {}, extraMods: readonly Module[] = []) {
    super(world, [...extraMods, editor, lifecycle]);
    this.#extra = extra;
  }
  override setup(): Setup {
    const base = super.setup();
    return {
      ...base,
      ...this.#extra,
      services: [...(base.services ?? []), ...(this.#extra.services ?? [])],
    };
  }
}

class FakePane implements NoteMarkHost {
  readonly note: string;
  readonly pane: string;
  readonly mode: NoteViewMode;
  version = Symbol();
  marks: readonly NoteMark[] = [];
  sets = 0;
  #doc: Text;
  #visible: readonly { readonly from: number; readonly to: number }[] | null;
  readonly #changes = new Set<Parameters<NoteMarkHost["onChange"]>[0]>();
  readonly #viewports = new Set<() => void>();

  constructor(text: string, options: { note?: string; pane?: string; mode?: NoteViewMode | "reading"; visible?: readonly { readonly from: number; readonly to: number }[] } = {}) {
    this.note = options.note ?? "Index.md";
    this.pane = options.pane ?? "pane-1";
    this.mode = (options.mode ?? "live") as NoteViewMode;
    this.#doc = Text.of(text.split("\n"));
    this.#visible = options.visible ?? null;
  }

  get length() { return this.#doc.length; }
  get text() { return this.#doc.toString(); }
  slice(from: number, to: number) { return this.#doc.sliceString(from, to); }
  visible() { return this.#visible ?? [{ from: 0, to: this.length }]; }
  rectOf() { return null; }
  scrollTo() {}
  set(marks: readonly NoteMark[], version: symbol) {
    assert.equal(version, this.version, "marks must match the host's current source version");
    this.sets++;
    this.marks = marks;
    return true;
  }
  onChange(listener: Parameters<NoteMarkHost["onChange"]>[0]) {
    this.#changes.add(listener);
    return () => { this.#changes.delete(listener); };
  }
  onViewport(listener: () => void) {
    this.#viewports.add(listener);
    return () => { this.#viewports.delete(listener); };
  }
  scroll(from: number, to: number) {
    this.#visible = [{ from, to }];
    for (const listener of [...this.#viewports]) listener();
  }
  edit(...changes: readonly { readonly from: number; readonly to?: number; readonly insert?: string }[]) {
    const step = ChangeSet.of(changes, this.length);
    this.#doc = step.apply(this.#doc);
    this.version = Symbol();
    const changed: { from: number; to: number }[] = [];
    step.iterChangedRanges((_a, _b, from, to) => changed.push({ from, to }));
    for (const listener of [...this.#changes]) listener(changed, step.desc as NoteEditStep);
  }
}

async function linkMarksCode(device: VaultDevice): Promise<NoteMarksCode> {
  return await new Promise<NoteMarksCode>((resolve, reject) => {
    let stop: (() => void) | undefined;
    let done = false;
    stop = device.orbit.me.items(noteMarks, items => {
      const found = items.find(item => item.id === "lifecycle.link-marks");
      if (!found || done) return;
      done = true;
      stop?.();
      found.load().then(resolve, reject);
    });
    if (done) stop?.();
  });
}

test("marks wiki, markdown, embedded and reference links to archived and deleted notes in both languages, and skips code/comments/math/frontmatter", { tags: ["lifecycle.link-marks"] }, async () => {
  for (const language of ["en", "zh"] as const) {
    const world = new World(language === "en" ? 10 : 11);
    const device = new MarksDevice(world, { language });
    const { vault } = device;
    vault.seed("Plans/Old.md", "# Old");
    vault.seed("Plans/Gone.md", "# Gone");
    vault.seed("Plans/Live.md", "# Live");
    vault.seed("Archive/Plans/Direct.md", "# Direct");

    const { me } = await device.open();
    await world.finish(me.call(ensureFile, { path: "Plans/Old.md" }));
    await world.finish(me.call(ensureFile, { path: "Plans/Gone.md" }));

    const arcPreview = (await world.finish(me.call(impact, { path: "Plans/Old.md", action: "archive" }))).out;
    await world.finish(me.call(archiveNote, { path: "Plans/Old.md", stamp: arcPreview.stamp }));
    await world.run();

    const delPreview = (await world.finish(me.call(impact, { path: "Plans/Gone.md", action: "delete" }))).out;
    await world.finish(me.call(deleteNote, { path: "Plans/Gone.md", stamp: delPreview.stamp }));
    await world.run();

    const body = [
      "---",
      'ref: "[[Old]]"',
      "---",
      "Wiki [[Old]] and alias [[Old|Old plan]] and heading [[Old#Intro]] and embed ![[Old]]",
      "Markdown [Old md](Plans/Old.md) and embed ![Old img](Plans/Old.md) and direct [[Direct]]",
      "Deleted [[Gone]] and embed ![[Gone]] and md [Gone md](Plans/Gone.md)",
      "Ref [arc ref][a] and [del ref][d]",
      "Live [[Live]] and missing [[NeverCreated]] and external [Web](https://example.com) and self [[#Intro]]",
      "`[[Old]] [Gone](Plans/Gone.md)`",
      "```md",
      "[[Old]] ![[Gone]] [x](Plans/Old.md)",
      "```",
      "    [[Old]]",
      "<code>[[Old]]</code> <pre>[[Gone]]</pre>",
      "<!-- [[Old]] --> %% [[Gone]] %% $[[Old]]$",
      "",
      "[a]: Plans/Old.md",
      "[d]: Plans/Gone.md",
    ].join("\n");

    const code = await linkMarksCode(device);
    for (const mode of ["live", "reading"] as const) {
      const pane = new FakePane(body, { note: "Index.md", mode });
      const stop = code.watch(pane);
      const marked = pane.marks.map(mark => ({
        snippet: pane.slice(mark.from, mark.to),
        state: mark.attrs?.["data-link-state"],
        text: mark.badge?.text,
        icon: mark.badge?.icon,
        tone: mark.tone,
        title: mark.title,
        label: mark.badge?.label,
      }));
      const expectedArchived = language === "zh" ? "已归档" : "Archived";
      const expectedDeleted = language === "zh" ? "已删除" : "Deleted";
      assert.deepEqual(
        marked.map(m => [m.snippet, m.state, m.text, m.icon, m.tone]),
        [
          ["[[Old]]", "archived", expectedArchived, "archive", "muted"],
          ["[[Old|Old plan]]", "archived", expectedArchived, "archive", "muted"],
          ["[[Old#Intro]]", "archived", expectedArchived, "archive", "muted"],
          ["![[Old]]", "archived", expectedArchived, "archive", "muted"],
          ["[Old md](Plans/Old.md)", "archived", expectedArchived, "archive", "muted"],
          ["![Old img](Plans/Old.md)", "archived", expectedArchived, "archive", "muted"],
          ["[[Direct]]", "archived", expectedArchived, "archive", "muted"],
          ["[[Gone]]", "deleted", expectedDeleted, "trash-2", "warn"],
          ["![[Gone]]", "deleted", expectedDeleted, "trash-2", "warn"],
          ["[Gone md](Plans/Gone.md)", "deleted", expectedDeleted, "trash-2", "warn"],
          ["[arc ref][a]", "archived", expectedArchived, "archive", "muted"],
          ["[del ref][d]", "deleted", expectedDeleted, "trash-2", "warn"],
        ],
      );
      assert.ok(marked.every(m => Boolean(m.title) && Boolean(m.label)));
      stop();
    }

    const sourcePane = new FakePane(body, { note: "Index.md", mode: "source" });
    const stopSource = code.watch(sourcePane);
    assert.deepEqual(sourcePane.marks, []);
    stopSource();

    const archivedPane = new FakePane("[[Old]] [[Gone]]", { note: "Archive/Index.md", mode: "live" });
    const stopArchived = code.watch(archivedPane);
    assert.deepEqual(
      archivedPane.marks.map(m => [archivedPane.slice(m.from, m.to), m.attrs?.["data-link-state"]]),
      [["[[Gone]]", "deleted"]],
    );
    stopArchived();

    await device.close();
  }
});

test("marks clear within a second after archived or deleted notes return, and follow archiveFolder setting", { tags: ["lifecycle.link-marks"] }, async () => {
  const world = new World(12);
  const fakeSurr = createFakeSurroundings({ initial: { language: "en" }, emit: () => {}, signal: new AbortController().signal });
  let linkListeners = new Set<() => void>();
  let vaultRef!: VaultDevice["vault"];
  const fakeLinks: NoteLinks = {
    complete: true,
    markdown: path => vaultRef.service.get(path) ? `[[${path}]]` : null,
    usedBy: () => [],
    uses: () => [],
    follow: () => null,
    write: path => path,
    leads(link) {
      const clean = link.split("#")[0]!.split("|")[0]!.trim();
      if (vaultRef.service.get(clean)) return clean;
      if (vaultRef.service.get(clean + ".md")) return clean + ".md";
      const match = [...vaultRef.service.all()].find(f => !f.folder && (f.path.endsWith("/" + clean + ".md") || f.path.endsWith("/" + clean)));
      return match ? match.path : null;
    },
    watch(changed) {
      linkListeners.add(changed);
      return () => { linkListeners.delete(changed); };
    },
  };

  const device = new MarksDevice(world, {
    language: "en",
    services: [offer(noteLinks, fakeLinks), offer(surroundings, fakeSurr.service)],
  });
  const { vault } = device;
  vaultRef = vault;
  vault.seed("Plans/Old.md", "# Old");
  vault.seed("Plans/Gone.md", "# Gone");
  vault.seed("VaultDone/Custom.md", "# Custom");

  const { me } = await device.open();
  await world.finish(me.call(ensureFile, { path: "Plans/Old.md" }));
  await world.finish(me.call(ensureFile, { path: "Plans/Gone.md" }));

  const arcPreview = (await world.finish(me.call(impact, { path: "Plans/Old.md", action: "archive" }))).out;
  await world.finish(me.call(archiveNote, { path: "Plans/Old.md", stamp: arcPreview.stamp }));
  const delPreview = (await world.finish(me.call(impact, { path: "Plans/Gone.md", action: "delete" }))).out;
  await world.finish(me.call(deleteNote, { path: "Plans/Gone.md", stamp: delPreview.stamp }));
  await world.run();

  const code = await linkMarksCode(device);
  const pane = new FakePane("[[Old]] [Old](Plans/Old.md) [[Gone]] [[Custom]]", { note: "Index.md", mode: "live" });
  const stop = code.watch(pane);
  assert.deepEqual(
    pane.marks.map(m => [pane.slice(m.from, m.to), m.attrs?.["data-link-state"]]),
    [["[[Old]]", "archived"], ["[Old](Plans/Old.md)", "archived"], ["[[Gone]]", "deleted"]],
  );

  let clearedAt = -1;
  const origSet = pane.set.bind(pane);
  pane.set = (marks, version) => {
    const ok = origSet(marks, version);
    if (ok && marks.length === 0 && clearedAt < 0) clearedAt = world.now;
    return ok;
  };
  const startedAt = world.now;
  vault.rename("Archive/Plans/Old.md", "Plans/Old.md", { is: "other" });
  vault.create("Plans/Gone.md", "# Gone returned", { is: "other" });
  for (const cb of linkListeners) cb();
  await world.run();

  assert.equal(pane.marks.length, 0);
  assert.ok(clearedAt >= startedAt && clearedAt - startedAt < 1000, `expected recovery under 1000ms, got ${clearedAt - startedAt}ms`);

  await world.finish(me.call(updateSettings, { for: "team", set: { [archiveFolder.id]: "VaultDone" } }));
  await world.run();
  assert.deepEqual(
    pane.marks.map(m => [pane.slice(m.from, m.to), m.attrs?.["data-link-state"]]),
    [["[[Custom]]", "archived"]],
  );

  pane.edit({ from: pane.length, to: pane.length, insert: " [[Custom]]" });
  await world.run();
  assert.equal(pane.marks.length, 2);

  stop();
  await device.close();
});

test("5,000 links in a note stay under 16 ms per frame on open, scroll, edit and return", { tags: ["lifecycle.link-marks"] }, async () => {
  const world = new World(13);
  const device = new MarksDevice(world, { language: "en" });
  const { vault } = device;
  vault.seed("Archive/Old.md", "# Old");
  vault.seed("Live.md", "# Live");
  vault.seed("Gone.md", "# Gone");
  const { me } = await device.open();
  await world.finish(me.call(ensureFile, { path: "Gone.md" }));
  const delPreview = (await world.finish(me.call(impact, { path: "Gone.md", action: "delete" }))).out;
  await world.finish(me.call(deleteNote, { path: "Gone.md", stamp: delPreview.stamp }));
  await world.run();

  const lines: string[] = [];
  for (let i = 0; i < 5000; i++) {
    const target = i % 10 === 0 ? "Old" : i % 15 === 0 ? "Gone" : "Live";
    lines.push(`- Item ${i}: [[${target}]]`);
  }
  const big = lines.join("\n");
  const code = await linkMarksCode(device);
  const pane = new FakePane(big, { note: "Huge.md", mode: "live", visible: [{ from: 0, to: 2500 }] });

  const t0 = performance.now();
  const stop = code.watch(pane);
  const openMs = performance.now() - t0;
  assert.ok(pane.marks.length > 0, "visible links in the first viewport must be marked");
  assert.ok(openMs < 16, `open took ${openMs.toFixed(2)}ms (budget 16ms)`);

  let worstScroll = 0;
  for (let step = 0; step < 20; step++) {
    const start = Math.floor((step / 20) * (big.length - 2500));
    const s0 = performance.now();
    pane.scroll(start, start + 2500);
    const dt = performance.now() - s0;
    if (dt > worstScroll) worstScroll = dt;
    assert.ok(pane.marks.length > 0);
  }
  assert.ok(worstScroll < 16, `worst scroll frame took ${worstScroll.toFixed(2)}ms (budget 16ms)`);

  const e0 = performance.now();
  pane.edit({ from: 10, to: 10, insert: "x" });
  const editSyncMs = performance.now() - e0;
  assert.ok(editSyncMs < 16, `edit sync took ${editSyncMs.toFixed(2)}ms (budget 16ms)`);

  await world.run();
  stop();
  await device.close();
});

test("large note with a fenced code block spanning lines 10..4900 suppresses marks inside the fence while marking outside under 16 ms", { tags: ["lifecycle.link-marks"] }, async () => {
  const world = new World(14);
  const device = new MarksDevice(world, { language: "en" });
  const { vault } = device;
  vault.seed("Archive/Old.md", "# Old");
  vault.seed("Live.md", "# Live");
  await device.open();
  await world.run();

  const lines: string[] = [];
  for (let i = 0; i < 5000; i++) {
    if (i === 10) lines.push("```markdown");
    else if (i === 4900) lines.push("```");
    else lines.push(`- Line ${i}: [[Old]] and [[Live]]`);
  }
  const big = lines.join("\n");
  const code = await linkMarksCode(device);
  const midOffset = big.indexOf("- Line 2500:");
  const endOffset = big.indexOf("- Line 4905:");
  const pane = new FakePane(big, { note: "HugeFence.md", mode: "live", visible: [{ from: 0, to: 180 }] });

  const t0 = performance.now();
  const stop = code.watch(pane);
  const openMs = performance.now() - t0;
  assert.ok(pane.marks.length > 0, "links before line 10 must be marked");
  assert.ok(openMs < 16, `open took ${openMs.toFixed(2)}ms (budget 16ms)`);

  const s0 = performance.now();
  pane.scroll(midOffset, midOffset + 1200);
  const midMs = performance.now() - s0;
  assert.equal(pane.marks.length, 0, "links inside fenced code block spanning lines 10..4900 must stay unmarked");
  assert.ok(midMs < 16, `mid scroll took ${midMs.toFixed(2)}ms (budget 16ms)`);

  const s1 = performance.now();
  pane.scroll(endOffset, Math.min(big.length, endOffset + 1200));
  const endMs = performance.now() - s1;
  assert.ok(pane.marks.length > 0, "links after closing fence at line 4900 must be marked");
  assert.ok(endMs < 16, `end scroll took ${endMs.toFixed(2)}ms (budget 16ms)`);

  stop();
  await device.close();
});

test("shared note linking to a private destination discloses no archived or deleted badge or status", { tags: ["lifecycle.link-marks"] }, async () => {
  const world = new World(15);
  const device = new MarksDevice(world, { workspace: { kind: "team", name: "Team" }, language: "en" }, [guardMod]);
  const { vault } = device;
  vault.seed("Archive/Private/Secret.md", "# Archived secret");
  vault.seed("Archive/Plans/Public.md", "# Archived public");
  const { me } = await device.open();
  await world.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private" } }));
  await world.run();

  const code = await linkMarksCode(device);
  const sharedPane = new FakePane("[[Private/Secret]] [[Private/Deep/Note]] [[Plans/Public]]", { note: "Plans/Index.md", mode: "live" });
  const stopShared = code.watch(sharedPane);
  assert.deepEqual(
    sharedPane.marks.map(m => [sharedPane.slice(m.from, m.to), m.attrs?.["data-link-state"]]),
    [["[[Plans/Public]]", "archived"]],
    "shared note must not disclose archived status for a private destination",
  );
  stopShared();

  const privatePane = new FakePane("[[Private/Secret]]", { note: "Private/MyIndex.md", mode: "live" });
  const stopPrivate = code.watch(privatePane);
  assert.deepEqual(
    privatePane.marks.map(m => [privatePane.slice(m.from, m.to), m.attrs?.["data-link-state"]]),
    [["[[Private/Secret]]", "archived"]],
    "private note may still show status for its own private destination",
  );
  stopPrivate();
  await device.close();
});

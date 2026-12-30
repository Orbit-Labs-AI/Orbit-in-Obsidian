import assert from "node:assert/strict";
import test from "node:test";
import { detailModule } from "../../../src/contracts/detail.ts";
import { docmodelModule, getOutline } from "../../../src/contracts/docmodel.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { documentModule, ensureFile } from "../../../src/contracts/document.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { finishSeen, finishTask, taskModule, tasks } from "../../../src/contracts/task.ts";
import { reconcileNote } from "../../../src/contracts/task-notes.ts";
import {
  createNote, createTemplate, folderSetting, folderTemplates, getTemplate, insertTemplate, keepRun, listTemplates, openTemplates,
  templateDialog, templateHost, templateModule, templateRuns, undoTemplate, type TemplateHost,
} from "../../../src/contracts/template.ts";
import { files, filesChanged, offer, pages, Refusal, switchModule, undo, updateSettings } from "../../../src/kernel/index.ts";
import type { FileInfo, Files, Setup } from "../../../src/kernel/index.ts";
import { drawSettingRow } from "../../../src/modules/config/rows.ts";
import { settingsStay } from "../../../src/modules/config/stay.ts";
import { createSignalBridge } from "../../../src/platform/services/bridge.ts";
import { formatMoment } from "../../../src/platform/services/templates.ts";
import { fillTemplate } from "../../../src/modules/template/fill.ts";
import { sanitizeFileName } from "../../../src/modules/template/read.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Pages } from "../../ui/shell/pages.ts";
import { MemoryPages } from "../docmodel/pages.ts";

class TemplateDevice extends Device {
  readonly bridge: ReturnType<typeof createSignalBridge>;
  readonly pages = new MemoryPages();
  readonly trashed: string[] = [];
  scans = 0;
  hostConfig: TemplateHost = {
    folders: ["Templates"],
    dayFormat: "YYYY-MM-DD",
    timeFormat: "HH:mm",
    ofFolders: {},
    write: formatMoment,
  };

  readonly ws: { readonly kind: "solo" | "team"; readonly name: string };
  screensService?: Screens;

  constructor(world: World, workspace: { readonly kind: "solo" | "team"; readonly name: string } = { kind: "team", name: "Harbour" }) {
    const bridge = createSignalBridge();
    super(world, [
      bridge.module,
      { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
      { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
      { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
      { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
      { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
      { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
      { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") }, { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
      { of: templateModule, load: () => import("../../../src/modules/template/index.ts") },
    ], "ada");
    this.bridge = bridge;
    this.ws = workspace;
  }

  override host() {
    return { ...super.host(), privacy: { sharedSync: true, tell: () => {} } };
  }
  override setup(): Setup {
    const info = (path: string): FileInfo => ({ path, bytes: this.pages.files.get(path)!.length, changed: 1, folder: false });
    const store: Files = {
      all: () => { this.scans++; return [...this.pages.files.keys()].map(info); },
      get: path => (this.pages.files.has(path) ? info(path) : undefined),
      read: async path => this.pages.files.get(path)!,
      bytes: async path => new TextEncoder().encode(this.pages.files.get(path)!),
      write: async (path, seen, text) => {
        if (seen !== null || this.pages.files.has(path)) return false;
        this.pages.files.set(path, text);
        this.pages.meanwhile("replaced", path);
        return true;
      },
      move: async () => false,
      trash: async path => {
        this.trashed.push(path);
        this.pages.files.delete(path);
        this.pages.meanwhile("replaced", path);
      },
    };
    const base = super.setup();
    return {
      ...base,
      workspace: this.ws,
      environment: { role: "maintainer" },
      services: [
        ...base.services!,
        offer(files, { for: () => store }),
        offer(pages, this.pages),
        offer(templateHost, this.hostConfig),
        ...(this.screensService ? [offer(screens, this.screensService)] : []),
      ],
    };
  }
}

async function openTemplatesEnv(notes: Readonly<Record<string, string>>, workspace?: { readonly kind: "solo" | "team"; readonly name: string }) {
  const dev = new TemplateDevice(new World(), workspace);
  for (const [p, text] of Object.entries(notes)) dev.pages.files.set(p, text);
  await startTemplates(dev);
  return dev;
}

async function startTemplates(dev: TemplateDevice) {
  await dev.open();
  await dev.world.finish(dev.orbit.part("guard").start());
  if (dev.ws.kind === "team") await dev.world.finish(dev.orbit.me.call(updateSettings, {
    for: "team", set: { [privateFolder.id]: "Private" },
  }, { press: dev.orbit.press() }));
  await dev.world.finish(dev.orbit.part("template").start());
  await dev.world.finish(dev.orbit.part("task").start());
}

test("dates, YAML escaping, orbit form blocks, Templater static reading and Windows filenames work safely", {
  tags: ["template.dates", "template.templater", "template.form", "template.questions"],
}, () => {
  const fixedNow = new Date(2026, 11, 29, 9, 45, 0).getTime();
  const host: TemplateHost = { folders: ["Templates"], dayFormat: "YYYY-MM-DD", timeFormat: "HH:mm", ofFolders: {}, write: formatMoment };

  const source = [
    "---",
    "template-about: Weekly review",
    "template-folder: Reviews",
    'template-title: "{{date}} {{Topic}}"',
    'owner: "{{Owner: person}}"',
    "---",
    "# {{title}}",
    "Today: {{date}} {{time}} Next week: {{date+7d}} Yesterday: <% tp.date.yesterday('YYYY/MM/DD') %>",
    "Kind: {{Kind: review | planning}} Room: {{Room = Harbour}}",
    "Prompt: <% tp.system.prompt('Client', 'Acme') %> Choice: <% tp.system.suggester(['A', 'B'], ['A', 'B'], false, 'Tier') %>",
    "Include: <% tp.file.include('[[Header]]') %> Missing: <% tp.file.include('[[Missing]]') %>",
    "<%* const danger = 'never run'; %>",
    "```js",
    "const raw = '{{Topic}} <%* stay %>';",
    "```",
    "```orbit",
    "kind: form",
    'title: "{{Topic}}"',
    "```",
    "{{cursor}}Body text",
  ].join("\n");

  const filled = fillTemplate(source, {
    host,
    now: fixedNow,
    answers: { Topic: "Harbour: 2026", Owner: "ada", Kind: "review", Tier: "B" },
    loadInclude: name => name === "Header" ? "Included for {{Topic}}" : null,
  });

  assert.equal(filled.title, "2026-12-29 Harbour: 2026");
  assert.equal(filled.folder, "Reviews");
  assert.ok(!filled.text.includes("template-about"));
  assert.ok(filled.text.includes("owner: ada"));
  assert.ok(filled.text.includes("Today: 2026-12-29 09:45 Next week: 2027-01-05 Yesterday: 2026/12/28"));
  assert.ok(filled.text.includes("Kind: review Room: Harbour"));
  assert.ok(filled.text.includes("Prompt: Acme Choice: B"));
  assert.ok(filled.text.includes("Included for Harbour: 2026"));
  assert.ok(!filled.text.includes("danger"));
  assert.ok(filled.text.includes("const raw = '{{Topic}} <%* stay %>';"));
  assert.ok(filled.text.includes('title: "Harbour: 2026"'));
  assert.ok(!filled.text.includes("{{cursor}}"));
  assert.equal(typeof filled.cursor, "number");
  assert.equal(filled.left.length, 2);
  assert.deepEqual(filled.left.map(x => x.why).sort(), ["missing", "program"]);
  assert.equal(sanitizeFileName("CON"), "CON_");
  assert.equal(sanitizeFileName("Q4: Plan / Draft..."), "Q4 Plan Draft");
});

test("template.list, template.get, template.create and template.folder discover, search by Pinyin, and create examples", {
  tags: ["template.choose", "template.folder", "template.examples", "template.save"],
}, async () => {
  const dev = await openTemplatesEnv({
    "Notes/Draft.md": "# Harbour Plan\n\nClient is Northwind.\n",
  });

  const ex = await dev.world.finish(dev.orbit.me.call(createTemplate, { from: { example: "meeting" }, name: "会议纪要" }));
  assert.equal(ex.out.template, "Templates/会议纪要.md");

  const saved = await dev.world.finish(dev.orbit.me.call(createTemplate, {
    from: { file: "Notes/Draft.md", blanks: { Northwind: "Client" } },
    name: "Plan Template",
  }));
  assert.equal(saved.out.template, "Templates/Plan Template.md");
  assert.equal(dev.pages.files.get("Notes/Draft.md"), "# Harbour Plan\n\nClient is Northwind.\n");
  assert.ok(dev.pages.files.get("Templates/Plan Template.md")!.includes("{{Client}}"));

  const listed = await dev.world.finish(dev.orbit.me.call(listTemplates, { words: "hyjy" }));
  assert.equal(listed.out.folder, "Templates");
  assert.equal(listed.out.templates.length, 1);
  assert.equal(listed.out.templates[0]!.name, "会议纪要");

  const detail = await dev.world.finish(dev.orbit.me.call(getTemplate, { template: "Plan Template", answers: { Client: "Fjord" } }));
  assert.equal(detail.out.blanks.length, 1);
  assert.equal(detail.out.blanks[0]!.name, "Client");
  assert.ok(detail.out.text!.includes("Client is Fjord."));

  await dev.world.finish(dev.orbit.me.call(updateSettings, { set: { [folderSetting.id]: "CustomTemplates" }, for: "team" }));
  const switched = await dev.world.finish(dev.orbit.me.call(listTemplates, {}));
  assert.equal(switched.out.folder, "CustomTemplates");
  assert.equal(switched.out.templates.length, 0);

  await dev.close();
});

test("exact template paths and includes need no vault scan; ambiguous names never pick a match", {
  tags: ["template.choose", "template.templater"],
}, async t => {
  const dev = await openTemplatesEnv({
    "Templates/Meeting.md": "<% tp.file.include('[[Header]]') %> / <% tp.file.include('[[Footer]]') %>",
    "Templates/Header.md": "Header in folder",
    "Templates/Nested/Header.md": "Nested",
    "Footer.md": "Direct",
    "Templates/Footer.md": "Footer in folder",
    "Templates/A/Brief.md": "First",
    "Templates/B/Brief.md": "Second",
    "Templates/Ambiguous.md": "<% tp.file.include('[[Brief]]') %>",
  });
  t.after(() => dev.close());
  const preview = (template: string) => dev.world.finish(dev.orbit.me.call(getTemplate, { template, answers: {} }));
  const before = dev.scans;
  assert.equal((await preview("Meeting")).out.text?.trim(), "Header in folder / Direct");
  assert.equal(dev.scans, before);
  await assert.rejects(() => preview("Brief"), { code: "several" });
  const { out } = await preview("Ambiguous");
  assert.doesNotMatch(out.text!, /First|Second/);
  assert.equal(out.left.length, 1);
});

test("an undecided template cannot create a note, task or run", { tags: ["template.note"] }, async t => {
  const dev = new TemplateDevice(new World(9203));
  dev.pages.files.set("Templates/Undecided.md", "# {{title}}\n- [ ] Secret task");
  await dev.open();
  t.after(() => dev.close());
  for (const id of ["guard", "document", "docmodel", "task", "template"]) await dev.world.finish(dev.orbit.part(id).start());
  await dev.world.finish(dev.orbit.still());
  await assert.rejects(dev.world.finish(dev.orbit.me.call(createNote, {
    template: "Templates/Undecided.md", title: "Out", folder: "Notes", answers: { title: "Leaked" },
  })), { code: "private" });
  assert.ok(!dev.pages.files.has("Notes/Out.md"));
  assert.equal([...dev.orbit.me.all(tasks)].length, 0);
  assert.equal([...dev.orbit.me.all(templateRuns)].length, 0);
});

test("a private note can only be saved as a template in a private folder", { tags: ["template.save"] }, async t => {
  const path = "Private/SecretBrief.md", text = "# Secret Brief\nTOP_SECRET_MERGE";
  const dev = await openTemplatesEnv({ [path]: text });
  t.after(() => dev.close());
  const { out: { file } } = await dev.world.finish(dev.orbit.me.call(ensureFile, { path }));
  const save = () => dev.world.finish(dev.orbit.me.call(createTemplate, { from: { file }, name: "SharedCopy" }));
  await assert.rejects(save(), { code: "private" });
  assert.ok(!dev.pages.files.has("Templates/SharedCopy.md"));
  await dev.world.finish(dev.orbit.me.call(updateSettings, { for: "team", set: { [folderSetting.id]: "Private/Templates" } }));
  await save();
  assert.equal(dev.pages.files.get("Private/Templates/SharedCopy.md"), text);
});

test("private template includes never enter shared notes or tasks, including through a nested include", {
  tags: ["template.note", "template.insert", "template.tasks"],
}, async t => {
  const dev = await openTemplatesEnv({
    "Templates/Outer.md": "Intro ".repeat(100) + "\n<% tp.file.include('[[Inner]]') %>",
    "Templates/Inner.md": "<% tp.file.include('[[Private/Diary]]') %>",
    "Private/Diary.md": "Confidential\n- [ ] {{task}} Private follow-up",
    "Notes/Target.md": "Before",
  });
  t.after(() => dev.close());
  const { out } = await dev.world.finish(dev.orbit.me.call(getOutline, { file: "Notes/Target.md" }));
  const refused = (err: unknown) => err instanceof Refusal && err.code === "private";
  await assert.rejects(() => dev.world.finish(dev.orbit.me.call(createNote, { template: "Outer", title: "Copy", folder: "Notes" })), refused);
  await assert.rejects(() => dev.world.finish(dev.orbit.me.call(insertTemplate, { template: "Inner", file: "Notes/Target.md", since: out.version })), refused);
  await assert.rejects(() => dev.world.finish(dev.orbit.me.call(createNote, { template: "Outer", title: "Copy", folder: "Private" })), refused);
  assert.ok(!dev.pages.files.has("Notes/Copy.md") && !dev.pages.files.has("Private/Copy.md"));
  assert.equal(dev.pages.files.get("Notes/Target.md"), "Before");
  assert.equal([...dev.orbit.me.all(tasks)].length, 0);
  assert.equal([...dev.orbit.me.all(templateRuns)].length, 0);
  await dev.world.finish(dev.orbit.me.call(createNote, { template: "Outer", title: "Copy", folder: "Private", tasks: [] }));
  assert.ok(dev.pages.files.get("Private/Copy.md")?.includes("Confidential"));
});

test("a shared include can be written and an include in a fenced code example is not a dependency", {
  tags: ["template.templater", "template.note"],
}, async t => {
  const dev = await openTemplatesEnv({
    "Templates/Example.md": "<% tp.file.include('[[Header]]') %>\n\n~~~text\n<% tp.file.include('[[Private/Diary]]') %>\n~~~",
    "Templates/Header.md": "Public title",
    "Private/Diary.md": "Confidential",
  }, { kind: "solo", name: "Notebook" });
  t.after(() => dev.close());
  const { out } = await dev.world.finish(dev.orbit.me.call(createNote, { template: "Example", title: "Copy" }));
  const written = dev.pages.files.get(out.path)!;
  assert.ok(written.startsWith("Public title"));
  assert.ok(written.includes("Private/Diary") && !written.includes("Confidential"));
});

test("oversized template answers are refused before create or insert and can be corrected at the limit", {
  tags: ["template.note", "template.insert"],
}, async t => {
  const raw = "a".repeat(499_998) + "\n{{Answer}}";
  const dev = await openTemplatesEnv({ "Templates/Long.md": raw, "Notes/Target.md": "Before" });
  t.after(() => dev.close());
  const { out } = await dev.world.finish(dev.orbit.me.call(getOutline, { file: "Notes/Target.md" }));
  const input = { template: "Long", answers: { Answer: "AB" } };
  const refused = (err: unknown) => err instanceof Refusal && err.code === "too-large";
  await assert.rejects(() => dev.world.finish(dev.orbit.me.call(createNote, { ...input, title: "Copy" })), refused);
  await assert.rejects(() => dev.world.finish(dev.orbit.me.call(insertTemplate, { ...input, file: "Notes/Target.md", since: out.version })), refused);
  assert.equal(dev.pages.files.has("Copy.md"), false);
  assert.equal(dev.pages.files.get("Notes/Target.md"), "Before");
  assert.equal([...dev.orbit.me.all(templateRuns)].length, 0);
  const preview = (await dev.world.finish(dev.orbit.me.call(getTemplate, input))).out;
  assert.equal(preview.text === undefined, true);
  assert.equal(preview.blanks[0]?.name, "Answer");
  await dev.world.finish(dev.orbit.me.call(createNote, { template: "Long", title: "Copy", answers: { Answer: "A" } }));
  assert.equal(dev.pages.files.get("Copy.md")?.length, 500_000);
  assert.ok(dev.pages.files.get("Copy.md")?.endsWith("\nA"));
});

test("ticking a template checkbox submits its task and finishing the other task ticks only its own line", { tags: ["template.tasks"] }, async t => {
  const dev = await openTemplatesEnv({ "Templates/Tide.md": "- [ ] {{task}} Check tide\n- [ ] {{task}} Launch boat 📅 2027-01-01\n- [ ] Leave alone\n" });
  t.after(() => dev.close());
  const { me } = dev.orbit;
  const { out } = await dev.world.finish(me.call(createNote, { template: "Tide", title: "Trip" }));
  const [check, launch] = out.tasks;
  assert.ok(check && launch);
  const { out: { file } } = await dev.world.finish(me.call(ensureFile, { path: out.path }));
  const text = () => dev.pages.files.get(out.path)!;
  assert.equal(me.get(tasks, check)?.home?.file, file);
  dev.pages.outside(out.path, text().replace("[ ] Check tide", "[x] Check tide"));
  await dev.world.finish(me.call(reconcileNote, { file }));
  assert.equal(me.get(tasks, check)?.status, "in-review");
  assert.equal(me.get(tasks, launch)?.status, "todo");
  const seen = finishSeen([me.get(tasks, launch)!]);
  await dev.world.finish(me.call(finishTask, seen.input, { ...seen.options, press: dev.orbit.press() }));
  await dev.world.run();
  assert.equal(me.get(tasks, launch)?.status, "done");
  assert.ok(text().includes("- [x] Launch boat 📅 2027-01-01"));
  assert.ok(text().endsWith("- [ ] Leave alone\n"));
});

test("ambiguous, repeated, already identified and non-checkbox lines keep their tasks without changing the note", { tags: ["template.tasks"] }, async t => {
  const raw = "- [ ] {{task}} Review\n- [ ] {{task}} Review\n- [ ] {{task}} Check ^keep\n- [ ] {{task}} Repeat 🔁 every day";
  const dev = await openTemplatesEnv({
    "Templates/Review.md": raw, "Templates/Code.md": "    - [ ] {{task}} Code",
    "Templates/Patch.md": "- [ ] {{task}} Ship patch", "Target.md": "- [ ] Ship patch\n",
  });
  t.after(() => dev.close());
  const { me } = dev.orbit;
  for (const [template, count] of [["Review", 4], ["Code", 1]] as const) {
    const { out } = await dev.world.finish(me.call(createNote, { template, title: template }));
    assert.equal(out.tasks.length, count);
    assert.ok(out.tasks.every(key => me.get(tasks, key) && !me.get(tasks, key)!.home));
    assert.equal(dev.pages.files.get(out.path), dev.pages.files.get("Templates/" + template + ".md")!.replaceAll("{{task}} ", ""));
  }
  const { out: { version } } = await dev.world.finish(me.call(getOutline, { file: "Target.md" }));
  const { out } = await dev.world.finish(me.call(insertTemplate, { template: "Patch", file: "Target.md", since: version }));
  assert.ok(me.get(tasks, out.tasks[0]!));
  assert.equal(dev.pages.files.get(out.path), "- [ ] Ship patch\n\n- [ ] Ship patch");
});

test("task links preserve priority, spacing, prior ticks and agent mentions without breaking Take back", { tags: ["template.tasks", "template.undo"] }, async t => {
  const raw = "- [ ] {{task}} Urgent fix ⏫\n- [ ] {{task}} Two  spaces\n- [x] {{task}} Already done\n- [ ] {{task}} Assign @ada/agent";
  const dev = await openTemplatesEnv({ "Templates/Plan.md": raw });
  t.after(() => dev.close());
  const { me } = dev.orbit;
  const { out } = await dev.world.finish(me.call(createNote, { template: "Plan", title: "Today" }));
  const urgent = me.get(tasks, out.tasks[0]!);
  assert.equal(urgent?.priority, "high");
  assert.ok(urgent?.home);
  assert.equal(dev.pages.files.get(out.path), raw.replaceAll("{{task}} ", "").replace("⏫", "⏫ ^orbit-" + urgent.key.slice(5)));
  assert.equal((await dev.world.finish(me.call(undoTemplate, { run: out.run, path: out.path }))).out.note, "gone");
});

test("undoing a task separately restores the plain text and still allows Take back", { tags: ["template.undo"] }, async t => {
  const dev = await openTemplatesEnv({ "Templates/Plan.md": "- [ ] {{task}} Verify" });
  t.after(() => dev.close());
  const { me } = dev.orbit;
  const { out } = await dev.world.finish(me.call(createNote, { template: "Plan", title: "Verify" }));
  const row = me.get(tasks, out.tasks[0]!)!;
  await dev.world.finish(me.call(undo, { act: row.$.made.act }, { press: dev.orbit.press() }));
  assert.equal(dev.pages.files.get(out.path), "- [ ] Verify");
  const taken = await dev.world.finish(me.call(undoTemplate, { path: out.path, run: out.run }));
  assert.equal(taken.out.note, "gone");
  assert.ok(!dev.pages.files.has(out.path));
});

test("template.create-note creates note + tasks idempotently and template.undo reverses or keeps modified notes", {
  tags: ["template.note", "template.tasks", "template.undo"],
}, async () => {
  const tpl = [
    "---",
    "template-folder: Meetings",
    'template-title: "Standup {{Topic}}"',
    "---",
    "# {{Topic}}",
    "- [ ] {{task}} Send minutes @ada 📅 2026-12-31",
    "- [ ] {{task}} Review risks 📅 2027-01-02",
  ].join("\n");
  const dev = await openTemplatesEnv({ "Templates/Standup.md": tpl });

  const first = await dev.world.finish(dev.orbit.me.call(createNote, {
    template: "Standup",
    answers: { Topic: "Harbour" },
  }, { key: "run-standup-1" }));

  assert.equal(first.out.path, "Meetings/Standup Harbour.md");
  assert.equal(first.out.tasks.length, 2);
  const { out: { file } } = await dev.world.finish(dev.orbit.me.call(ensureFile, { path: first.out.path }));
  assert.deepEqual([...dev.orbit.me.all(tasks)].map(row => row.files), [[file], [file]]);
  assert.ok(!dev.pages.files.get(first.out.path)!.includes("{{task}}"));

  const replay = await dev.world.finish(dev.orbit.me.call(createNote, {
    template: "Standup",
    answers: { Topic: "Harbour" },
  }, { key: "run-standup-1" }));
  assert.equal(replay.out.run, first.out.run);
  assert.equal([...dev.orbit.me.all(tasks)].length, 2);

  await assert.rejects(
    () => dev.world.finish(dev.orbit.me.call(undoTemplate, { run: first.out.run, path: "Meetings/Other.md" })),
    (err: unknown) => err instanceof Refusal && err.code === "no-run",
  );
  await assert.rejects(
    () => dev.world.finish(dev.orbit.me.call(getTemplate, { template: "../Templates/Standup.md" })),
    (err: unknown) => err instanceof Refusal && err.code === "no-template",
  );

  const undone = await dev.world.finish(dev.orbit.me.call(undoTemplate, { run: first.out.run, path: first.out.path }));
  assert.equal(undone.out.note, "gone");
  assert.equal(undone.out.tasks, 2);
  assert.equal(dev.pages.files.has(first.out.path), false);
  assert.equal([...dev.orbit.me.all(tasks)].length, 0);

  const standupInfo = await dev.world.finish(dev.orbit.me.call(getTemplate, { template: "Standup", answers: { Topic: "Edited" } }));
  const second = await dev.world.finish(dev.orbit.me.call(createNote, {
    template: "Standup",
    answers: { Topic: "Edited" },
    tasks: [standupInfo.out.tasks[0]!.line],
  }, { key: "run-standup-2" }));
  assert.equal(second.out.tasks.length, 1);

  dev.pages.files.set(second.out.path, dev.pages.files.get(second.out.path)! + "\nAdded by teammate\n");
  dev.pages.meanwhile("replaced", second.out.path);

  const undoneEdited = await dev.world.finish(dev.orbit.me.call(undoTemplate, { run: second.out.run, path: second.out.path }));
  assert.equal(undoneEdited.out.note, "kept");
  assert.equal(undoneEdited.out.tasks, 0);
  assert.deepEqual(undoneEdited.out.kept, second.out.tasks);
  assert.equal(dev.pages.files.has(second.out.path), true);
  assert.equal([...dev.orbit.me.all(tasks)].length, 1);

  await dev.close();
});

test("template.insert merges missing frontmatter, undoes cleanly, works with task off, and respects folder defaults", {
  tags: ["template.insert", "template.for-folder"],
}, async () => {
  const tpl = [
    "---",
    "status: active",
    "owner: template-default",
    "---",
    "## Check-in {{Topic}}",
    "- [ ] {{task}} Ship patch 📅 2026-12-31",
  ].join("\n");
  const dev = await openTemplatesEnv({
    "Templates/Checkin.md": tpl,
    "Notes/Target.md": "---\nowner: ada\n---\n# Target\n\nExisting paragraph.\n",
  });

  const outline = await dev.world.finish(dev.orbit.me.call(getOutline, { file: "Notes/Target.md" }));
  const inserted = await dev.world.finish(dev.orbit.me.call(insertTemplate, {
    template: "Checkin",
    file: "Notes/Target.md",
    since: outline.out.version,
    answers: { Topic: "Alpha" },
  }, { key: "ins-1" }));

  const updated = dev.pages.files.get("Notes/Target.md")!;
  assert.ok(updated.includes("owner: ada"));
  assert.ok(updated.includes("status: active"));
  assert.ok(updated.includes("## Check-in Alpha"));
  assert.equal(inserted.out.tasks.length, 1);

  const undone = await dev.world.finish(dev.orbit.me.call(undoTemplate, { run: inserted.out.run, path: "Notes/Target.md" }));
  assert.equal(undone.out.note, "gone");
  assert.equal(undone.out.tasks, 1);
  assert.ok(!dev.pages.files.get("Notes/Target.md")!.includes("## Check-in Alpha"));

  await dev.world.finish(dev.orbit.me.call(switchModule, { module: "task", on: false, for: "person" }));
  const noTask = await dev.world.finish(dev.orbit.me.call(createNote, {
    template: "Checkin",
    title: "No Task Note",
    answers: { Topic: "Quiet" },
  }));
  assert.equal(noTask.out.tasks.length, 0);
  assert.equal(dev.pages.files.has("No Task Note.md"), true);

  await dev.world.finish(dev.orbit.me.call(updateSettings, { set: { [folderTemplates.id]: { Daily: "Checkin" } }, for: "team" }));
  const opened = await dev.world.finish(dev.orbit.me.call(openTemplates, { as: "note", path: "Daily" }));
  assert.equal(opened.out.shown, "here");

  assert.deepEqual(dev.orbit.me.setting(folderTemplates), { Daily: "Checkin" });
  assert.ok(dev.orbit.me.all(templateRuns));

  await assert.rejects(
    () => dev.world.finish(dev.orbit.me.call(createNote, { template: "Checkin", title: "Missing Blank" })),
    (err: unknown) => err instanceof Refusal && err.code === "blanks",
  );

  await dev.close();
});

async function templateWindow(t: import("node:test").TestContext, template?: string, extra?: Readonly<Record<string, string>>, folders?: readonly string[]) {
  const ui = domHost();
  const dev = new TemplateDevice(new World());
  if (folders) dev.hostConfig = { ...dev.hostConfig, folders };
  if (template) dev.pages.files.set("Templates/Plan.md", template);
  for (const [path, text] of Object.entries(extra ?? {})) dev.pages.files.set(path, text);
  const presses: unknown[] = [];
  dev.screensService = {
    host: ui.host, here: ui.ground, note: { value: null, peek: () => null },
    notes: { picked: () => null, cursor: () => null, text: async () => null, show: async () => {} },
    open: async (_what: unknown, input: unknown) => {
      pages.open(ui.dom.document.body, templateModule, templateDialog, { input });
    }, lines: () => [], again() {}, pressed: (event: unknown) => { presses.push(event); return dev.orbit.press(); },
    stay: (signal: AbortSignal) => dev.orbit.stay(dev.orbit.me, signal),
  } as unknown as Screens;
  await startTemplates(dev);
  const pages = new Pages(dev.orbit, ui.host);
  const settle = async () => { for (let i = 0; i < 8; i++) { await dev.world.run(); ui.flushFrames(); } };
  t.after(async () => {
    pages.end();
    ui.dispose();
    await dev.close();
  });
  return { ui, dev, pages, settle, presses };
}

test("a folder template saved in Settings opens for a new empty note and leaves existing notes alone", { tags: ["template.for-folder"] }, async t => {
  const { ui, dev, settle } = await templateWindow(t, "# Agenda\n\nNext steps.", {
    "Templates/Another.md": "Another template",
    "Daily/Existing.md": "Already written",
  });
  const settings = ui.dom.document.createElement("div");
  const openSettings = () => {
    const end = new AbortController();
    const stay = settingsStay(dev.orbit.stay(dev.orbit.me, end.signal), {
      device: { form: "computer", carrier: null }, pressed: () => dev.orbit.press(), open: async () => {}, note: () => null,
    });
    const stop = drawSettingRow(ui.host, stay, folderTemplates, templateModule.name!)(settings);
    return () => { stop(); end.abort(); };
  };
  let close = openSettings();
  for (const [i, path] of ["Daily", "Templates/Plan.md"].entries()) {
    const input = settings.querySelectorAll("input")[i]!;
    input.value = path;
    input.dispatchEvent(new ui.win.Event("input", { bubbles: true }));
  }
  await settle();
  const add = [...settings.querySelectorAll("button")].find(b => b.textContent === "Add");
  assert.ok(add);
  add.click();
  await settle();
  close();
  close = openSettings();
  assert.match(settings.textContent ?? "", /Templates\/Plan\.md/);
  close();
  assert.deepEqual(dev.orbit.me.setting(folderTemplates), { Daily: "Templates/Plan.md" });
  const path = "Daily/Today.md";
  dev.pages.files.set(path, "");
  await dev.world.finish(dev.orbit.part(dev.bridge.module.of.id).start());
  dev.bridge.emit(filesChanged, { files: [
    { path: "Daily/Existing.md", is: "changed", origin: { is: "typed" } },
    { path, is: "created", origin: { is: "typed" } },
  ], moved: [] });
  await settle();
  const insert = [...ui.dom.document.querySelectorAll("button")].find(b => b.textContent === "Insert template");
  assert.deepEqual(ui.errors, []);
  assert.ok(insert, ui.dom.document.body.textContent ?? "");
  assert.equal(dev.pages.files.get(path), "");
  insert.click();
  await settle();
  assert.deepEqual(ui.errors, []);
  assert.equal(dev.pages.files.get(path)?.trim(), "# Agenda\n\nNext steps.");
  assert.equal(dev.pages.files.get("Daily/Existing.md"), "Already written");
});

test("an explicit vault path previews and inserts even without a general template folder", { tags: ["template.for-folder"] }, async t => {
  const { ui, dev, settle } = await templateWindow(t, undefined, { "Shared/Day.md": "# Plan for today" }, []);
  await dev.world.finish(dev.orbit.me.call(updateSettings, { for: "team", set: { [folderTemplates.id]: { Daily: "Shared/Day.md" } } }));
  const path = "Daily/New.md";
  dev.pages.files.set(path, "");
  await dev.world.finish(dev.orbit.part(dev.bridge.module.of.id).start());
  const local = new Set([path]);
  dev.hostConfig.takeLocalCreation = name => local.delete(name);
  dev.bridge.emit(filesChanged, { files: [{ path, is: "created", origin: { is: "other" } }], moved: [] });
  await settle();
  const box = ui.dom.document.body;
  assert.match(box.textContent ?? "", /Preview: Plan for today/);
  assert.doesNotMatch(box.textContent ?? "", /No matching templates|No templates in your template folder/);
  const insert = [...box.querySelectorAll("button")].find(button => button.textContent === "Insert template");
  assert.ok(insert);
  insert.click();
  await settle();
  assert.equal(dev.pages.files.get(path)?.trim(), "# Plan for today");
  assert.deepEqual(ui.errors, []);
});

test("Open template on an interrupted run uses the person's press to show the saved template", { tags: ["template.undo"] }, async t => {
  const { ui, dev, settle } = await templateWindow(t, "# Plan", { "Daily/Old.md": "Keep me" });
  await dev.world.finish(dev.orbit.me.call(keepRun, {
    run: "partial", template: "Templates/Plan.md", path: "Daily/Old.md", isNew: false,
    version: "v1", back: [], acts: [], tasks: [], state: "noted", at: new Date(dev.world.now).toISOString(),
  }, { press: dev.orbit.press() }));
  const part = dev.orbit.part("template");
  await dev.world.finish(part.stop());
  await dev.world.finish(part.start());
  await settle();
  const button = (label: string) => [...ui.dom.document.querySelectorAll("button")].find(item => item.textContent === label);
  const open = button("Open template");
  assert.ok(open);
  open.click();
  await settle();
  assert.ok(button("Insert template"));
  assert.equal(dev.pages.files.get("Daily/Old.md"), "Keep me");
  assert.deepEqual(ui.errors, []);
});

test("Take back keeps a note changed since beside the tasks it made", { tags: ["template.undo"] }, async () => {
  const tpl = [
    "---",
    "template-folder: Meetings",
    "---",
    "# {{Topic}}",
    "- [ ] {{task}} Send minutes 📅 2026-12-31",
  ].join("\n");
  const dev = await openTemplatesEnv({ "Templates/Plan.md": tpl });
  const made = await dev.world.finish(dev.orbit.me.call(createNote, { template: "Plan", title: "Harbour", answers: { Topic: "Harbour" } }));
  assert.equal(made.out.tasks.length, 1);
  dev.pages.files.set(made.out.path, dev.pages.files.get(made.out.path)! + "\nTyped by hand\n");
  dev.pages.meanwhile("replaced", made.out.path);
  const undone = await dev.world.finish(dev.orbit.me.call(undoTemplate, { run: made.out.run, path: made.out.path }));
  assert.equal(undone.out.note, "kept");
  assert.equal(undone.out.tasks, 0);
  assert.deepEqual(undone.out.kept, made.out.tasks);
  assert.ok(dev.pages.files.get(made.out.path)!.includes("Typed by hand"));
  assert.equal([...dev.orbit.me.all(tasks)].length, 1, "the task stays beside the note it belongs to");
  await dev.close();
});

test("Take back uses the toast click after the template dialog closes and trashes only the new note", { tags: ["template.undo"] }, async t => {
  const template = "---\ntemplate-title: Harbour\n---\n# {{title}}";
  const { ui, dev, pages, settle, presses } = await templateWindow(t, template);
  const el = ui.win.document.createElement("div");
  let closed = false;
  const close = pages.open(el, templateModule, templateDialog, {
    input: { as: "note" },
    close() { closed = true; close(); },
  });
  await settle();
  const create = [...el.querySelectorAll("button")].find(button => button.textContent === "New note");
  assert.ok(create);
  create.click();
  await settle();
  assert.deepEqual(ui.errors, []);
  assert.ok(closed);
  assert.ok(dev.pages.files.has("Harbour.md"));
  const undo = [...ui.win.document.querySelectorAll("button")].find(button => button.textContent === "Take back");
  assert.ok(undo);
  const click = new ui.win.MouseEvent("click", { bubbles: true });
  undo.dispatchEvent(click);
  await settle();
  assert.deepEqual(ui.errors, []);
  assert.deepEqual(dev.trashed, ["Harbour.md"]);
  assert.ok(!dev.pages.files.has("Harbour.md"));
  assert.equal(dev.pages.files.get("Templates/Plan.md"), template);
  assert.ok(presses.includes(click));
});

test("the template dialog names its empty state and save fields in both languages", { tags: ["template.choose", "template.save"] }, async t => {
  const { ui, dev, pages, settle } = await templateWindow(t, undefined, { "Notes/Draft.md": "The **harbour** closes at noon." });
  const el = ui.win.document.createElement("div");
  let saveTitle = "";
  const saveSeat = { input: { as: "save", path: "Notes/Draft.md" }, title: (words: string) => { saveTitle = words; } };
  const closeSave = pages.open(el, templateModule, templateDialog, saveSeat);
  await settle();
  assert.deepEqual(ui.errors, []);
  assert.equal(saveTitle, "Save as template");
  assert.ok(el.querySelector(".orbit-action-row > [data-tone=main]"), "the main act stands at the left of the action row");
  assert.equal(el.querySelector(".orbit-action-row-end [data-tone=main]"), null, "the main act is not at the right end");
  assert.ok([...el.querySelectorAll(".orbit-action-row > button")].some(one => one.textContent?.trim() === "Add blank"), "Add blank starts where the fields start");
  assert.match(el.textContent ?? "", /Template name/);
  assert.match(el.textContent ?? "", /Words in the note to turn into a blank/);
  assert.match(el.textContent ?? "", /Name of the blank/);
  assert.match(el.textContent ?? "", /Add blank/);
  (ui.host.language as { value: "zh" | "en" }).value = "zh";
  await settle();
  assert.equal(saveTitle, "存为模板");
  assert.match(el.textContent ?? "", /模板名称/);
  assert.match(el.textContent ?? "", /笔记里要变成填空的文字/);
  assert.match(el.textContent ?? "", /填空的名称/);
  assert.match(el.textContent ?? "", /添加一处空/);
  closeSave();
  (ui.host.language as { value: "zh" | "en" }).value = "en";
  const empty = ui.win.document.createElement("div");
  const closeEmpty = pages.open(empty, templateModule, templateDialog, { input: { as: "note" } });
  await settle();
  assert.deepEqual(ui.errors, []);
  assert.equal(empty.querySelector("[data-blocked]"), null);
  assert.match(empty.textContent ?? "", /No templates in your template folder yet/);
  assert.match(empty.textContent ?? "", /meeting note, a design plan, a decision request, a weekly report or a log sheet with a form/);
  assert.match(empty.textContent ?? "", /Add 5 ready-made templates/);
  (ui.host.language as { value: "zh" | "en" }).value = "zh";
  await settle();
  assert.match(empty.textContent ?? "", /模板文件夹里还没有模板/);
  assert.match(empty.textContent ?? "", /会议纪要、设计方案、决策请求、周报和带表单的记录表/);
  closeEmpty();
  (ui.host.language as { value: "zh" | "en" }).value = "en";
  await settle();
  const el2 = ui.win.document.createElement("div");
  let closedSave = false;
  const closeSave2 = pages.open(el2, templateModule, templateDialog, { input: { as: "save", path: "Notes/Draft.md" }, close() { closedSave = true; } });
  await settle();
  const field = (name: string) => {
    const label = [...el2.querySelectorAll<HTMLLabelElement>("label")].find(one => (one.textContent ?? "").trim() === name);
    return label ? (label.control as HTMLElement | null) ?? el2.querySelector<HTMLElement>("#" + label.htmlFor) : null;
  };
  const templateName = field("Template name") as HTMLInputElement | null;
  const words = field("Words in the note to turn into a blank") as HTMLTextAreaElement | null;
  const blankName = field("Name of the blank") as HTMLInputElement | null;
  assert.equal(templateName?.tagName, "INPUT", "the template name stays a plain TextField");
  assert.equal(words?.tagName, "TEXTAREA", "the words turned into a blank are a WritingField");
  assert.equal(blankName?.tagName, "INPUT", "the blank name stays a plain TextField");
  words!.value = "**harbour**";
  words!.dispatchEvent(new ui.win.Event("input", { bubbles: true }));
  blankName!.value = "place";
  blankName!.dispatchEvent(new ui.win.Event("input", { bubbles: true }));
  await settle();
  const add = [...el2.querySelectorAll<HTMLButtonElement>("button")].find(one => one.textContent?.trim() === "Add blank");
  assert.ok(add, "Add blank stands in the dialog");
  add.click();
  await settle();
  assert.match(el2.textContent ?? "", /\*\*harbour\*\*.*\{\{place\}\}/, "the rich words become a blank");
  const save = [...el2.querySelectorAll<HTMLButtonElement>('button[data-tone="main"]')].find(one => one.textContent?.trim() === "Save as template");
  assert.ok(save, "Save as template stands in the dialog");
  save.click();
  await settle();
  assert.equal(dev.pages.files.get("Templates/Draft.md"), "The {{place}} closes at noon.");
  assert.equal(closedSave, true, "saving the template closes the dialog");
  closeSave2();
});

test("the template dialog marks the chosen row and keeps its fields after the list", { tags: ["template.choose"] }, async t => {
  const alpha = "---\ntemplate-title: Alpha title\n---\n# {{title}}";
  const beta = "---\ntemplate-title: Beta title\n---\n# {{title}}\nStation: {{Station}}";
  const { ui, pages, settle } = await templateWindow(t, undefined, { "Templates/Alpha.md": alpha, "Templates/Beta.md": beta });
  const el = ui.win.document.createElement("div");
  const close = pages.open(el, templateModule, templateDialog, { input: { as: "note" } });
  await settle();
  assert.deepEqual(ui.errors, []);
  const rows = () => [...el.querySelectorAll<HTMLElement>('.orbit-list-line[data-kind="row"]')];
  const marked = () => rows().filter(row => row.querySelector(".orbit-stem-sign .orbit-icon") && row.querySelector(".orbit-stem-sign [data-unseen]")?.textContent === "Chosen");
  assert.equal(rows().length, 2, "both templates are listed");
  assert.equal(marked().length, 1, "the chosen row is marked");
  assert.ok(marked()[0]!.textContent?.includes("Alpha"), "the first template is chosen at first");
  const list = el.querySelector(".orbit-list, .orbit-stems")!;
  const fieldLabel = [...el.querySelectorAll<HTMLLabelElement>("label")].find(label => label.textContent === "Title of new note");
  assert.ok(fieldLabel, "the chosen template's fields stand in the dialog");
  assert.ok(list.compareDocumentPosition(fieldLabel) & 4, "fields follow the list");
  const second = rows()[1]!.querySelector<HTMLElement>(".orbit-list-words")!;
  second.click();
  await settle();
  assert.deepEqual(ui.errors, []);
  assert.equal(marked().length, 1, "still one chosen row");
  assert.ok(marked()[0]!.textContent?.includes("Beta"), "the chosen mark follows the second row");
  assert.ok([...el.querySelectorAll<HTMLLabelElement>("label")].some(label => label.textContent === "Station"), "the second template's blank now shows");
  close();
});

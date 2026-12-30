import assert from "node:assert/strict";
import test from "node:test";
import { docmodelModule, patchNote } from "../../../src/contracts/docmodel.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { noteMarks, type NoteMark, type NoteMarkHost, type NoteMarksCode } from "../../../src/contracts/editor.ts";
import { noteLinks } from "../../../src/contracts/lifecycle.ts";
import { checkNotes, findingsView, lintModule, lintRules, markInNotes, openChecks, putAside, quietRules, setAside } from "../../../src/contracts/lint.ts";
import { contract, files, filesChanged, give, implement, offer, pages, Refusal, updateSettings } from "../../../src/kernel/index.ts";
import type { FileChange, FileInfo, Files, Module, Setup } from "../../../src/kernel/index.ts";
import { createSignalBridge } from "../../../src/platform/services/index.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Pages } from "../../ui/shell/pages.ts";
import { MemoryPages } from "../docmodel/pages.ts";

class LintDevice extends Device {
  readonly pages = new MemoryPages();
  readonly #bridge = createSignalBridge();
  readonly linkWatchers = new Set<() => void>();
  screensService?: Screens;

  constructor(world: World, more: readonly Module[] = []) {
    const bridge = createSignalBridge();
    super(world, [
      { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
      { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
      { of: lintModule, load: () => import("../../../src/modules/lint/index.ts") },
      bridge.module,
      ...more,
    ], "ada");
    this.#bridge = bridge;
  }

  override setup(): Setup {
    const info = (path: string): FileInfo => ({ path, bytes: this.pages.files.get(path)!.length, changed: 1, folder: false });
    const vault: Files = {
      all: () => [...this.pages.files.keys()].map(info),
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
      trash: async () => {},
    };
    const links = {
      complete: true,
      usedBy: () => [],
      uses: () => [],
      leads: (link: string) => {
        const clean = link.split("#", 1)[0]!.trim();
        const exact = this.pages.files.has(clean) ? clean : this.pages.files.has(clean + ".md") ? clean + ".md" : null;
        return exact;
      },
      follow: (link: string, _from: string, mayRead: (path: string) => boolean) => {
        const target = link.split("|", 1)[0]!.trim();
        const hash = target.indexOf("#");
        const base = hash < 0 ? target : target.slice(0, hash);
        const path = this.pages.files.has(base) ? base : this.pages.files.has(base + ".md") ? base + ".md" : null;
        if (!path || !mayRead(path)) return null;
        return { path, found: hash < 0 };
      },
      write: (path: string) => path.replace(/\.md$/, ""),
      markdown: (path: string) => path,
      watch: (fn: () => void) => {
        this.linkWatchers.add(fn);
        return () => { this.linkWatchers.delete(fn); };
      },
    };
    const base = super.setup();
    return {
      ...base,
      services: [...base.services!, offer(files, { for: () => vault }), offer(pages, this.pages), offer(noteLinks, links), ...(this.screensService ? [offer(screens, this.screensService)] : [])],
    };
  }

  async tellChanged(change: FileChange) {
    await this.world.finish(this.orbit.part(this.#bridge.module.of.id).start());
    this.#bridge.emit(filesChanged, change);
    await this.world.run();
  }

  get agent() {
    return this.orbit.as({ person: "ada", agent: { id: "alphaino" } } as never, "tool");
  }
}

async function openDesk(notes: Readonly<Record<string, string>>, more: readonly Module[] = []) {
  const dev = new LintDevice(new World(), more);
  for (const [p, text] of Object.entries(notes)) dev.pages.files.set(p, text);
  await dev.open();
  await dev.world.finish(dev.orbit.part("lint").start());
  return dev;
}

test("checkNotes checks a note, returns edits that docmodel.patch applies cleanly, and supports unsaved text", { tags: ["lint.check", "lint.repair", "lint.links", "lint.structure"] }, async t => {
  const original = "# Harbour\n\nSee [[Habour]] before high tide.\n";
  const dev = await openDesk({ "Harbour.md": original, "Coast/Harbour.md": "# Harbour\n" });
  t.after(() => dev.close());

  const { out: first } = await dev.world.finish(dev.agent.call(checkNotes, { file: "Harbour.md" }));
  assert.equal(first.looked, 1);
  assert.equal(first.notes.length, 1);
  const hit = first.notes[0]!;
  assert.ok(hit.version);
  assert.equal(hit.findings[0]!.rule, "lint.dead-link");
  const edits = hit.findings[0]!.repairs?.[0]?.edits;
  assert.ok(edits?.length);

  const { out: wrote } = await dev.world.finish(dev.agent.call(patchNote, { file: "Harbour.md", since: hit.version, edits: [...edits] }));
  const { out: after } = await dev.world.finish(dev.agent.call(checkNotes, { file: "Harbour.md" }));
  assert.equal(after.notes.length, 0);

  await dev.world.finish(dev.agent.call(patchNote, { file: "Harbour.md", since: wrote.version, edits: [...wrote.back] }));
  assert.equal(dev.pages.files.get("Harbour.md"), original);

  const { out: raw } = await dev.world.finish(dev.orbit.me.call(checkNotes, { text: "# A\n\n### Skip\n" }));
  assert.equal(raw.notes[0]!.path, null);
  assert.equal(raw.notes[0]!.findings[0]!.rule, "lint.heading-skip");
});

test("merge conflict markers are always detected and cannot be disabled by quietRules", { tags: ["lint.conflict-guard", "lint.rules"] }, async t => {
  const conflicted = "# Plan\n\n<<<<<<< ours\nA\n=======\nB\n>>>>>>> theirs\n";
  const dev = await openDesk({ "Plan.md": conflicted });
  t.after(() => dev.close());

  await dev.world.finish(dev.orbit.me.call(updateSettings, { set: { [quietRules.id]: ["lint.conflict", "lint.heading-skip"] }, for: "person" }));
  const { out } = await dev.world.finish(dev.orbit.me.call(checkNotes, { file: "Plan.md" }));
  assert.equal(out.notes.length, 1);
  assert.equal(out.notes[0]!.findings[0]!.rule, "lint.conflict");
  assert.ok(out.notes[0]!.findings[0]!.repairs!.length >= 3);
});

test("set-aside keeps a finding quiet on this device and brings it back", { tags: ["lint.set-aside"] }, async t => {
  const dev = await openDesk({ "Note.md": "See [[FutureNote]].\n" });
  t.after(() => dev.close());

  const press = () => ({ press: dev.orbit.press() });
  await dev.world.finish(dev.orbit.me.call(putAside, { rule: "lint.no-note", words: "[[FutureNote]]", aside: true }, press()));
  const { out: quiet } = await dev.world.finish(dev.orbit.me.call(checkNotes, { file: "Note.md" }));
  assert.equal(quiet.notes[0]!.findings[0]!.aside, true);
  assert.equal([...dev.orbit.me.all(setAside)].filter(r => r.aside).length, 1);

  await dev.world.finish(dev.orbit.me.call(putAside, { rule: "lint.no-note", words: "[[FutureNote]]", aside: false }, press()));
  const { out: back } = await dev.world.finish(dev.orbit.me.call(checkNotes, { file: "Note.md" }));
  assert.equal(back.notes[0]!.findings[0]!.aside, undefined);
});

test("vault and folder checks isolate guest rule errors and return findings-first paginated results", { tags: ["lint.vault", "lint.rules", "lint.list"] }, async t => {
  const guest = contract({
    id: "guestlint",
    name: { zh: "扩展规则", en: "Guest rules" },
    what: { zh: "测试规则", en: "Test rules" },
    gives: [
      give(lintRules, {
        id: "guestlint.ok",
        feature: "lint.rules",
        data: { rules: [{ id: "guest.tag", level: "hint", name: { zh: "测试", en: "Guest" }, why: { zh: "测试", en: "Test" } }] },
      }),
      give(lintRules, {
        id: "guestlint.boom",
        feature: "lint.rules",
        data: { rules: [{ id: "guest.boom", level: "wrong", name: { zh: "失败", en: "Fail" }, why: { zh: "失败", en: "Fail" } }] },
      }),
    ],
  });
  const guestMod: Module = {
    of: guest,
    load: async () => ({
      default: implement(guest, () => ({
        gives: {
          "guestlint.ok": {
            check: ({ text }) => {
              const at = text.indexOf("TODO");
              return at < 0 ? [] : [{ rule: "guest.tag", from: at, to: at + 4, says: { zh: "有 TODO", en: "Has TODO" } }];
            },
          },
          "guestlint.boom": {
            check: () => { throw new Error("broken guest rule"); },
          },
        },
      })),
    }),
  };

  const dev = await openDesk({
    "Area/Clean.md": "# Clean\n\nAll good.\n",
    "Area/Hint.md": "# Hint\n\nTODO later\n",
    "Area/Broken.md": "# Broken\n\n![[Missing.png]]\n",
  }, [guestMod]);
  t.after(() => dev.close());

  const { out } = await dev.world.finish(dev.orbit.me.call(checkNotes, { folder: "Area" }));
  assert.equal(out.looked, 3);
  assert.equal(out.left, 0);
  assert.equal(out.next, null);
  assert.equal(out.notes.length, 2);
  assert.equal(out.notes[0]!.path, "Area/Broken.md");
  assert.equal(out.notes[0]!.findings[0]!.repairs, undefined);
  assert.equal(out.notes[1]!.path, "Area/Hint.md");

  await assert.rejects(() => dev.world.finish(dev.orbit.me.call(checkNotes, { folder: "NoSuchFolder" })), (e: unknown) => e instanceof Refusal && e.code === "no-folder");

  const { out: opened } = await dev.world.finish(dev.orbit.me.call(openChecks, { path: "Area/Broken.md" }));
  assert.equal(opened.shown, "here");
});

test("in-text marks underline only wrong findings and remove listeners on stop", { tags: ["lint.in-text"] }, async t => {
  const text = "# A\n\n![[Missing.png]]\n\n### Skip\n";
  const dev = await openDesk({ "Marks.md": text });
  t.after(() => dev.close());

  let provider: NoteMarksCode | undefined;
  const part = dev.orbit.part("lint");
  const { default: lintImpl } = await import("../../../src/modules/lint/index.ts");
  assert.ok(lintImpl);
  assert.equal(part.state, "running");

  const recorded: (readonly NoteMark[])[] = [];
  const version = Symbol("v1");
  const host: NoteMarkHost = {
    note: "Marks.md",
    pane: "p1",
    mode: "live",
    length: text.length,
    version,
    set: marks => { recorded.push(marks); return true; },
    slice: (a, b) => text.slice(a, b),
    visible: () => [{ from: 0, to: text.length }],
    rectOf: () => null,
    scrollTo: () => {},
    onViewport: () => () => {},
    onChange: () => () => {},
  };

  await new Promise<void>(resolve => {
    const stop = dev.orbit.me.items(noteMarks, items => {
      const hit = items.find(i => i.id === "lint.marks");
      if (hit) {
        provider = hit.code;
        queueMicrotask(() => stop());
        resolve();
      }
    });
  });

  const stopWatch = provider!.watch(host);
  await dev.world.run();
  await new Promise(r => setTimeout(r, 30));
  await dev.world.run();

  const last = recorded.at(-1) ?? [];
  assert.equal(last.length, 1);
  assert.equal(last[0]!.className, "orbit-lint-mark");

  await dev.world.finish(dev.orbit.me.call(updateSettings, { set: { [markInNotes.id]: false }, for: "person" }));
  await dev.world.run();
  assert.deepEqual(recorded.at(-1), []);

  stopWatch();
  assert.equal(dev.linkWatchers.size, 0);
});

test("the note-checks page comes back in the scope of its tab and keeps the scope it is given", { tags: ["lint.list"] }, async () => {
  const ui = domHost();
  const dev = new LintDevice(new World());
  dev.pages.files.set("Harbour.md", "# Harbour\n\n### Jump\n\n![[Missing.png]]\n");
  dev.pages.files.set("Lights.md", "# Lights\n\n![[Gone.png]]\n");
  dev.screensService = {
    host: ui.host, here: ui.ground, note: { value: null, peek: () => null },
    notes: { picked: () => null, cursor: () => null, text: async () => null, show: async () => {} },
    open: async () => {}, lines: () => [], again() {}, pressed: () => undefined,
    stay: (signal: AbortSignal) => dev.orbit.stay(dev.orbit.me, signal),
  } as unknown as Screens;
  await dev.open();
  await dev.world.finish(dev.orbit.part("lint").start());
  const pages = new Pages(dev.orbit, ui.host);
  const el = ui.win.document.createElement("div");
  const kept: unknown[] = [];
  const end = pages.open(el, lintModule, findingsView, { look: { mode: "vault" }, keep: look => { kept.push(look); } });
  const settle = async () => { for (let i = 0; i < 8; i++) { await dev.world.run(); ui.flushFrames(); } };
  await settle();
  assert.deepEqual(ui.errors, []);
  const scope = () => el.querySelector("[role=radio][aria-checked=true]")?.textContent?.trim();
  assert.equal(scope(), "Vault", "the kept scope is the one drawn");
  assert.deepEqual(kept.at(-1), { mode: "vault", path: null });
  assert.deepEqual([...el.querySelectorAll("[role=row][data-id], [role=listitem][data-id]")].map(one => one.getAttribute("data-id")).sort(), ["Harbour.md", "Lights.md"]);
  el.querySelectorAll<HTMLElement>("[role=radio]")[0]!.click();
  await settle();
  assert.equal(scope(), "This note");
  assert.deepEqual(kept.at(-1), { mode: "note", path: null });
  end();
  const requested = findingsView.input.check({ path: "" });
  assert.ok(requested.ok);
  pages.open(el, lintModule, findingsView, { input: requested.value, look: kept.at(-1) });
  await settle();
  assert.equal(scope(), "Vault", "the whole-vault command overrides the previous note scope");
  assert.equal(el.querySelectorAll("[role=row][data-id], [role=listitem][data-id]").length, 2);
  pages.end();
  ui.dispose();
  await dev.close();
});

test("the note-checks page names both finding groups clearly in both languages", { tags: ["lint.list", "lint.rules"] }, async () => {
  const ui = domHost();
  const dev = new LintDevice(new World());
  dev.pages.files.set("Harbour.md", "# Harbour\n\n### Jump\n\n![[Missing.png]]\n");
  dev.screensService = {
    host: ui.host, here: ui.ground, note: { value: null, peek: () => null },
    notes: { picked: () => null, cursor: () => null, text: async () => null, show: async () => {} },
    open: async () => {}, lines: () => [], again() {}, pressed: () => undefined,
    stay: (signal: AbortSignal) => dev.orbit.stay(dev.orbit.me, signal),
  } as unknown as Screens;
  await dev.open();
  await dev.world.finish(dev.orbit.part("lint").start());
  const pages = new Pages(dev.orbit, ui.host);
  const el = ui.win.document.createElement("div");
  pages.open(el, lintModule, findingsView, { input: { path: "Harbour.md" } });
  const settle = async () => { for (let i = 0; i < 8; i++) { await dev.world.run(); ui.flushFrames(); } };
  await settle();
  assert.deepEqual(ui.errors, []);
  assert.match(el.textContent ?? "", /Note checks/);
  assert.match(el.textContent ?? "", /Broken/);
  assert.match(el.textContent ?? "", /Suggestions/);
  assert.match(el.textContent ?? "", /Line 3/);
  (ui.host.language as { value: "zh" | "en" }).value = "zh";
  await settle();
  assert.match(el.textContent ?? "", /笔记检查/);
  assert.match(el.textContent ?? "", /需要处理/);
  assert.match(el.textContent ?? "", /建议改进/);
  assert.match(el.textContent ?? "", /第 3 行/);
  pages.end();
  ui.dispose();
  await dev.close();
});

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { signal } from "@preact/signals";
import { docmodelModule, noteMoments } from "../../../src/contracts/docmodel.ts";
import { documentModule, fileRegister, pagePrivacy } from "../../../src/contracts/document.ts";
import { exportHost, exportModule, getMarkdown } from "../../../src/contracts/export.ts";
import { pathPrivacy, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { noteLinks, type NoteLinks } from "../../../src/contracts/lifecycle.ts";
import { contract, files as filesService, give, implement, offer, Orbit, pages, Refusal, type Context, type FileInfo, type Files, type Module } from "../../../src/kernel/index.ts";
import { modules as all } from "../../../src/modules/index.ts";
import type { ExportModule } from "../../../src/modules/export/module.ts";
import type { MarkdownChoices } from "../../../src/modules/export/markdown/parts.ts";
import { makeBundle } from "../../../src/modules/export/markdown/bundle.ts";
import { markdownFor } from "../../../src/modules/export/markdown/copy.ts";
import { archive } from "../../../src/modules/export/markdown/archive.ts";
import { desktopExportFiles } from "../../../src/platform/desktop/export-files.ts";
import { saveVaultExport } from "../../../src/platform/export-files.ts";
import { createMarkdownPlace } from "../../../src/platform/markdown-place.ts";
import { ExportSession, pdfOmissionsText } from "../../../src/modules/export/session.ts";
import { outgo } from "../../../src/shared/outgoing.ts";
import { join as joinText, slugs, travel } from "../../../src/shared/travel.ts";
import { Life, screens, type Screens } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { createMockPdfWorld, type MockPdfWorld } from "./helpers/pdf-host.ts";
import { createDom } from "../../../../orbit-testkit/dom.mjs";
import * as pdfLinks from "../../../src/modules/export/pdf/links.ts";
import { ExportSources } from "../../../src/modules/export/prepare-word.ts";
import { OmissionLog } from "../../../src/modules/export/note/omissions.ts";
import { createMockWordAdapter, tinyPng } from "./helpers/word-host.ts";
import { collectText, readZipEntries, validateDocxPackage } from "./word/ooxml-validator.ts";

const IMAGE_RE = /\.(?:png|jpe?g|gif|bmp|webp|svg)$/i;
const png = tinyPng();
const choices: MarkdownChoices = { reader: "github", as: "folder", several: "separate", properties: [] };

function docxParts(bytes: Uint8Array) {
  const entries = readZipEntries(bytes);
  const xmlText = [...entries.entries()]
    .filter(([name]) => name.endsWith(".xml") || name.endsWith(".rels"))
    .map(([, data]) => new TextDecoder().decode(data))
    .join("\n");
  const validated = validateDocxPackage(bytes);
  assert.deepEqual(validated.errors, []);
  return {
    text: collectText(validated.xml.get("word/document.xml")!),
    xmlText,
    media: [...entries.keys()].filter(name => name.startsWith("word/media/")),
  };
}

function makeRenderer(notes: Readonly<Record<string, string>>, assets: Readonly<Record<string, Uint8Array>>) {
  const allPaths = new Set([...Object.keys(notes), ...Object.keys(assets)]);
  const resolveLocal = (target: string, from: string): string | null => {
    const clean = target.replace(/\\/g, "/");
    const dir = from.includes("/") ? from.slice(0, from.lastIndexOf("/") + 1) : "";
    for (const candidate of [clean, clean + ".md", dir + clean, dir + clean + ".md"]) {
      if (allPaths.has(candidate)) return candidate;
    }
    return null;
  };
  const renderMarkdown = async (markdown: string, container: HTMLElement, sourcePath: string) => {
    const doc = container.ownerDocument;
    const draw = (text: string): Node => {
      const frag = doc.createElement("span");
      const re = /<a\s+href="(?<ahref>[^"]+)">(?<alabel>[^<]*)<\/a>|!\[\[(?<wembed>[^\]]+)\]\]|!\[(?<imgalt>[^\]]*)\]\((?<imgsrc>[^)]+)\)|\[\[(?<wiki>[^\]]+)\]\]|\[(?<label>[^\]]*)\]\((?<address>[^)]+)\)/g;
      let last = 0, m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        if (m.index > last) frag.append(doc.createTextNode(text.slice(last, m.index)));
        const g = m.groups ?? {};
        if (g.ahref !== undefined) {
          const a = doc.createElement("a");
          a.setAttribute("href", g.ahref);
          a.textContent = g.alabel ?? "";
          frag.append(a);
        } else if (g.wembed !== undefined) {
          const [rawTarget, alias] = g.wembed.split("|");
          const target = rawTarget!.split("#")[0]!.trim();
          const resolved = resolveLocal(target, sourcePath);
          const div = doc.createElement("div");
          div.className = "markdown-embed is-loaded";
          div.setAttribute("src", resolved ?? target);
          if (IMAGE_RE.test(target)) {
            const img = doc.createElement("img");
            img.setAttribute("src", "app://local/" + (resolved ?? target));
            img.setAttribute("alt", alias ?? "");
            div.append(img);
          } else {
            const body = doc.createElement("div");
            body.className = "markdown-embed-content";
            body.textContent = resolved && notes[resolved] !== undefined ? notes[resolved]! : "Missing embed " + target;
            div.append(body);
          }
          frag.append(div);
        } else if (g.imgsrc !== undefined) {
          const img = doc.createElement("img");
          img.setAttribute("src", g.imgsrc);
          img.setAttribute("alt", g.imgalt ?? "");
          frag.append(img);
        } else if (g.wiki !== undefined) {
          const raw = g.wiki;
          const pipe = raw.indexOf("|");
          const target = (pipe < 0 ? raw : raw.slice(0, pipe)).split("#")[0]!.trim();
          const a = doc.createElement("a");
          a.className = "internal-link";
          a.setAttribute("data-href", target);
          a.textContent = pipe < 0 ? target.split("/").at(-1)!.replace(/.md$/i, "") : raw.slice(pipe + 1);
          frag.append(a);
        } else {
          const address = g.address ?? "";
          const a = doc.createElement("a");
          a.className = address.startsWith("http") ? "external-link" : "internal-link";
          a.setAttribute("data-href", address);
          a.textContent = g.label ?? "";
          frag.append(a);
        }
        last = m.index + m[0].length;
      }
      if (last < text.length) frag.append(doc.createTextNode(text.slice(last)));
      return frag;
    };
    for (const line of markdown.split("\n")) {
      const p = doc.createElement("p");
      p.append(draw(line));
      container.append(p);
    }
  };
  return { renderMarkdown, resolveLocal };
}

interface Harness {
  readonly pdf: MockPdfWorld;
  readonly world: World;
  readonly orbit: Orbit;
  readonly module: ExportModule;
  readonly guardPrivate: Set<string>;
  readonly context: () => Context;
  readonly wordWritten: Map<string, Uint8Array>;
  readonly vaultBinary: Map<string, Uint8Array>;
  readonly setBeforePrint: (fn: (() => void) | null) => void;
  close(): Promise<void>;
}

async function openHarness(opts: {
  kind: "solo" | "team";
  files: Record<string, string>;
  assets?: Record<string, Uint8Array>;
  mobile?: boolean;
  vaultRoot?: string;
  saveDialog?: () => Promise<string | null>;
  folderDialog?: () => Promise<string | null>;
  workspaceRef?: { kind: "solo" | "team"; name: string };
  onRender?: (sourcePath: string) => void;
}): Promise<Harness> {
  const files = opts.files, assets = opts.assets ?? {};
  const { renderMarkdown, resolveLocal } = makeRenderer(files, assets);
  let beforePrint: (() => void) | null = null;
  const pdf = await createMockPdfWorld({
    files,
    language: "en",
    useRealEngine: true,
    word: { assets, isMobile: Boolean(opts.mobile) },
    ...(opts.mobile ? { available: { available: false, reason: { zh: "手机", en: "phone" } } } : {}),
    ...(opts.saveDialog ? { saveDialog: opts.saveDialog } : {}),
    ...(opts.folderDialog ? { folderDialog: opts.folderDialog } : {}),
    renderMarkdown: async (md, container, sourcePath) => {
      await renderMarkdown(md, container, sourcePath);
      opts.onRender?.(sourcePath);
    },
  });
  const baseDesktop = await pdf.adapter.desktop();
  const realFiles = opts.vaultRoot
    ? desktopExportFiles(
      async () => ({
        shell: { openPath() {} },
        remote: {
          getCurrentWindow: () => ({}),
          dialog: {
            showSaveDialog: async () => {
              const filePath = await opts.saveDialog?.();
              return filePath ? { canceled: false, filePath } : { canceled: true };
            },
            showOpenDialog: async () => {
              const dir = await opts.folderDialog?.();
              return dir ? { canceled: false, filePaths: [dir] } : { canceled: true, filePaths: [] };
            },
          },
        },
      }) as unknown as typeof import("electron"),
      opts.vaultRoot,
    )
    : null;
  const desktop = {
    ...baseDesktop!,
    ...(realFiles ?? {}),
    openPrintWindow: async (options: { width: number; height: number }) => {
      const handle = await baseDesktop!.openPrintWindow(options);
      return {
        ...handle,
        printToBytes: async () => {
          beforePrint?.();
          return new TextEncoder().encode(handle.doc.getElementById("p")?.innerHTML ?? "");
        },
      };
    },
  };
  pdf.adapter.desktop = async () => (opts.mobile ? null : desktop);
  pdf.adapter.resolveLink = (target, from) => resolveLocal(target, from);
  const vaultBinary = new Map<string, Uint8Array>(), vaultFolders = new Set<string>();
  const binaryVault = {
    adapter: {
      list: async (dir: string) => {
        const prefix = !dir || dir === "/" ? "" : dir.replace(/\/+$/, "") + "/";
        return {
          files: [...vaultBinary.keys()].filter(p => p.startsWith(prefix)),
          folders: [...vaultFolders].map(p => prefix + p).filter(p => p.startsWith(prefix)),
        };
      },
      exists: async (path: string) => vaultBinary.has(path) || vaultFolders.has(path),
    },
    createBinary: async (path: string, data: ArrayBuffer) => { vaultBinary.set(path, new Uint8Array(data)); },
    createFolder: async (path: string) => { vaultFolders.add(path); },
  };
  pdf.adapter.markdownPlace = pack => createMarkdownPlace(async () => pdf.adapter.desktop(), binaryVault, pack);
  if (opts.mobile) {
    pdf.adapter.availability = () => ({ available: true, mode: "mobile" }) as never;
  }

  const allPaths = new Set([...Object.keys(files), ...Object.keys(assets)]);
  const guardPrivate = new Set<string>();
  const workspaceRef = opts.workspaceRef ?? { kind: opts.kind, name: "Vault" };
  let ctx: Context | undefined;
  const guardContract = contract({
    id: "guard",
    points: [transferGuard],
    gives: [give(transferGuard, { id: "guard.test-guard", feature: "guard.private-folder", data: null })],
  });
  const never = (): never => { throw new Error("no transfer"); };
  const guardCode: Guard = {
    generation: 1, limit: 0,
    privacy: (path, ignored) => guardPrivate.has(path) ? "private" : pathPrivacy(path, { folder: "", ignored: ignored ?? false }),
    excluded: () => false,
    beforeWrite: async () => {},
    ignoresChanged: () => {},
    delivered: () => {},
    going: never as unknown as Guard["going"],
    coming: never as unknown as Guard["coming"],
  };
  const guardMod: Module = {
    of: guardContract,
    load: async () => ({
      default: implement(guardContract, context => {
        ctx = context;
        return { gives: { "guard.test-guard": guardCode } };
      }),
    }),
  };
  const needed = new Set<string>([exportModule.id, documentModule.id, docmodelModule.id]);
  const mods = [...all.filter(({ of }) => needed.has(of.id)), guardMod];

  const memPages = new MemoryPages();
  for (const [path, text] of Object.entries(files)) memPages.files.set(path, text);
  const info = (path: string): FileInfo => ({ path, bytes: path in files ? files[path]!.length : assets[path]!.byteLength, changed: 1, folder: false });
  const vault: Files = {
    all: () => [...Object.keys(files), ...Object.keys(assets)].map(info),
    get: path => (Object.hasOwn(files, path) || Object.hasOwn(assets, path) ? info(path) : undefined),
    read: async path => files[path]!,
    bytes: async path => (path in assets ? Uint8Array.from(assets[path]!) : new TextEncoder().encode(files[path]!)),
    write: async () => false,
    move: async () => false,
    trash: async () => {},
  };
  const links: NoteLinks = {
    complete: true, usedBy: () => [], uses: () => [], leads: () => null,
    follow(link, from, mayRead) {
      const raw = link.split("|", 1)[0]!.split("#")[0]!.trim();
      const path = resolveLocal(raw, from);
      return path && allPaths.has(path) && mayRead(path) ? { path, found: true } : null;
    },
    write: path => path,
    watch: () => () => {},
  };

  const wordHost = createMockWordAdapter({ assets, isMobile: Boolean(opts.mobile) });
  const world = new World(5);
  const mac = new Device(world, mods, "ada");
  const base = mac.setup();
  let module: ExportModule | undefined;
  const { host } = pdf.exports.ui;
  const orbit = await world.finish(Orbit.open(mac.host(), mac.modules, {
    ...base,
    workspace: workspaceRef,
    services: [
      ...base.services!,
      offer(filesService, { for: () => vault }),
      offer(noteLinks, links),
      offer(pages, memPages),
      offer(screens, { for: () => ({ host, here: pdf.exports.ui.here, note: signal(null), stay: (until: AbortSignal) => orbit.stay(orbit.me, until) }) as unknown as Screens }),
      offer(exportHost, { for: () => ({ open: async () => ({ adapter: pdf.adapter, word: wordHost.adapter }), runs: found => { module = found as ExportModule | undefined; } }) }),
    ],
  }));
  await world.finish(orbit.caughtUp());
  for (const id of ["guard", "document", "docmodel", "export"]) await world.finish(orbit.part(id as never).start());
  await world.finish(orbit.still());
  assert.ok(module, "export module started");
  module.say = said => { pdf.messages.push(module!.inLanguage(said)); };
  return {
    pdf, world, orbit, module, guardPrivate,
    context: () => ctx!,
    wordWritten: wordHost.vaultWritten,
    vaultBinary,
    setBeforePrint: fn => { beforePrint = fn; },
    async close() {
      await world.finish(orbit.close());
      pdf.dispose();
    },
  };
}

async function pdfRun(h: Harness, input: Parameters<ExportModule["run"]>[0]) {
  const work = h.module.run(input);
  let done = false;
  work.then(() => { done = true; }, () => { done = true; });
  const deadline = Date.now() + 15_000;
  while (!done && Date.now() < deadline) {
    await h.world.run(h.world.now + 50);
    await h.pdf.clock.advance(50);
    await new Promise(resolve => setImmediate(resolve));
  }
  if (!done) throw new Error("export did not settle within 15s");
  return work;
}

test("alone a person exports Private and 私有 notes with their text to Markdown, Word and PDF; team refuses them and agents do not read them alone", async t => {
  const files = {
    "Private/Note.md": "# Note\n\nPRIVATE_ALONE_BODY_77\n",
    "私有/中文.md": "# 中文\n\n中文私有正文标记_88\n",
  };
  const solo = await openHarness({ kind: "solo", files });
  t.after(() => solo.close());
  const soloDir = await mkdtemp(join(tmpdir(), "orbit-solo-md-"));
  t.after(() => rm(soloDir, { recursive: true, force: true }));

  for (const [root, canary] of [["Private/Note.md", "PRIVATE_ALONE_BODY_77"], ["私有/中文.md", "中文私有正文标记_88"]] as const) {
    const { out: mdOp } = await solo.world.finish(solo.orbit.me.call(getMarkdown, { file: root }));
    assert.ok(mdOp.text.includes(canary), "Markdown keeps private note text when alone");

    await pdfRun(solo, { files: [root], format: "docx", destination: "/out/note.docx" });
    assert.ok(docxParts(solo.pdf.writtenFiles.get("/out/note.docx")!).text.includes(canary), "Word keeps private note text when alone");

    await pdfRun(solo, { files: [root], format: "pdf", destination: "/out/note.pdf" });
    const pdfText = new TextDecoder().decode(solo.pdf.writtenFiles.get("/out/note.pdf")!);
    assert.ok(pdfText.includes(canary), "PDF keeps private note text when alone");

    const mdRun = await pdfRun(solo, { files: [root], format: "markdown", destination: soloDir, markdown: { as: "folder" } });
    const mdPath = mdRun.written.find(p => p.endsWith(".md"));
    assert.ok(mdPath);
    assert.ok((await readFile(mdPath, "utf8")).includes(canary));
  }

  const agent = solo.orbit.as({ person: "ada", agent: { id: "alphaino" } } as never, "tool");
  await assert.rejects(solo.world.finish(agent.call(getMarkdown, { file: "Private/Note.md" })), { code: "no-note" });
  assert.equal(solo.module.adapter.shared?.("Private/.hidden.md"), false);
  assert.equal(solo.module.adapter.shared?.("Orbit-Ob/private/x.md"), false);

  const team = await openHarness({ kind: "team", files });
  t.after(() => team.close());
  for (const format of ["markdown", "docx", "pdf"] as const) {
    await assert.rejects(pdfRun(team, { files: ["Private/Note.md"], format, destination: "/out/team." + format }), { code: "no-note" });
    await assert.rejects(pdfRun(team, { files: ["私有/中文.md"], format, destination: "/out/team-zh." + format }), { code: "no-note" });
  }
  await assert.rejects(team.world.finish(team.orbit.me.call(getMarkdown, { file: "Private/Note.md" })), { code: "no-note" });
  await assert.rejects(team.module.adapter.readNoteMarkdown(team.module.notesIn(["Private/Note.md"])[0]!), { code: "no-note" });
  assert.equal(team.pdf.writtenFiles.size, 0);
});

test("the export privacy rule follows live workspace kind and refuses private folders only as private", async () => {
  const { protectExports } = await import("../../../src/modules/export/prepare-word.ts");
  const { canExportSource, canIncludeExportTarget } = await import("../../../src/contracts/document.ts");
  const controller = new AbortController(), turnSignal = new AbortController();
  const workspace = { kind: "solo" as "solo" | "team" };
  const context = {
    signal: controller.signal,
    workspace,
    look: () => ({ readPrivate: () => true }),
    defer() {},
    items(_point: unknown, cb: (items: unknown[]) => void) { cb([{ code: { privacy: (path: string) => pathPrivacy(path, { folder: "", ignored: false }) } }]); return () => {}; },
  };
  const fake = {
    ...{ getVaultConfig: () => undefined },
  };
  const protectedAdapter = protectExports(context as never, { signal: turnSignal.signal } as never, fake as never);
  const shared = protectedAdapter.shared!;
  assert.equal(shared("Private/Note.md"), true);
  assert.equal(shared("私有/甲.md"), true);
  assert.equal(shared("私人/乙.md"), true);
  assert.equal(shared("Notes/Public.md"), true);
  assert.equal(shared("Private/.hidden.md"), false);
  assert.equal(shared("Orbit-Ob/private/x.md"), false);
  workspace.kind = "team";
  assert.equal(shared("Private/Note.md"), false);
  assert.equal(shared("Notes/Public.md"), true);
  assert.equal(protectedAdapter.sharedTarget?.("Private/Note.md"), false);
  workspace.kind = "solo";
  assert.equal(shared("Private/Note.md"), true);
  assert.equal(canExportSource(workspace, "Private/a.md", "private", false), false);
  assert.equal(canIncludeExportTarget("Private/a.md", "private"), false);
  controller.abort();
  assert.equal(shared("Notes/Public.md"), false);
});

test("team: private embed, private link, missing and good picture all finish in Markdown, Word and PDF with one good picture and omissions", async t => {
  const root = "Notes/Main.md";
  const text = [
    "# Main",
    "",
    "Intro words stay.",
    "",
    "![[Private/SecretTarget]]",
    "",
    "[[Private/SecretTarget]] [[Private/SecretTarget|named alias]] [explicit label](Private/SecretTarget.md)",
    "",
    "![[missing-picture.png]]",
    "",
    "![[Images/good.png]]",
    "",
    "<a href=\"Private/SecretTarget.md\">raw label</a>",
    "",
    "[wrapped](<Private/SecretTarget.md>)",
    "",
  ].join("\n");
  const files = { [root]: text, "Private/SecretTarget.md": "CANARY_PRIVATE_SECRET_BODY_999", "Notes/OtherShared.md": "# Shared" };
  const assets = { "Images/good.png": png };
  const dir = await mkdtemp(join(tmpdir(), "orbit-mix-md-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const h = await openHarness({ kind: "team", files, assets });
  t.after(() => h.close());

  const docx = await pdfRun(h, { files: [root], format: "docx", destination: "/out/mix.docx" });
  const word = docxParts(h.pdf.writtenFiles.get("/out/mix.docx")!);
  assert.ok(word.text.includes("Intro words stay"));
  assert.ok(word.text.includes("named alias") && word.text.includes("explicit label"), "explicit labels stay without paths");
  assert.equal(word.media.length, 1, "good picture embedded once");
  assert.ok(!word.text.includes("SecretTarget") && !word.xmlText.includes("SecretTarget"), "private title and target absent from Word XML");
  assert.ok(!word.xmlText.includes("Private/") && !word.xmlText.includes("CANARY_PRIVATE_SECRET_BODY_999") && !word.text.includes("missing-picture"));
  assert.ok(docx.omissions.some(o => o.kind === "embed-missing"));
  assert.ok(docx.omissions.some(o => o.kind === "picture-missing"));
  assert.ok(docx.omissions.some(o => o.samples.some(s => s.includes("missing-picture"))), "missing picture still named in omissions");
  assert.ok(!/secrettarget/i.test(JSON.stringify(docx.omissions)), "private target title absent from omission samples");

  const pdfOut = await pdfRun(h, { files: [root], format: "pdf", destination: "/out/mix.pdf" });
  assert.equal(pdfOut.written.length, 1);
  const pdfHtml = new TextDecoder().decode(h.pdf.writtenFiles.get("/out/mix.pdf")!);
  assert.ok(pdfHtml.includes("Intro words stay") && pdfHtml.includes("named alias") && pdfHtml.includes("explicit label"));
  assert.equal((pdfHtml.match(/<img\b/g) ?? []).length, 1);
  assert.ok(!pdfHtml.includes("SecretTarget") && !pdfHtml.includes("Private/") && !pdfHtml.includes("CANARY_PRIVATE_SECRET_BODY_999") && !pdfHtml.includes("missing-picture"));
  assert.ok(pdfOut.omissions.some(o => o.kind === "embed-missing") && pdfOut.omissions.some(o => o.kind === "picture-missing") && pdfOut.omissions.some(o => o.kind === "vault-link"));

  const mdOut = await pdfRun(h, { files: [root], format: "markdown", destination: dir, markdown: { as: "folder" } });
  const mdFile = mdOut.written.find(p => p.endsWith(".md"))!;
  const mdText = await readFile(mdFile, "utf8");
  assert.ok(mdText.includes("Intro words stay") && mdText.includes("named alias") && mdText.includes("explicit label"), "Markdown keeps explicit labels without private path");
  assert.ok(!mdText.includes("SecretTarget") && !mdText.includes("Private/") && !mdText.includes("CANARY_PRIVATE_SECRET_BODY_999") && !mdText.includes("missing-picture"));
  assert.equal(mdOut.written.filter(p => p.endsWith(".png")).length, 1, "good picture copied once");
  assert.ok(mdOut.omissions.some(o => o.kind === "embed-missing") && mdOut.omissions.some(o => o.kind === "picture-missing"));
});

test("PDF preview and save report omitted private links, embeds and missing pictures without naming them", async t => {
  const root = "Private/我的私人笔记.md";
  const text = [
    "# 我的私人笔记",
    "",
    "正文标记 KEEP_BODY_1。",
    "",
    "[[Private/另一篇私有笔记]]",
    "",
    "![[Private/另一篇私有笔记]]",
    "",
    "![[missing-private-pic.png]]",
    "",
  ].join("\n");
  const h = await openHarness({
    kind: "solo",
    files: { [root]: text, "Private/另一篇私有笔记.md": "CANARY_PRIVATE_OTHER_BODY_77" },
    saveDialog: async () => "/out/omissions.pdf",
  });
  t.after(() => h.close());
  const life = new Life({
    win: h.pdf.exports.ui.here.win,
    report: () => {},
    clock: { now: () => h.pdf.clock.now(), after: (ms, fn) => { const id = h.pdf.clock.setTimeout(fn, ms); return () => { h.pdf.clock.clearTimeout(id); }; } },
  });
  t.after(() => life.end());
  const session = new ExportSession(h.module, life, [h.module.notesIn([root])[0]!], "我的私人笔记", "pdf");
  const runSession = async (fn: () => Promise<boolean>) => {
    const work = fn();
    let done = false;
    work.then(() => { done = true; }, () => { done = true; });
    const deadline = Date.now() + 15_000;
    while (!done && Date.now() < deadline) {
      await h.world.run(h.world.now + 50);
      await h.pdf.clock.advance(50);
      await new Promise(resolve => setImmediate(resolve));
    }
    if (!done) throw new Error("session save did not settle");
    return work;
  };
  for (let i = 0; i < 60 && !session.printed.peek(); i++) {
    await h.world.run(h.world.now + 50);
    await h.pdf.clock.advance(50);
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.ok(session.printed.peek(), "PDF preview ready");
  const omissions = session.pdfOmissions.peek();
  assert.ok(omissions.some(o => o.kind === "vault-link"), "private link reported");
  assert.ok(omissions.some(o => o.kind === "embed-missing"), "private embed reported");
  assert.ok(omissions.some(o => o.kind === "picture-missing" && o.samples.includes("missing-private-pic.png")), "missing picture reported by name");
  assert.ok(!/另一篇私有笔记|CANARY_PRIVATE_OTHER_BODY_77|Private\//.test(JSON.stringify(omissions)), "no private title, body or path in omissions");
  const dialogText = pdfOmissionsText(omissions);
  assert.ok(dialogText, "dialog says what is omitted");
  const shown = h.module.inLanguage(dialogText);
  assert.match(shown, /Links to other notes converted to plain text \(1\)/);
  assert.match(shown, /Embedded notes or sections could not be found \(1\)/);
  assert.match(shown, /Images could not be loaded \(1\): missing-private-pic\.png/);
  assert.ok(!/另一篇私有笔记|CANARY_PRIVATE_OTHER_BODY_77|Private\//.test(shown), "dialog text leaks nothing private");
  const before = h.pdf.messages.length;
  assert.equal(await runSession(() => session.save()), true);
  const said = h.pdf.messages.slice(before);
  assert.equal(said[0], "Saved as /out/omissions.pdf");
  const notice = said.find(line => /Check these items in this PDF/.test(line));
  assert.ok(notice, "save toast mentions omissions: " + JSON.stringify(said));
  assert.match(notice, /Images could not be loaded \(1\): missing-private-pic\.png/);
  assert.ok(!/另一篇私有笔记|CANARY_PRIVATE_OTHER_BODY_77|Private\//.test(notice), "save notice leaks nothing private");
});

test("PDF links modes never expose private paths or titles and omit private targets in all internalLinks modes", async t => {
  const root = "Notes/Main.md";
  const text = "Intro.\n\n[[Private/SecretTarget]] [[Private/SecretTarget|good words]]\n\n![[Images/good.png]]\n";
  const h = await openHarness({
    kind: "team",
    files: { [root]: text, "Private/SecretTarget.md": "SECRET_BODY_XYZ" },
    assets: { "Images/good.png": png },
  });
  t.after(() => h.close());
  h.module.pdf.settings.internalLinks = "obsidian";
  for (const mode of ["obsidian", "path", "plain", "embed"] as const) {
    h.module.pdf.settings.internalLinks = mode;
    const out = await pdfRun(h, { files: [root], format: "pdf", destination: "/out/p-" + mode + ".pdf" });
    assert.equal(out.written.length, 1);
    const html = new TextDecoder().decode(h.pdf.writtenFiles.get("/out/p-" + mode + ".pdf")!);
    assert.ok(html.includes("Intro."), mode);
    assert.ok(html.includes("good words"), "explicit non-title label survives in " + mode);
    assert.equal((html.match(/<img\b/g) ?? []).length, 1, "good picture once in " + mode);
    assert.ok(!html.includes("SecretTarget") && !html.includes("Private/") && !html.includes("SECRET_BODY_XYZ"), "no private title or path in " + mode + " bytes: " + html.slice(0, 400));
    assert.ok(out.omissions.some(o => o.kind === "vault-link"), "vault-link omission listed in " + mode);
  }
});

test("solo root private note still leaves private optional targets out of its exports", async t => {
  const h = await openHarness({
    kind: "solo",
    files: {
      "Private/Root.md": "OWN_PRIVATE_BODY\n\n![[Private/OtherSecret]]\n\n[[Private/OtherSecret]]\n\n![[Private/SecretPic.png]]\n",
      "Private/OtherSecret.md": "OTHER_SECRET_BODY_123",
    },
    assets: { "Private/SecretPic.png": png },
  });
  t.after(() => h.close());

  const docx = await pdfRun(h, { files: ["Private/Root.md"], format: "docx", destination: "/out/root.docx" });
  const word = docxParts(h.pdf.writtenFiles.get("/out/root.docx")!);
  assert.ok(word.text.includes("OWN_PRIVATE_BODY"));
  assert.ok(!word.xmlText.includes("OtherSecret") && !word.xmlText.includes("OTHER_SECRET_BODY_123") && word.media.length === 0);
  assert.ok(docx.omissions.some(o => o.kind === "embed-missing"));

  await pdfRun(h, { files: ["Private/Root.md"], format: "pdf", destination: "/out/root.pdf" });
  const html = new TextDecoder().decode(h.pdf.writtenFiles.get("/out/root.pdf")!);
  assert.ok(html.includes("OWN_PRIVATE_BODY"));
  assert.ok(!html.includes("OtherSecret") && !html.includes("OTHER_SECRET_BODY_123") && !html.includes("SecretPic"));
});

test("a source that turns private before writing stops Markdown, Word and PDF exports with nothing left behind", async t => {
  const files = { "A.md": "Start\n\n![[Other]]\n", "Other.md": "OTHER_SHARED_BODY_555" };
  const dir = await mkdtemp(join(tmpdir(), "orbit-race-md-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const forWord = await openHarness({ kind: "team", files });
  t.after(() => forWord.close());
  const origRender = forWord.module.wordAdapter.renderWord!;
  forWord.module.wordAdapter.renderWord = async (...args) => {
    const out = await origRender(...args);
    forWord.guardPrivate.add("Other.md");
    return out;
  };
  await assert.rejects(pdfRun(forWord, { files: ["A.md"], format: "docx", destination: "/out/race.docx" }), { code: "no-note" });
  assert.equal(forWord.pdf.writtenFiles.size, 0);

  const forPdf = await openHarness({ kind: "team", files });
  t.after(() => forPdf.close());
  forPdf.setBeforePrint(() => { forPdf.guardPrivate.add("Other.md"); });
  await assert.rejects(pdfRun(forPdf, { files: ["A.md"], format: "pdf", destination: "/out/race.pdf" }), { code: "no-note" });
  assert.equal(forPdf.pdf.writtenFiles.size, 0);

  const forMd = await openHarness({ kind: "team", files });
  t.after(() => forMd.close());
  const notes = [{ path: "A.md", basename: "A", extension: "md", kind: "note" as const }];
  const mdRuntime = forMd.module.markdown!;
  const bundle = await forMd.world.finish(mdRuntime.bundle!(notes, "A", choices, { signal: new AbortController().signal, onProgress() {} }));
  forMd.guardPrivate.add("Other.md");
  await assert.rejects(forMd.world.finish(mdRuntime.place!.write(bundle, "folder", dir, { signal: new AbortController().signal, onProgress() {} })), { code: "no-note" });
  assert.deepEqual(await readdir(dir), []);
});

test("private copies written into the vault go to private folders, and shared vault places tell before writing", async () => {
  const written = new Map<string, Uint8Array>();
  const folders = new Set<string>();
  const vault = {
    adapter: {
      list: async (dir: string) => ({
        files: [...written.keys()].filter(p => p.startsWith(dir === "/" || !dir ? "" : dir + "/")),
        folders: [...folders],
      }),
      exists: async (path: string) => written.has(path) || folders.has(path),
    },
    createBinary: async (path: string, data: ArrayBuffer) => { written.set(path, new Uint8Array(data)); },
    createFolder: async (path: string) => { folders.add(path); },
  };
  await saveVaultExport(vault, "Diary", "docx", png, undefined, undefined, undefined, true);
  assert.ok([...written.keys()][0]!.startsWith("Private/"), "private copy goes into Private by default: " + [...written.keys()]);

  await saveVaultExport(vault, "Diary", "docx", png, "私有", undefined, undefined, true);
  assert.ok([...written.keys()].some(p => p.startsWith("私有/")));

  await assert.rejects(
    saveVaultExport(vault, "Diary", "docx", png, "Shared", undefined, undefined, true),
    (error: unknown) => {
      assert.ok(error instanceof Refusal);
      assert.match(error.says.en, /shared|backed up/i);
      assert.match(error.says.zh, /共享|备份/);
      return true;
    },
  );
  assert.ok(![...written.keys()].some(p => p.startsWith("Shared/")));

  const mdVaultWritten: string[] = [];
  const placeVault = {
    adapter: { list: async () => ({ files: [], folders: [] }), exists: async (p: string) => written.has(p) },
    createBinary: async (path: string, data: ArrayBuffer) => { mdVaultWritten.push(path); written.set(path, new Uint8Array(data)); },
    createFolder: async (path: string) => { folders.add(path); },
  };
  const source = {
    language: "en" as const, vault: "V", breaks: true,
    shared: (path: string) => path.startsWith("Private/"),
    privatePath: (path: string) => path.startsWith("Private/"),
    read: async () => ({ text: "Private words", version: "1" }),
    follow: () => null,
    asset: () => null,
  };
  const bundle = await makeBundle(source, { outgo, travel, slugs, join: joinText })([
    { path: "Private/Diary.md", basename: "Diary", extension: "md", kind: "note" },
  ], "Diary", { ...choices, as: "archive" }, { signal: new AbortController().signal, onProgress() {} });
  const place = createMarkdownPlace(async () => null, placeVault, archive);
  const to = await place.pick(bundle, "archive", "");
  assert.ok(to);
  const out = await place.write(bundle, "archive", to, { signal: new AbortController().signal, onProgress() {} });
  assert.ok(out[0]!.startsWith("Private/"), "mobile Markdown archive goes into Private: " + out);
  await assert.rejects(place.write(bundle, "archive", "Shared", { signal: new AbortController().signal, onProgress() {} }));
  assert.equal(mdVaultWritten.some(p => p.startsWith("Shared/")), false);
});

test("mobile Word export of a private note writes into a private vault folder by default and refuses shared folders before writing", async t => {
  const h = await openHarness({ kind: "solo", mobile: true, files: { "Private/Note.md": "MOBILE_PRIVATE_BODY" } });
  t.after(() => h.close());
  const out = await pdfRun(h, { files: ["Private/Note.md"], format: "docx" });
  assert.equal(out.written.length, 1);
  assert.ok(out.written[0]!.startsWith("Private/"), "mobile Word file lands in Private: " + out.written);
  assert.equal(h.wordWritten.size, 1);

  await assert.rejects(pdfRun(h, { files: ["Private/Note.md"], format: "docx", destination: "Shared" }));
  assert.ok(![...h.wordWritten.keys()].some(p => p.startsWith("Shared/")));

  const md = await pdfRun(h, { files: ["Private/Note.md"], format: "markdown" });
  assert.equal(md.written.length, 1);
  assert.ok(md.written[0]!.startsWith("Private/"), "mobile Markdown archive lands in Private: " + md.written);
  await assert.rejects(pdfRun(h, { files: ["Private/Note.md"], format: "markdown", destination: "Shared" }));
  assert.ok(![...h.vaultBinary.keys()].some(p => p.startsWith("Shared/")));
});

test("solo export aborts at write time when a shared root, an included note or an included picture turns private", async t => {
  const cases = [
    ["root", "Public.md"],
    ["child", "Child.md"],
    ["asset", "Images/pic.png"],
  ] as const;
  for (const [, target] of cases) {
    for (const format of ["docx", "pdf", "markdown"] as const) {
      const dir = await mkdtemp(join(tmpdir(), "orbit-solo-toctou-"));
      const h = await openHarness({
        kind: "solo",
        files: { "Public.md": "Root body\n\n![[Child]]\n\n![[Images/pic.png]]\n", "Child.md": "CHILD_BODY_777" },
        assets: { "Images/pic.png": png },
      });
      try {
        if (format === "docx") {
          const orig = h.module.wordAdapter.renderWord!;
          h.module.wordAdapter.renderWord = async (...args) => {
            const out = await orig(...args);
            h.guardPrivate.add(target);
            return out;
          };
          await assert.rejects(pdfRun(h, { files: ["Public.md"], format, destination: "/out/x.docx" }), { code: "no-note" });
          assert.equal(h.pdf.writtenFiles.size, 0);
        } else if (format === "pdf") {
          h.setBeforePrint(() => { h.guardPrivate.add(target); });
          await assert.rejects(pdfRun(h, { files: ["Public.md"], format, destination: "/out/x.pdf" }), { code: "no-note" });
          assert.equal(h.pdf.writtenFiles.size, 0);
        } else {
          const md = h.module.markdown!;
          const bundle = await h.world.finish(md.bundle!([h.module.notesIn(["Public.md"])[0]!], "Public", choices, { signal: new AbortController().signal, onProgress() {} }));
          h.guardPrivate.add(target);
          await assert.rejects(h.world.finish(md.place!.write(bundle, "folder", dir, { signal: new AbortController().signal, onProgress() {} })), { code: "no-note" });
          assert.deepEqual(await readdir(dir), []);
        }
      } finally {
        await h.close();
        await rm(dir, { recursive: true, force: true });
      }
    }
  }
});

test("Markdown keeps explicit private and missing link labels without leaking private names into missing or omissions, and all formats reject title/path labels", async t => {
  const root = "Notes/LabelTest.md";
  const body = [
    "Private links: [[Private/SecretSalary|Q4 numbers]] and [Q4 plan](Private/SecretSalary.md) and missing [[MissingNote|Keep me]] and heading [[Private/SecretSalary#Q4]] and aliased heading [[Private/SecretSalary#Q4|Q4 summary]].",
    "",
    "Leaky labels: [[Private/SecretSalary|Private/SecretSalary]] | [[Private/SecretSalary|SecretSalary.md]] | [[Private/SecretSalary|SecretSalary.md]] | [[Private/SecretSalary|secretsalary]] | [Private/SecretSalary.md](Private/SecretSalary.md)",
    "",
    "Embeds: ![[Private/SecretSalary]] and ![[Private/secret.png]]",
    "",
  ].join("\n");
  const h = await openHarness({
    kind: "team",
    files: { [root]: body, "Private/SecretSalary.md": "SALARY_SECRET_BODY_88" },
    assets: { "Private/secret.png": png },
  });
  t.after(() => h.close());
  const leakRe = /secretsalary|private\/|secret\.png|salary_secret_body_88/i;

  const md = h.module.markdown!;
  const bundle = await h.world.finish(md.bundle!([h.module.notesIn([root])[0]!], "LabelTest", choices, { signal: new AbortController().signal, onProgress() {} }));
  const text = bundle.texts[0]!.text;
  assert.ok(text.includes("Q4 numbers") && text.includes("Q4 plan") && text.includes("Keep me") && text.includes("Q4 summary"), "Markdown keeps safe explicit labels and missing labels: " + text);
  assert.ok(!leakRe.test(text), "Markdown text has no private path/title/asset name: " + text);
  assert.ok(!bundle.missing.some(m => /secretsalary|secret\.png|private\//i.test(m)), "bundle.missing holds no private names: " + JSON.stringify(bundle.missing));
  assert.ok(!leakRe.test(JSON.stringify(bundle.stays)), "stays holds no private names: " + JSON.stringify(bundle.stays));

  const docxOut = await pdfRun(h, { files: [root], format: "docx", destination: "/out/labels.docx" });
  const word = docxParts(h.pdf.writtenFiles.get("/out/labels.docx")!);
  assert.ok(word.text.includes("Q4 numbers") && word.text.includes("Q4 plan") && word.text.includes("Keep me") && word.text.includes("Q4 summary"));
  assert.ok(!leakRe.test(word.text) && !/secretsalary|private\//i.test(word.xmlText), "Word has no private title or path: " + word.text);
  assert.ok(!/secretsalary|private\//i.test(JSON.stringify(docxOut.omissions)), "Word omissions have no private samples");

  const pdfOut = await pdfRun(h, { files: [root], format: "pdf", destination: "/out/labels.pdf" });
  const html = new TextDecoder().decode(h.pdf.writtenFiles.get("/out/labels.pdf")!);
  assert.ok(html.includes("Q4 numbers") && html.includes("Q4 plan") && html.includes("Keep me") && html.includes("Q4 summary"));
  assert.ok(!leakRe.test(html), "PDF has no private title or path: " + html);
  assert.ok(!/secretsalary|private\//i.test(JSON.stringify(pdfOut.omissions)));
});

test("PDF removes unshared local img elements from rendered DOM while keeping unresolved link words", () => {
  const dom = createDom();
  const div = dom.document.createElement("div");
  div.innerHTML = '<div class="markdown-embed is-loaded" src="Other.md"><img src="Private/secret.png"><a class="internal-link" data-href="FuturePlan">FuturePlan</a><a class="internal-link" data-href="Private/SecretSalary.md">Q4 title</a><a class="internal-link" data-href="Private/SecretSalary.md#Q4">SecretSalary &gt; Q4</a></div>';
  const host = {
    shared: (path: string) => !path.startsWith("Private/"),
    resolveLink: (target: string) => target === "FuturePlan" ? null : target === "Other.md" || target === "Private/secret.png" || target === "Private/SecretSalary.md" ? target : null,
    parseLinktext: (linktext: string) => {
      const hash = linktext.indexOf("#");
      return hash < 0 ? { path: linktext, subpath: "" } : { path: linktext.slice(0, hash), subpath: linktext.slice(hash) };
    },
  };
  const log = new OmissionLog();
  assert.equal(typeof (pdfLinks as { cleanRenderedDom?: unknown }).cleanRenderedDom, "function");
  (pdfLinks as unknown as { cleanRenderedDom: (root: HTMLElement, from: string, host: never, sources: ExportSources, log: OmissionLog) => void })
    .cleanRenderedDom(div, "A.md", host as never, new ExportSources(host as never), log);
  assert.equal(div.querySelector("img"), null, "private img removed from DOM");
  assert.ok(!div.innerHTML.includes("Private/"), "no private path left in rendered DOM: " + div.innerHTML);
  assert.ok(div.textContent?.includes("FuturePlan"), "unresolved link keeps its label words");
  assert.ok(div.textContent?.includes("Q4 title"), "explicit safe label on private link stays");
  assert.ok(!div.textContent?.includes("SecretSalary"), "unaliased heading label on private link drops private title: " + div.textContent);
});

test("markdownFor computes source and target privacy from the caller turn look rather than host predicates", async () => {
  const register = { privacy: (path: string) => pagePrivacy({ kind: "solo" }, path) };
  let reads = 0;
  const moments = {
    async read({ file }: { file: string }) { reads++; return { path: file, text: "TURN_PRIVATE_BODY_XYZ", version: "1" }; },
  };
  const signal = new AbortController().signal;
  const fakeContext = {
    signal,
    workspace: { kind: "solo" },
    defer() {},
    items(point: unknown, cb: (items: unknown[]) => void) {
      if (point === fileRegister) cb([{ code: register }]);
      else if (point === noteMoments) cb([{ code: moments }]);
      return () => {};
    },
    look(turn: { by?: { agent?: unknown } }) { return { readPrivate: () => !turn.by?.agent }; },
    use(service: unknown) {
      if (service === filesService) return { get: () => undefined };
      if (service === noteLinks) return { follow: () => null };
      return {};
    },
  };
  const hostBase = {
    getVaultName: () => "V", getVaultConfig: () => false, language: () => "en" as const, picked: () => null,
    shared: () => true, sharedTarget: () => true,
  };
  const tools = { outgo, travel, slugs, join: joinText };
  const notesList = [{ path: "Private/Note.md", basename: "Note", extension: "md", kind: "note" as const }];
  const personSpeaker = { by: { person: "ada" }, signal } as never;
  const agentSpeaker = { by: { person: "ada", agent: { id: "alphaino" } }, signal } as never;
  const person = markdownFor(fakeContext as never, { ...hostBase, stay: personSpeaker } as never, tools);
  const agent = markdownFor(fakeContext as never, { ...hostBase, stay: agentSpeaker } as never, tools);
  const personBundle = await person.bundle(notesList, "Note", choices, { signal, onProgress() {} });
  assert.ok(personBundle.texts[0]!.text.includes("TURN_PRIVATE_BODY_XYZ"), "person turn alone may read own private note");
  const afterPerson = reads;
  await assert.rejects(agent.bundle(notesList, "Note", choices, { signal, onProgress() {} }), { code: "no-note" });
  assert.equal(reads, afterPerson, "agent turn never reads private note through host.shared");
});

test("desktop private export refuses shared vault folders and symlinks into them across Word, Markdown and PDF while allowing Private, outside, neighbour folders and ordinary notes", async t => {
  const outer = await mkdtemp(join(tmpdir(), "orbit-export-place-"));
  t.after(() => rm(outer, { recursive: true, force: true }));
  const vaultRoot = join(outer, "Vault");
  const sharedDir = join(vaultRoot, "Shared");
  const privateDir = join(vaultRoot, "Private");
  const outsideDir = join(outer, "Outside");
  const neighbourDir = join(outer, "Vault-copy");
  const linkToShared = join(outsideDir, "into-shared");
  const linkToVault = join(outsideDir, "into-vault");
  await Promise.all([
    mkdir(sharedDir, { recursive: true }),
    mkdir(privateDir, { recursive: true }),
    mkdir(outsideDir, { recursive: true }),
    mkdir(neighbourDir, { recursive: true }),
  ]);
  await symlink(sharedDir, linkToShared);
  await symlink(vaultRoot, linkToVault);

  let nextSave: string | null = null;
  let nextFolder: string | null = null;
  const h = await openHarness({
    kind: "solo",
    vaultRoot,
    saveDialog: async () => nextSave,
    folderDialog: async () => nextFolder,
    files: {
      "Private/Secret.md": "# Secret\n\nPRIVATE_DESKTOP_BODY_11\n",
      "Notes/Public.md": "# Public\n\nORDINARY_DESKTOP_BODY_22\n",
    },
  });
  t.after(() => h.close());

  const isSharedRefusal = (error: unknown) => {
    assert.ok(error instanceof Refusal, "expected Refusal, got: " + String(error));
    assert.equal(error.code, "shared-destination");
    assert.match(error.says.en, /shared or backed up/i);
    assert.match(error.says.zh, /共享的或会被备份/);
    return true;
  };

  for (const [label, dir] of [["Shared/", sharedDir], ["symlink to Shared/", linkToShared], ["symlink to vault/Shared", join(linkToVault, "Shared")]] as const) {
    await assert.rejects(
      pdfRun(h, { files: ["Private/Secret.md"], format: "docx", destination: join(dir, "w.docx") }),
      isSharedRefusal,
      "Word refused for " + label,
    );
    await assert.rejects(
      pdfRun(h, { files: ["Private/Secret.md"], format: "markdown", destination: dir, markdown: { as: "folder" } }),
      isSharedRefusal,
      "Markdown folder refused for " + label,
    );
    nextSave = join(dir, "m.zip");
    await assert.rejects(
      pdfRun(h, { files: ["Private/Secret.md"], format: "markdown", markdown: { as: "archive" } }),
      isSharedRefusal,
      "Markdown archive refused for " + label,
    );
    await assert.rejects(
      pdfRun(h, { files: ["Private/Secret.md"], format: "pdf", destination: join(dir, "p.pdf") }),
      isSharedRefusal,
      "PDF refused for " + label,
    );
    await assert.rejects(
      pdfRun(h, { files: ["Private/Secret.md", "Notes/Public.md"], format: "docx", multiMode: "separate", destination: dir }),
      isSharedRefusal,
      "Separate Word refused for " + label,
    );
    await assert.rejects(
      pdfRun(h, { files: ["Private/Secret.md", "Notes/Public.md"], format: "pdf", multiMode: "separate", destination: dir }),
      isSharedRefusal,
      "Separate PDF refused for " + label,
    );
    assert.deepEqual(await readdir(sharedDir), [], "nothing written or left behind in Shared/ after " + label);
  }

  for (const [label, dir] of [["Private/", privateDir], ["outside vault", outsideDir], ["neighbour folder", neighbourDir]] as const) {
    const wordTarget = join(dir, "ok.docx");
    const wordOut = await pdfRun(h, { files: ["Private/Secret.md"], format: "docx", destination: wordTarget });
    assert.deepEqual(wordOut.written, [wordTarget], "Word succeeds in " + label);
    assert.ok(docxParts(await readFile(wordTarget)).text.includes("PRIVATE_DESKTOP_BODY_11"));

    const mdFolderOut = await pdfRun(h, { files: ["Private/Secret.md"], format: "markdown", destination: dir, markdown: { as: "folder" } });
    const mdFile = mdFolderOut.written.find(p => p.endsWith(".md"));
    assert.ok(mdFile && (await readFile(mdFile, "utf8")).includes("PRIVATE_DESKTOP_BODY_11"), "Markdown folder succeeds in " + label);

    const zipTarget = join(dir, "ok.zip");
    nextSave = zipTarget;
    const mdZipOut = await pdfRun(h, { files: ["Private/Secret.md"], format: "markdown", markdown: { as: "archive" } });
    assert.deepEqual(mdZipOut.written, [zipTarget], "Markdown archive succeeds in " + label);
    assert.equal((await readFile(zipTarget)).readUInt32LE(), 0x04034b50);

    const pdfTarget = join(dir, "ok.pdf");
    const pdfOut = await pdfRun(h, { files: ["Private/Secret.md"], format: "pdf", destination: pdfTarget });
    assert.deepEqual(pdfOut.written, [pdfTarget], "PDF succeeds in " + label);
    assert.ok((await readFile(pdfTarget, "utf8")).includes("PRIVATE_DESKTOP_BODY_11"));
  }

  // ExportSession: refuses Shared/ with the existing sentence so the dialog stays open, then succeeds when another place is picked
  const runSession = async (fn: () => Promise<boolean>) => {
    const work = fn();
    let done = false;
    work.then(() => { done = true; }, () => { done = true; });
    const deadline = Date.now() + 15_000;
    while (!done && Date.now() < deadline) {
      await h.world.run(h.world.now + 50);
      await h.pdf.clock.advance(50);
      await new Promise(resolve => setImmediate(resolve));
    }
    if (!done) throw new Error("session save did not settle");
    return work;
  };
  const life = new Life({
    win: h.pdf.exports.ui.here.win,
    report: () => {},
    clock: { now: () => h.pdf.clock.now(), after: (ms, fn) => { const id = h.pdf.clock.setTimeout(fn, ms); return () => { h.pdf.clock.clearTimeout(id); }; } },
  });
  t.after(() => life.end());
  const session = new ExportSession(h.module, life, [h.module.notesIn(["Private/Secret.md"])[0]!], "Secret", "pdf");
  const settleSession = async () => {
    for (let i = 0; i < 60 && !session.printed.peek(); i++) {
      await h.world.run(h.world.now + 50);
      await h.pdf.clock.advance(50);
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.ok(session.printed.peek(), "PDF session preview ready");
  };
  await settleSession();
  h.module.pdf.settings.lastDir = outsideDir;
  nextSave = join(sharedDir, "dialog.pdf");
  await assert.rejects(runSession(() => session.save()), /shared or backed up/i);
  assert.deepEqual(await readdir(sharedDir), [], "PDF dialog refusal writes nothing");
  assert.equal(h.module.pdf.settings.lastDir, outsideDir, "refused folder is not remembered as lastDir");
  nextSave = join(privateDir, "dialog.pdf");
  assert.equal(await runSession(() => session.save()), true);
  assert.ok((await readFile(join(privateDir, "dialog.pdf"), "utf8")).includes("PRIVATE_DESKTOP_BODY_11"));

  const wordSession = new ExportSession(h.module, life, [h.module.notesIn(["Private/Secret.md"])[0]!], "Secret", "docx");
  nextSave = join(sharedDir, "dialog.docx");
  await assert.rejects(runSession(() => wordSession.save()), /shared or backed up/i);
  assert.deepEqual(await readdir(sharedDir), [], "Word dialog refusal writes nothing");

  const mdSession = new ExportSession(h.module, life, [h.module.notesIn(["Private/Secret.md"])[0]!], "Secret", "md");
  for (let i = 0; i < 60 && !mdSession.mdBundle.peek(); i++) {
    await h.world.run(h.world.now + 50);
    await h.pdf.clock.advance(50);
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.ok(mdSession.mdBundle.peek(), "Markdown session bundle ready");
  nextFolder = sharedDir;
  await assert.rejects(runSession(() => mdSession.save()), /shared or backed up/i);
  assert.deepEqual(await readdir(sharedDir), [], "Markdown folder dialog refusal leaves no empty folder");
  mdSession.mdAs.value = "archive";
  for (let i = 0; i < 60 && !mdSession.mdBundle.peek(); i++) {
    await h.world.run(h.world.now + 50);
    await h.pdf.clock.advance(50);
    await new Promise(resolve => setImmediate(resolve));
  }
  nextSave = join(sharedDir, "dialog.zip");
  await assert.rejects(runSession(() => mdSession.save()), /shared or backed up/i);
  assert.deepEqual(await readdir(sharedDir), [], "Markdown archive dialog refusal writes nothing");

  nextSave = join(sharedDir, "quick.pdf");
  const msgsBefore = h.pdf.messages.length;
  await runSession(async () => { await h.module.quick(h.module.notesIn(["Private/Secret.md"])[0]!); return true; });
  assert.deepEqual(await readdir(sharedDir), [], "Quick PDF refusal writes nothing");
  assert.ok(h.pdf.messages.slice(msgsBefore).some(m => /shared or backed up/i.test(m)), "Quick PDF reports refusal message");

  // Ordinary note into Shared/ works as before across all four export kinds
  const pubWord = join(sharedDir, "pub.docx");
  await pdfRun(h, { files: ["Notes/Public.md"], format: "docx", destination: pubWord });
  assert.ok(docxParts(await readFile(pubWord)).text.includes("ORDINARY_DESKTOP_BODY_22"));
  const pubMdFolder = await pdfRun(h, { files: ["Notes/Public.md"], format: "markdown", destination: sharedDir, markdown: { as: "folder" } });
  assert.ok(pubMdFolder.written.some(p => p.endsWith(".md")));
  nextSave = join(sharedDir, "pub.zip");
  await pdfRun(h, { files: ["Notes/Public.md"], format: "markdown", markdown: { as: "archive" } });
  assert.equal((await readFile(join(sharedDir, "pub.zip"))).readUInt32LE(), 0x04034b50);
  const pubPdf = join(sharedDir, "pub.pdf");
  await pdfRun(h, { files: ["Notes/Public.md"], format: "pdf", destination: pubPdf });
  assert.ok((await readFile(pubPdf, "utf8")).includes("ORDINARY_DESKTOP_BODY_22"));
});

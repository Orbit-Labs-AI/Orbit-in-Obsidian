import assert from "node:assert/strict";
import { signal } from "@preact/signals";
import { docmodelModule } from "../../../../src/contracts/docmodel.ts";
import { documentModule } from "../../../../src/contracts/document.ts";
import { exportHost, exportModule } from "../../../../src/contracts/export.ts";
import { pathPrivacy, transferGuard, type Guard } from "../../../../src/contracts/guard.ts";
import { noteLinks, type NoteLinks } from "../../../../src/contracts/lifecycle.ts";
import { contract, files as filesService, give, implement, offer, Orbit, pages, type Context, type FileInfo, type Files, type Module } from "../../../../src/kernel/index.ts";
import { modules as all } from "../../../../src/modules/index.ts";
import type { ExportModule } from "../../../../src/modules/export/module.ts";
import type { MarkdownChoices } from "../../../../src/modules/export/markdown/parts.ts";
import { desktopExportFiles } from "../../../../src/platform/desktop/export-files.ts";
import { createMarkdownPlace } from "../../../../src/platform/markdown-place.ts";
import { screens, type Screens } from "../../../../src/ui/index.ts";
import { Device, World } from "../../../kit/world/world.ts";
import { MemoryPages } from "../../docmodel/pages.ts";
import { createMockPdfWorld, type MockPdfWorld } from "./pdf-host.ts";
import { createMockWordAdapter, tinyPng } from "./word-host.ts";
import { collectText, readZipEntries, validateDocxPackage } from "../word/ooxml-validator.ts";
const IMAGE_RE = /\.(?:png|jpe?g|gif|bmp|webp|svg)$/i;
export const png = tinyPng();
export const choices: MarkdownChoices = { reader: "github", as: "folder", several: "separate", properties: [] };

export function docxParts(bytes: Uint8Array) {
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

export interface Harness {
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

export async function openHarness(opts: {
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

export async function settleWith<T>(h: Harness, run: () => Promise<T>, what = "export"): Promise<T> {
  const work = run();
  let done = false;
  work.then(() => { done = true; }, () => { done = true; });
  const deadline = Date.now() + 15_000;
  while (!done && Date.now() < deadline) {
    await h.world.run(h.world.now + 50);
    await h.pdf.clock.advance(50);
    await new Promise(resolve => setImmediate(resolve));
  }
  if (!done) throw new Error(what + " did not settle within 15s");
  return work;
}

export function pdfRun(h: Harness, input: Parameters<ExportModule["run"]>[0]) {
  return settleWith(h, () => h.module.run(input));
}

import { fileRegister, type FileRegister } from "../../contracts/document.ts";
import { folderSetting, templateHost, type TemplateHost } from "../../contracts/template.ts";
import { files, Refusal, type Context, type Eye, type Files } from "../../kernel/index.ts";
import { hash } from "../../shared/markdown/units.ts";
import { createMatchIndex } from "../../shared/match/index.ts";
import { parseTemplate } from "./read.ts";
import type { IncludeLoader } from "./templater.ts";

const NO_TEMPLATE = { zh: "没有这个模板。", en: "There is no such template." };
const SEVERAL = { zh: "有几个同名模板，请写路径。", en: "Several templates have this name; give the path." };

export const cleanPath = (raw: string) => raw.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
const hasUnsafeSegment = (path: string) => path.split("/").some(seg => seg === ".." || seg === ".");
export const templateBaseName = (path: string) => path.replace(/^.*\//, "").replace(/\.md$/i, "");

export const fallbackTemplateHost: TemplateHost = {
  folders: [],
  dayFormat: "YYYY-MM-DD",
  timeFormat: "HH:mm",
  ofFolders: {},
  write(at, format) {
    const d = new Date(at);
    const pad = (n: number) => String(n).padStart(2, "0");
    return (format || "YYYY-MM-DD")
      .replaceAll("YYYY", String(d.getFullYear()).padStart(4, "0"))
      .replaceAll("MM", pad(d.getMonth() + 1))
      .replaceAll("DD", pad(d.getDate()))
      .replaceAll("HH", pad(d.getHours()))
      .replaceAll("mm", pad(d.getMinutes()))
      .replaceAll("ss", pad(d.getSeconds()));
  },
};

export function getTemplateHost(context: Context): TemplateHost {
  return context.has(templateHost) ? context.use(templateHost) : fallbackTemplateHost;
}

export function resolveTemplateFolder(context: Context): string | null {
  const configured = cleanPath(context.setting(folderSetting));
  if (configured) return configured;
  const host = getTemplateHost(context);
  for (const folder of host.folders) {
    const cleaned = cleanPath(folder);
    if (cleaned) return cleaned;
  }
  return null;
}

export function readRegister(context: Context): FileRegister | undefined {
  let reg: FileRegister | undefined;
  const stop = context.items(fileRegister, items => {
    reg = items[0]?.code;
  });
  stop();
  return reg;
}

export function mayCopyTemplate(context: Context, eye: Eye, source: string | ReadonlyMap<string, boolean>, destination: string, sharesTasks = false): boolean {
  const register = readRegister(context);
  const shared = (path: string) => register?.privacy(path, eye) === "shared";
  const shareable = typeof source === "string" ? shared(source) : [...source].every(([path, wasShared]) => wasShared && shared(path));
  return shareable || (!sharesTasks && register?.privacy(destination, eye) === "private");
}

function canReadPath(reg: FileRegister | undefined, path: string, eye: Eye): boolean {
  const priv = reg?.privacy(path, eye) ?? "unknown";
  return priv === "shared" || eye.readPrivate();
}

export function listTemplatePaths(context: Context, store: Files, eye: Eye): { readonly folder: string | null; readonly paths: readonly string[] } {
  const folder = resolveTemplateFolder(context);
  if (!folder) return { folder: null, paths: [] };
  const reg = readRegister(context);
  const prefix = folder + "/";
  const paths: string[] = [];
  for (const info of store.all()) {
    if (info.folder || !info.path.endsWith(".md")) continue;
    if (!info.path.startsWith(prefix)) continue;
    if (!canReadPath(reg, info.path, eye)) continue;
    paths.push(info.path);
  }
  paths.sort((a, b) => a.localeCompare(b));
  return { folder, paths };
}

export interface LoadedTemplate {
  readonly path: string;
  readonly name: string;
  readonly raw: string;
  readonly version: string;
  readonly loadInclude: IncludeLoader;
  readonly sources: ReadonlyMap<string, boolean>;
}

interface IncludedNote {
  readonly path: string;
  readonly text: string;
  readonly shared: boolean;
}

async function preloadIncludes(
  context: Context,
  store: Files,
  eye: Eye,
  folder: string | null,
  raw: string,
  loaded: Map<string, IncludedNote>,
  depth: number,
): Promise<void> {
  if (depth >= 5) return;
  const includeRe = /tp\.file\.include\(\s*["'`]([^"'`]+)["'`]\s*\)/g;
  for (const match of raw.matchAll(includeRe)) {
    const target = match[1]!.replace(/^\[\[|\]\]$/g, "").trim();
    if (!target || loaded.has(target)) continue;
    const candidate = findSingleTemplatePath(context, store, eye, folder, target);
    if (!candidate) continue;
    const shared = readRegister(context)?.privacy(candidate, eye) === "shared";
    const text = await store.read(candidate).catch(() => null);
    if (text === null) continue;
    loaded.set(target, { path: candidate, text, shared });
    await preloadIncludes(context, store, eye, folder, text, loaded, depth + 1);
  }
}

function findSingleTemplatePath(context: Context, store: Files, eye: Eye, folder: string | null, query: string): string | null {
  const cleaned = cleanPath(query);
  if (!cleaned || hasUnsafeSegment(cleaned)) return null;
  const reg = readRegister(context);
  const withExt = cleaned.endsWith(".md") ? cleaned : cleaned + ".md";
  if (store.get(withExt) && !store.get(withExt)!.folder && canReadPath(reg, withExt, eye)) return withExt;
  if (folder) {
    const inFolder = `${folder}/${withExt}`;
    if (store.get(inFolder) && !store.get(inFolder)!.folder && canReadPath(reg, inFolder, eye)) return inFolder;
  }
  const { paths } = listTemplatePaths(context, store, eye);
  const low = templateBaseName(withExt).toLowerCase();
  const hits = paths.filter(p => templateBaseName(p).toLowerCase() === low);
  return hits.length === 1 ? hits[0]! : null;
}

export function resolveTemplatePath(context: Context, store: Files, eye: Eye, which: string): string {
  const cleaned = cleanPath(which);
  if (!cleaned || hasUnsafeSegment(cleaned)) throw new Refusal("no-template", NO_TEMPLATE);
  const reg = readRegister(context);
  const withExt = cleaned.endsWith(".md") ? cleaned : cleaned + ".md";

  const direct = store.get(withExt);
  if (direct && !direct.folder && canReadPath(reg, withExt, eye)) return withExt;

  const { folder, paths } = listTemplatePaths(context, store, eye);
  if (folder) {
    const inFolder = `${folder}/${withExt}`;
    const found = store.get(inFolder);
    if (found && !found.folder && canReadPath(reg, inFolder, eye)) return inFolder;
  }

  const targetName = templateBaseName(withExt).toLowerCase();
  const matches = paths.filter(p => templateBaseName(p).toLowerCase() === targetName);
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1) throw new Refusal("several", SEVERAL);
  throw new Refusal("no-template", NO_TEMPLATE);
}

export async function loadTemplate(context: Context, eye: Eye, which: string): Promise<LoadedTemplate> {
  const store = context.use(files);
  const path = resolveTemplatePath(context, store, eye, which);
  const sources = new Map([[path, readRegister(context)?.privacy(path, eye) === "shared"]]);
  const raw = await store.read(path).catch(() => { throw new Refusal("no-template", NO_TEMPLATE); });
  const folder = resolveTemplateFolder(context);
  const includes = new Map<string, IncludedNote>();
  await preloadIncludes(context, store, eye, folder, raw, includes, 0);
  const loadInclude: IncludeLoader = target => {
    const note = includes.get(target);
    if (!note) return null;
    sources.set(note.path, note.shared && sources.get(note.path) !== false);
    return note.text;
  };
  return {
    path,
    name: templateBaseName(path),
    raw,
    version: hash(raw, 10),
    loadInclude,
    sources,
  };
}

export async function listVaultTemplates(context: Context, eye: Eye, words?: string) {
  const store = context.use(files);
  const { folder, paths } = listTemplatePaths(context, store, eye);
  const rows: {
    readonly template: string;
    readonly name: string;
    readonly about?: string;
    readonly blanks: number;
    readonly tasks: number;
    readonly left: number;
  }[] = [];

  for (const path of paths.slice(0, 2_000)) {
    const raw = await store.read(path).catch(() => null);
    if (raw === null) continue;
    const parsed = parseTemplate(raw);
    rows.push({
      template: path,
      name: templateBaseName(path),
      ...(parsed.about ? { about: parsed.about } : {}),
      blanks: parsed.blanks.length,
      tasks: parsed.tasks.length,
      left: parsed.left.length,
    });
  }

  const query = words?.trim();
  if (!query) return { folder, templates: rows };

  const index = createMatchIndex(rows.map(row => ({
    id: row.template,
    name: row.name,
    ...(row.about ? { altName: row.about } : {}),
    oldNames: [row.template],
    data: row,
  })));
  const hits = index.search(query).map(hit => hit.entry.data!);
  return { folder, templates: hits };
}

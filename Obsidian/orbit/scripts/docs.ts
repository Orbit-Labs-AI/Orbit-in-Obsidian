import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { Feature, ModuleEntry, WordEntry } from "./registry/types.ts";
import { findPullRequestBase, gitFind, gitText } from "./registry/repo.ts";
import { buildPagesLineMap, checkPages, renderSheet } from "./docs/pages.ts";
import { collectInterfaceLabels } from "./docs/labels.ts";
import { checkGuide } from "./docs/guide.ts";
import { checkEntries, syncEntries } from "./docs/entries.ts";
import { checkGuideValues, loadSettingDefaults, syncGuideValues } from "./docs/values.ts";
import { generatePreviewHandout } from "./docs/handout.ts";
import { isChinese, parseOneLanguageExemptions } from "./docs/pairs.ts";
import type { DocFault, DocNotice, PagesBook, PreviewHandoutSpec, ReferenceStaleChecker } from "./docs/types.ts";

const rootDir = resolve(import.meta.dirname, "../../..");

function isEntryPoint(): boolean {
  if (typeof import.meta.main === "boolean") return import.meta.main;
  if (!process.argv[1]) return false;
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(import.meta.filename);
  } catch {
    return false;
  }
}

function readJsonLines<T>(absPath: string): T[] {
  const raw = readFileSync(absPath, "utf8");
  const out: T[] = [];
  for (const [index, line] of raw.split(/\r?\n/).entries()) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      out.push(JSON.parse(trimmed) as T);
    } catch (error) {
      throw new Error(`${absPath}:${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return out;
}

export async function loadRepoDocsContext(root: string) {
  const orbitDir = join(root, "Obsidian", "orbit");
  const registryDir = join(orbitDir, "registry");
  const guideDir = join(root, "docs", "guide");
  const pagesPath = join(guideDir, "pages.json");
  if (!existsSync(pagesPath)) {
    throw new Error("docs/guide/pages.json: missing guide manifest");
  }
  const pagesRaw = readFileSync(pagesPath, "utf8");
  const book = JSON.parse(pagesRaw) as PagesBook;
  const lineOf = buildPagesLineMap(pagesRaw);

  const modules = readJsonLines<ModuleEntry>(join(registryDir, "modules.jsonl"));
  const words = readJsonLines<WordEntry>(join(registryDir, "words.jsonl"));

  const lists = new Map<string, readonly Feature[]>();
  const modulesDir = join(orbitDir, "src", "modules");
  if (existsSync(modulesDir)) {
    const entries = readdirSync(modulesDir, { withFileTypes: true })
      .filter(e => e.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const featuresPath = join(modulesDir, entry.name, "features.ts");
      if (!existsSync(featuresPath)) continue;
      const imported = await import(pathToFileURL(featuresPath).href) as { features?: unknown };
      if (Array.isArray(imported.features)) {
        lists.set(entry.name, imported.features as readonly Feature[]);
      }
    }
  }

  const indexPath = join(modulesDir, "index.ts");
  const loaded = new Set<string>(
    existsSync(indexPath)
      ? [...readFileSync(indexPath, "utf8").matchAll(/\bimport\(\s*"\.\/([a-z-]+)\//g)].map(m => m[1]!)
      : [],
  );

  const oldDir = join(root, "docs", "human", "en-US", "orbit-collab");
  const old = existsSync(oldDir)
    ? readdirSync(oldDir).filter(f => f.endsWith(".md")).map(f => f.slice(0, -3)).sort()
    : [];

  const guideFiles = existsSync(guideDir)
    ? readdirSync(guideDir)
      .filter(f => f.endsWith(".md"))
      .sort()
      .map(f => `docs/guide/${f}`)
    : [];

  const written = new Set<string>();
  const guideSet = new Set(guideFiles);
  for (const file of guideFiles) {
    if (isChinese(file)) continue;
    const id = file.slice("docs/guide/".length, -".md".length);
    if (guideSet.has(`docs/guide/${id}.zh-CN.md`)) written.add(id);
  }

  const { labels, needsByModule } = collectInterfaceLabels(join(orbitDir, "src"));

  return {
    book,
    lineOf,
    modules,
    words,
    lists,
    loaded,
    old,
    guideFiles,
    written,
    labels,
    needsByModule,
  };
}

function loadGitBase(root: string) {
  const base = findPullRequestBase(root);
  if (!base) return null;
  const messages = gitFind(root, ["log", "--format=%B", `${base.commit}..HEAD`]) ?? "";
  const exempt = parseOneLanguageExemptions(messages);
  const tree = gitText(root, ["ls-tree", "-r", "--name-only", base.commit, "--", "docs"]);
  const baseFiles = new Set(tree ? tree.split(/\r?\n/).filter(Boolean) : []);
  return {
    commit: base.commit,
    label: base.label,
    exempt,
    readBaseFile: (repoRelPosix: string): string | null =>
      baseFiles.has(repoRelPosix) ? gitText(root, ["show", `${base.commit}:${repoRelPosix}`]) : null,
  };
}

async function loadOptionalReferenceChecker(): Promise<ReferenceStaleChecker | null> {
  const refPath = join(import.meta.dirname, "docs", "reference.ts");
  if (!existsSync(refPath)) return null;
  const mod = await import(pathToFileURL(refPath).href) as {
    checkReferenceStale?: ReferenceStaleChecker;
  };
  return typeof mod.checkReferenceStale === "function" ? mod.checkReferenceStale : null;
}

export async function runDocsCheck(
  root: string,
  options: {
    readonly release?: boolean;
    readonly checkGit?: boolean;
    readonly checkReference?: ReferenceStaleChecker | null;
  } = {},
): Promise<{
  readonly faults: readonly DocFault[];
  readonly notices: readonly DocNotice[];
  readonly summary: {
    readonly pages: number;
    readonly written: number;
    readonly sections: number;
    readonly owned: number;
    readonly plain: number;
  };
}> {
  const pagesPath = join(root, "docs", "guide", "pages.json");
  if (!existsSync(pagesPath)) {
    return {
      faults: [{
        file: "docs/guide/pages.json",
        line: 1,
        message: "missing guide manifest",
        fix: "add docs/guide/pages.json",
      }],
      notices: [],
      summary: { pages: 0, written: 0, sections: 0, owned: 0, plain: 0 },
    };
  }
  const ctx = await loadRepoDocsContext(root);
  const pagesRes = checkPages({
    book: ctx.book,
    modules: ctx.modules,
    lists: ctx.lists,
    words: ctx.words,
    old: ctx.old,
    loaded: ctx.loaded,
    written: ctx.written,
    release: Boolean(options.release),
    file: "docs/guide/pages.json",
    lineOf: ctx.lineOf,
  });

  const base = options.checkGit === false ? null : loadGitBase(root);
  const readRepoFile = (rel: string) => readFileSync(join(root, ...rel.split("/")), "utf8");

  const guideRes = checkGuide({
    rootDir: root,
    book: ctx.book,
    guideFiles: ctx.guideFiles,
    readFile: readRepoFile,
    words: ctx.words,
    labels: ctx.labels,
    needsByModule: ctx.needsByModule,
    base,
    checkGitWalked: options.checkGit !== false,
  });

  const entryFaults = checkEntries(root, ctx.book, ctx.written, ctx.words, { base });
  const valueFaults = checkGuideValues(ctx.guideFiles, readRepoFile, loadSettingDefaults(root));

  const refChecker = options.checkReference !== undefined
    ? options.checkReference
    : await loadOptionalReferenceChecker();
  const refFaults = refChecker ? await refChecker(root) : [];

  return {
    faults: [...pagesRes.faults, ...guideRes.faults, ...entryFaults, ...valueFaults, ...refFaults],
    notices: [...pagesRes.warnings, ...guideRes.notices],
    summary: {
      pages: ctx.book.pages.length,
      written: ctx.written.size,
      sections: pagesRes.sections.size,
      owned: pagesRes.counted.owned,
      plain: pagesRes.counted.plain,
    },
  };
}

function runLegacyRuleDocs(root: string): number {
  const legacyDir = join(root, "Obsidian", "orbit-collab-core", "test");
  if (!existsSync(legacyDir)) return 0;
  const files = readdirSync(legacyDir)
    .filter(name => /^rule-docs-.*\.test\.mjs$/.test(name))
    .sort()
    .map(name => join("Obsidian", "orbit-collab-core", "test", name).split(sep).join("/"));
  if (!files.length) return 0;
  const result = spawnSync(process.execPath, ["--test", "--test-concurrency=2", ...files], {
    cwd: root,
    stdio: "inherit",
  });
  if (result.error) {
    console.error(result.error.message);
    return 2;
  }
  return result.status ?? 1;
}

function formatFault(fault: DocFault): string {
  return `${fault.file}:${fault.line}  ${fault.message} — ${fault.fix}`;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      check: { type: "boolean", default: false },
      release: { type: "boolean", default: false },
      "only-guide": { type: "boolean", default: false },
      sheet: { type: "boolean", default: false },
      open: { type: "boolean", default: false },
      handout: { type: "string" },
      out: { type: "string" },
      root: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help) {
    console.log(`Usage:
  node Obsidian/orbit/scripts/docs.ts                                  update docs/README*.md, docs/team*.md, docs/maintainers*.md
  node Obsidian/orbit/scripts/docs/reference.ts                        generate docs/reference/*.md and *.zh-CN.md from declarations
  node Obsidian/orbit/scripts/docs.ts --check [--release] [--only-guide] check guide pages, reference pages, pages.json, entry pages and legacy rule-docs
  node Obsidian/orbit/scripts/docs.ts --sheet PAGE...                  print writer sheet(s) from docs/guide/pages.json
  node Obsidian/orbit/scripts/docs.ts --open                           list open and ready pages
  node Obsidian/orbit/scripts/docs.ts --handout SPEC.json --out DIR    generate preview first-steps.md and first-steps.zh-CN.md`);
    return;
  }

  const root = values.root ? resolve(values.root) : rootDir;

  if (values.handout) {
    const spec = JSON.parse(readFileSync(resolve(values.handout), "utf8")) as PreviewHandoutSpec;
    const startEn = readFileSync(join(root, "docs", "guide", "start.md"), "utf8");
    const startZh = readFileSync(join(root, "docs", "guide", "start.zh-CN.md"), "utf8");
    const out = generatePreviewHandout({ startEn, startZh, spec });
    const outDir = resolve(values.out ?? ".");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "first-steps.md"), out.en, "utf8");
    writeFileSync(join(outDir, "first-steps.zh-CN.md"), out.zh, "utf8");
    console.log(`handout: wrote first-steps.md and first-steps.zh-CN.md to ${outDir}`);
    return;
  }

  if (values.sheet) {
    if (!positionals.length) {
      console.error("docs: pass one or more page IDs with --sheet");
      process.exitCode = 1;
      return;
    }
    const ctx = await loadRepoDocsContext(root);
    const { features } = checkPages({
      book: ctx.book,
      modules: ctx.modules,
      lists: ctx.lists,
      words: ctx.words,
      old: ctx.old,
      loaded: ctx.loaded,
      written: ctx.written,
    });
    for (const id of positionals) {
      const page = ctx.book.pages.find(p => p.id === id);
      if (!page) {
        console.error(`docs: no page "${id}" in docs/guide/pages.json`);
        process.exitCode = 1;
        continue;
      }
      console.log(renderSheet(page, ctx.book, { features, loaded: ctx.loaded, open: new Set<string>() }) + "\n");
    }
    return;
  }

  if (values.open) {
    const ctx = await loadRepoDocsContext(root);
    const waits = (from: readonly string[]) => from.filter(m => !ctx.loaded.has(m));
    const rows = ctx.book.pages.map(p => ({
      id: p.id,
      written: ctx.written.has(p.id),
      now: p.sections.filter(s => !waits(s.from).length).length,
      all: p.sections.length,
      waits: [...new Set(p.sections.flatMap(s => waits(s.from)))],
    }));
    console.log(`Written (${rows.filter(r => r.written).length}): ${rows.filter(r => r.written).map(r => r.id).join(", ") || "none"}`);
    console.log(`Whole pages ready: ${rows.filter(r => !r.written && r.now === r.all).map(r => r.id).join(", ") || "none"}`);
    console.log(`In part: ${rows.filter(r => !r.written && r.now > 0 && r.now < r.all).map(r => `${r.id} (${r.now}/${r.all}, waits for ${r.waits.join(", ")})`).join("; ") || "none"}`);
    console.log(`Waiting: ${rows.filter(r => !r.written && r.now === 0).map(r => `${r.id} (${r.waits.join(", ")})`).join("; ") || "none"}`);
    return;
  }

  if (values.check) {
    const started = performance.now();
    const res = await runDocsCheck(root, { release: values.release });
    const ms = Math.round(performance.now() - started);

    if (res.notices.length) {
      console.log(`docs notices (${res.notices.length}):`);
      for (const notice of res.notices) {
        console.log(`  notice  ${notice.file}:${notice.line}  ${notice.message}`);
      }
    }

    if (res.faults.length) {
      console.error(`docs: ${res.faults.length} fault(s) in ${ms} ms`);
      for (const fault of res.faults) console.error(`  ${formatFault(fault)}`);
      process.exitCode = 1;
    } else {
      console.log(
        `docs: ${res.summary.written}/${res.summary.pages} guide pages, ${res.summary.sections} sections, ${res.summary.owned} owned + ${res.summary.plain} plain main features — ok (${ms} ms)`,
      );
    }

    if (!values["only-guide"]) {
      const legacyCode = runLegacyRuleDocs(root);
      if (legacyCode !== 0) process.exitCode = legacyCode;
    }
    return;
  }

  const ctx = await loadRepoDocsContext(root);
  const changed = [...syncEntries(root, ctx.book, ctx.written), ...syncGuideValues(root, ctx.guideFiles)];
  if (changed.length) console.log(`docs: updated ${changed.join(", ")}`);
  else console.log("docs: generated pages already up to date");
}

if (isEntryPoint()) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  });
}

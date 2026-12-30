import { posix } from "node:path";

import { APPROVED_LICENSES } from "../Obsidian/orbit/scripts/licenses.ts";

export { APPROVED_LICENSES };
export { PACKAGE_TEST_PATTERN } from "../Obsidian/orbit/scripts/test-files.ts";
export const PACKAGE_TEST_GROUPS = ["kernel", "modules", "ui-1", "ui-2", "ui-3", "rest"];
const uiPageGroups = new Map([
  ["test/ui/page-actions.test.ts", "ui-1"],
  ["test/ui/page-parts.test.ts", "ui-2"]
]);
const uiGroups = new Set(["ui-1", "ui-2", "ui-3"]);
const uiProofTest = /^test\/ui\/proofs\/([^/]+)\.test\.[cm]?[jt]s$/;
const uiPageTest = /^test\/ui\/(?:page-[^/]+|proofs\/[^/]+)\.test\.[cm]?[jt]s$/;
const testFile = /\.test\.[cm]?[jt]s$/;
const codeFile = /\.[cm]?[jt]s$/;
const infra = /^(?:scripts\/|\.github\/|\.githooks\/|\.[^/]+$)/;
const docs = /(?:\.md$|^docs\/|^\.github\/(?:ISSUE_TEMPLATE\/|pull_request_template))/;
const legacySuite = /\/test\/run-suites\.mjs$/;
const selection = /\/(?:run-suites|impact|record-inputs|helpers\/affected)\.mjs$/;
const budget = /\/(?:bundle-architecture|startup-budget|rule-core-boundaries|rule-import-cycles|rule-unbound-names)\.test\.mjs$/;
const fullTestTrigger = /^(?:(?:Obsidian\/orbit\/)?scripts\/|(?:Obsidian\/orbit\/)?package\.json$|package-lock\.json$|(?:.+\/)?tsconfig[^/]*\.json$)/;
const importFrom = /(?:^|[^\w$.])(?:import|export)\s+(?:type\s+)?(?:(?:\*\s+as\s+[\w$]+|[\w$]+|\{[^}]*\})(?:\s*,\s*(?:\*\s+as\s+[\w$]+|[\w$]+|\{[^}]*\}))?\s+from\s+|\*\s+from\s+)?["'](\.[^"']+)["']/gm;
const importCall = /(?:^|[^\w$.])(?:import|require(?:\.resolve)?)\s*\(\s*["'](\.[^"']+)["']\s*\)/gm;
const importUrl = /\bnew\s+URL\s*\(\s*["'](\.[^"']+)["']\s*,\s*import\.meta\.url\s*\)/gm;
const extensions = [".js", ".cjs", ".mjs", ".ts", ".cts", ".mts", ".json"];
const indexes = ["/index.js", "/index.cjs", "/index.mjs", "/index.ts"];

export function packageTestGroupOf(file) {
  const parts = file.split("/");
  if (parts[0] !== "test") throw new Error(`Expected path under test/: ${file}`);
  const folder = parts.length > 2 ? parts[1] : null;
  if (folder === "kernel" || folder === "modules") return folder;
  if (folder === "ui") {
    const proof = uiProofTest.exec(file);
    if (proof) {
      const first = proof[1][0]?.toLowerCase() ?? "";
      return first <= "g" ? "ui-1" : first <= "p" ? "ui-2" : "ui-3";
    }
    return uiPageGroups.get(file) ?? "ui-3";
  }
  return "rest";
}

export function partitionPackageTests(files) {
  const groups = Object.fromEntries(PACKAGE_TEST_GROUPS.map(name => [name, []]));
  for (const file of [...new Set(files)].sort()) {
    groups[packageTestGroupOf(file)].push(file);
  }
  return groups;
}

export function partitionLegacyTests(tests, maxPerShard = 40) {
  if (!Number.isSafeInteger(maxPerShard) || maxPerShard < 1) throw new RangeError("maxPerShard must be a positive integer");
  const files = [...new Set(tests)].sort();
  const shards = Array.from({ length: Math.ceil(files.length / maxPerShard) }, () => []);
  // Adjacent files share a suite; stripe each suite across runners, not into one batch.
  files.forEach((file, index) => shards[index % shards.length].push(file));
  return shards;
}

export function hostedTestGroups(files, fullTests = false) {
  if (fullTests) return [...PACKAGE_TEST_GROUPS];
  const unique = [...new Set(files)].sort();
  if (!unique.length) return [];
  const groups = partitionPackageTests(unique);
  const active = PACKAGE_TEST_GROUPS.filter(name => groups[name].length > 0);
  const uiPageCount = unique.filter(file => uiPageTest.test(file)).length;
  const hasUiGroup = active.some(name => uiGroups.has(name));
  if (uiPageCount > 1 || (hasUiGroup && active.length > 1)) return active;
  return [];
}

export function checkLicenses(manifests, lock) {
  const packages = lock?.packages ?? {};
  for (const [name, manifest] of manifests) {
    if (manifest.name && manifest.license !== "MIT") throw new Error(`Check license of ${name}`);
    const dependencies = { ...manifest.dependencies, ...manifest.devDependencies, ...manifest.optionalDependencies };
    for (const dependency of Object.keys(dependencies)) {
      if (!packages["node_modules/" + dependency]) throw new Error(`No npm lock entry for ${dependency} in ${name}`);
    }
  }
  for (const [name, entry] of Object.entries(packages)) {
    if (!name) continue;
    if (entry.link || !name.startsWith("node_modules/")) throw new Error(`Unexpected local dependency: ${name}`);
    if (!APPROVED_LICENSES.has(entry.license)) throw new Error(`Review license: ${name} (${entry.license ?? "missing"})`);
  }
}

function resolveSpecifier(from, specifier, known) {
  const clean = specifier.split(/[?#]/)[0];
  const trailing = clean.endsWith("/");
  const base = posix.normalize(posix.join(posix.dirname(from), clean));
  if (trailing) return base.endsWith("/") ? base : base + "/";
  if (known.has(base)) return base;
  for (const ext of extensions) if (known.has(base + ext)) return base + ext;
  for (const idx of indexes) if (known.has(base + idx)) return base + idx;
  return base;
}

function specifiers(text) {
  const found = new Set();
  for (const pattern of [importFrom, importCall, importUrl]) {
    for (const match of text.matchAll(pattern)) found.add(match[1]);
  }
  return found;
}

function createImportFinder(files, changed, tests, reads) {
  let callers = null;
  let directories = null;
  const fileSet = new Set(files);
  const testSet = new Set(tests);
  const build = () => {
    callers = new Map();
    const known = new Set([...files, ...changed]);
    const visited = new Set(tests);
    const queue = [...tests];
    for (let i = 0; i < queue.length; i++) {
      const file = queue[i];
      if (!codeFile.test(file) || !fileSet.has(file)) continue;
      for (const spec of specifiers(reads(file))) {
        const target = resolveSpecifier(file, spec, known);
        if (!callers.has(target)) callers.set(target, new Set());
        callers.get(target).add(file);
        if (!visited.has(target) && codeFile.test(target) && fileSet.has(target)) {
          visited.add(target);
          queue.push(target);
        }
      }
    }
    directories = [...callers.keys()].filter(target => target.endsWith("/"));
  };
  return targets => {
    if (!callers) build();
    const reached = new Set();
    for (const target of targets) {
      reached.add(target);
      for (const dir of directories) if (target.startsWith(dir)) reached.add(dir);
    }
    for (const file of reached) {
      for (const caller of callers.get(file) ?? []) reached.add(caller);
    }
    return [...reached].filter(file => testSet.has(file)).sort();
  };
}

export function plan(files, changed, reads = () => "", { baseline = false, hostedRound = false } = {}) {
  const fileSet = new Set(files);
  const root = fileSet.has("package.json");
  const runner = files.find(file => legacySuite.test(file));
  const oldRoot = runner?.slice(0, runner.indexOf("/") + 1);
  const runnerTestDir = runner?.slice(0, runner.lastIndexOf("/") + 1);
  const isInstaller = (file, dir = oldRoot ?? "Obsidian/") => file.startsWith(dir) &&
    /^(?:install\.sh$|installer\/|orbit(?:-collab-core|-personal)?\/install\.mjs$|orbit-core\/build\/install-lib\.mjs$)/.test(file.slice(dir.length));
  const oldBuild = runner ? runner.replace(/test\/run-suites\.mjs$/, "build.mjs") : null;
  const separateEditions = oldRoot
    ? files.filter(file => file.startsWith(oldRoot) && file.endsWith("/build.mjs") && file !== oldBuild)
      .map(file => file.slice(0, file.lastIndexOf("/") + 1))
    : [];
  const tsRoots = files.filter(file => file.endsWith("/tsconfig.json")).map(file => file.slice(0, file.lastIndexOf("/") + 1));
  const unified = file => root && tsRoots.some(dir => file.startsWith(dir));
  const tests = files.filter(file => testFile.test(file) && !unified(file));
  const selected = new Set(baseline ? tests : changed.filter(file => tests.includes(file)));
  const reasons = [];
  const select = (reason, match) => {
    const found = tests.filter(file => match(file));
    if (!found.length) throw new Error(`No checks for ${reason}`);
    reasons.push(`${reason}: ${found.length}`);
    for (const file of found) selected.add(file);
  };
  const importers = createImportFinder(files, changed, tests, reads);
  const policy = changed.some(file => infra.test(file));
  const documents = changed.some(file => docs.test(file));
  const self = baseline || changed.some(file => /^scripts\/ci(?:-plan)?\.mjs$|^\.github\/workflows\/verify\.yml$/.test(file));
  const unifiedControl = file =>
    fullTestTrigger.test(file) || tsRoots.some(dir => file.startsWith(dir + "scripts/") || file === dir + "package.json");
  const fullTests = root && (baseline || changed.some(unifiedControl));
  const product = changed.filter(file => !docs.test(file) && !infra.test(file) && file !== "LICENSE");
  if (policy) select("repository automation", file => file.startsWith("scripts/"));
  const checkDocs = documents || self || product.length > 0;
  if (!root && runner && checkDocs) select("active documentation", file => file.includes("/rule-docs-"));
  const areaOf = file => file.split("/").slice(0, 2).join("/");
  const legacy = oldRoot ? product.filter(file => file.startsWith(oldRoot) && !unified(file)) : [];
  if (!root) {
    for (const file of product.filter(file => !legacy.includes(file) && !selected.has(file))) {
      const found = importers([file]);
      if (!found.length && fileSet.has(file)) throw new Error(`No checks for ${file}`);
      if (found.length) {
        reasons.push(`${file}: ${found.length}`);
        for (const test of found) selected.add(test);
      }
    }
  }
  const installerEdit = product.some(file => isInstaller(file) && fileSet.has(file));
  if (runner && (self || legacy.length || installerEdit)) {
    select("existing boundaries, names and byte budgets", file => budget.test(file));
    if (legacy.some(file => selection.test(file))) {
      select("discovery and impact recording", file => /\/run-(?:suites|impact)\.test\.mjs$/.test(file));
    }
    const source = legacy.filter(file => !selected.has(file) && !selection.test(file) && !/\/(?:main\.js|styles\.css)$/.test(file));
    if (source.length) {
      const imported = importers(source).filter(file =>
        !separateEditions.some(dir => file.startsWith(dir) && !source.some(changedFile => changedFile.startsWith(dir)))
      );
      if (imported.length) {
        reasons.push(`static imports: ${imported.length}`);
        for (const file of imported) selected.add(file);
      }
    }
    const existingSource = source.filter(file => fileSet.has(file));
    if (installerEdit) {
      select("installer and release", file =>
        file.startsWith(runnerTestDir + "installer") ||
        file === runnerTestDir + "rule-installers.test.mjs" ||
        file.startsWith(oldRoot + "orbit-core/test/install-lib") ||
        /^scripts\/release-(?:draft|policy)\.test\.mjs$/.test(file)
      );
    }
    const areas = new Set(existingSource.filter(file => !isInstaller(file)).map(areaOf));
    for (const area of areas) select(area, file => file.startsWith(area + "/test/"));
  }
  const isRegistryFile = file => !docs.test(file) && tsRoots.some(dir =>
    file.startsWith(dir + "registry/") ||
    file.startsWith(dir + "src/contracts/") ||
    file === dir + "src/kernel/own.ts" ||
    file.startsWith(dir + "test/registry/") ||
    (file.startsWith(dir + "src/modules/") && file.endsWith("/features.ts"))
  );
  const isWindowsFile = file => !docs.test(file) && (
    file === ".gitattributes" ||
    file === ".github/workflows/verify.yml" ||
    file === ".github/workflows/next-daily.yml" ||
    file.startsWith("scripts/") ||
    isInstaller(file) || isInstaller(file, "Obsidian/") ||
    tsRoots.some(dir =>
      file.startsWith(dir + "src/platform/") ||
      file.startsWith(dir + "test/platform/")
    )
  );
  const scripts = root && (hostedRound || self || fullTests || product.length > 0);
  const docsEnabled = root && (hostedRound || checkDocs);
  const readers = scripts || (root && documents);
  const registry = scripts || docsEnabled;
  const registryTests = root && !fullTests && changed.some(isRegistryFile);
  const windowsChecks = root && changed.some(isWindowsFile);
  return {
    scripts, docs: docsEnabled, readers, registry, registryTests, fullTests, windowsChecks,
    oldBuild: runner && (self || legacy.length > 0) ? oldBuild : null,
    tests: [...selected].sort(), reasons
  };
}

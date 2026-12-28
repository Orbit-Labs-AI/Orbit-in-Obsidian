const approved = new Set(["MIT", "ISC", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "CC0-1.0", "BlueOak-1.0.0", "Unlicense"]);
const testFile = /\.test\.[cm]?[jt]s$/;
const infra = /^(?:scripts\/|\.github\/|\.githooks\/|\.[^/]+$)/;
const docs = /(?:\.md$|^docs\/|^\.github\/(?:ISSUE_TEMPLATE\/|pull_request_template))/;
const legacySuite = /\/test\/run-suites\.mjs$/;
const selection = /\/(?:run-suites|impact|record-inputs|helpers\/affected)\.mjs$/;
const budget = /\/(?:bundle-architecture|startup-budget|rule-core-boundaries|rule-import-cycles|rule-unbound-names)\.test\.mjs$/;
const fullTestTrigger = /^(?:(?:Obsidian\/orbit\/)?scripts\/|(?:Obsidian\/orbit\/)?package\.json$|package-lock\.json$|(?:.+\/)?tsconfig[^/]*\.json$)/;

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
    if (!approved.has(entry.license)) throw new Error(`Review license: ${name} (${entry.license ?? "missing"})`);
  }
}

export function plan(files, changed, reads = () => "") {
  const root = files.includes("package.json");
  const runner = files.find(file => legacySuite.test(file));
  const oldRoot = runner?.slice(0, runner.indexOf("/") + 1);
  const tsRoots = files.filter(file => file.endsWith("/tsconfig.json")).map(file => file.slice(0, file.lastIndexOf("/") + 1));
  const unified = file => root && tsRoots.some(dir => file.startsWith(dir));
  const tests = files.filter(file => testFile.test(file) && !unified(file));
  const selected = new Set(changed.filter(file => tests.includes(file)));
  const reasons = [];
  const select = (reason, match) => {
    const found = tests.filter(file => match(file));
    if (!found.length) throw new Error(`No checks for ${reason}`);
    reasons.push(`${reason}: ${found.length}`);
    for (const file of found) selected.add(file);
  };
  const policy = changed.some(file => infra.test(file));
  const documents = changed.some(file => docs.test(file));
  const self = changed.some(file => /^scripts\/ci(?:-plan)?\.mjs$|^\.github\/workflows\/verify\.yml$/.test(file));
  const unifiedControl = file =>
    fullTestTrigger.test(file) || tsRoots.some(dir => file.startsWith(dir + "scripts/") || file === dir + "package.json");
  const fullTests = root && changed.some(unifiedControl);
  const product = changed.filter(file => !docs.test(file) && !infra.test(file) && file !== "LICENSE");
  if (policy) select("repository automation", file => file.startsWith("scripts/"));
  const checkDocs = documents || self || product.length > 0;
  if (!root && runner && checkDocs) select("active documentation", file => file.includes("/rule-docs-"));
  const areaOf = file => file.split("/").slice(0, 2).join("/");
  const legacy = product.filter(file => file.startsWith(oldRoot) && !unified(file));
  if (!root) {
    for (const file of product.filter(file => !legacy?.includes(file) && !selected.has(file))) {
      const directory = file.slice(0, file.lastIndexOf("/"));
      select(file, test => directory && reads(test).includes(directory));
    }
  }
  if (runner && (self || legacy.length)) {
    select("existing boundaries, names and byte budgets", file => budget.test(file));
    if (legacy.some(file => selection.test(file))) {
      select("discovery and impact recording", file => /\/run-(?:suites|impact)\.test\.mjs$/.test(file));
    }
    const source = legacy.filter(file => !selected.has(file) && !selection.test(file) && !/\/(?:main\.js|styles\.css)$/.test(file));
    const areas = new Set(source.map(areaOf));
    for (const area of areas) select(area, file => file.startsWith(area + "/test/"));
  }
  return {
    scripts: root && (self || fullTests || product.length > 0), docs: root && checkDocs, fullTests,
    oldBuild: runner && (self || legacy.length > 0) ? runner.replace(/test\/run-suites\.mjs$/, "build.mjs") : null,
    tests: [...selected].sort(), reasons
  };
}

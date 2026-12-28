const approved = new Set(["MIT", "ISC", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "CC0-1.0", "BlueOak-1.0.0", "Unlicense"]);
const testFile = /\.test\.[cm]?js$/;
const infra = /^(?:scripts\/|\.github\/|\.githooks\/|\.[^/]+$)/;
const docs = /(?:\.md$|^docs\/|^\.github\/(?:ISSUE_TEMPLATE\/|pull_request_template))/;
const legacySuite = /\/test\/run-suites\.mjs$/;
const budget = /\/(?:bundle-architecture|startup-budget|rule-core-boundaries|rule-import-cycles|rule-unbound-names)\.test\.mjs$/;

export function checkLicenses(manifests, lock) {
  const packages = lock?.packages ?? {};
  for (const [name, manifest] of manifests) {
    if (!manifest.private && manifest.license !== "MIT") throw new Error(`Check license of ${name}`);
    const dependencies = { ...manifest.dependencies, ...manifest.devDependencies, ...manifest.optionalDependencies };
    for (const dependency of Object.keys(dependencies)) {
      if (!packages["node_modules/" + dependency]) throw new Error(`No npm lock entry for ${dependency} in ${name}`);
    }
  }
  for (const [name, entry] of Object.entries(packages)) {
    if (!name || entry.link || !name.includes("node_modules/")) continue;
    if (!approved.has(entry.license)) throw new Error(`Review license: ${name} (${entry.license ?? "missing"})`);
  }
}

export function plan(files, changed, reads = () => "") {
  const root = files.includes("package.json");
  const runner = files.find(file => legacySuite.test(file));
  const oldRoot = runner?.slice(0, runner.indexOf("/") + 1);
  const tests = files.filter(file => testFile.test(file));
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
  const product = changed.filter(file => !docs.test(file) && !infra.test(file) && file !== "LICENSE");
  if (policy) select("repository automation", file => file.startsWith("scripts/"));
  if (runner && (documents || self || product.length)) select("active documentation", file => file.includes("/rule-docs-"));
  const legacy = runner && product.filter(file => file.startsWith(oldRoot));
  if (!root) {
    for (const file of product.filter(file => !legacy?.includes(file) && !selected.has(file))) {
      const directory = file.slice(0, file.lastIndexOf("/"));
      select(file, test => directory && reads(test).includes(directory));
    }
  }
  if (runner && (self || legacy.length)) {
    select("existing boundaries, names and byte budgets", file => budget.test(file));
    const source = legacy.filter(file => !selected.has(file) && !/\/(?:main\.js|styles\.css)$/.test(file));
    const areas = new Set(source.map(file => file.split("/").slice(0, 2).join("/")));
    for (const area of areas) select(area, file => file.startsWith(area + "/test/"));
  }
  return {
    runner, scripts: root && (self || product.length > 0), docs: root && !runner,
    oldBuild: runner && (self || legacy.length > 0) ? runner.replace(/test\/run-suites\.mjs$/, "build.mjs") : null,
    tests: [...selected].sort(), reasons
  };
}

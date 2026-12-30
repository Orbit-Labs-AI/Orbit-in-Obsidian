import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import { fixture } from "../build/fixture.ts";
import { appCheckArgs } from "./app-parts.ts";

const KIT_FILE = "test/kit/app-parts.ts";
const ALLOWED_ARGV = new Set(["test/modules/transfer/takeover.app.check.ts"]);
const orbitDir = fileURLToPath(new URL("../..", import.meta.url));
const kitUrl = pathToFileURL(fileURLToPath(new URL("./app-parts.ts", import.meta.url))).href;
const PICTURE_VARS = ["ORBIT_APP_PICTURES", "ORBIT_GATE_OUT", "ORBIT_SHOTS", "ORBIT_SHOTS_DIR"] as const;
const cleanEnv = (extra: Record<string, string> = {}) => {
  const env: Record<string, string | undefined> = { ...process.env, ...extra };
  for (const key of PICTURE_VARS) if (!(key in extra)) delete env[key];
  return env;
};

function unwrap(node: ts.Expression): ts.Expression {
  while (ts.isAsExpression(node) || ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) node = node.expression;
  return node;
}

function propertyKey(node: ts.Node | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isIdentifier(node) || ts.isStringLiteral(node)) return node.text;
  return undefined;
}

export function inspectAppCheck(api: API, name: string, text: string): string[] {
  const found: string[] = [];
  const lease = api.createSourceFile(name, text);
  try {
    const source = lease.sourceFile;
    const topVars = new Map<string, ts.Expression>();
    for (const statement of source.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const decl of statement.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer) topVars.set(decl.name.text, decl.initializer);
      }
    }

    const kitNames = new Set<string>(["appCheckArgs"]);
    let kitImported = false;
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const resolved = posix.normalize(posix.join(posix.dirname(name), statement.moduleSpecifier.text));
      if (resolved !== KIT_FILE) continue;
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const spec of bindings.elements) {
          const imported = spec.propertyName?.text ?? spec.name.text;
          if (imported === "appCheckArgs") {
            kitNames.add(spec.name.text);
            kitImported = true;
          }
        }
      }
    }

    const argvLines: number[] = [];
    const kitCalls: ts.CallExpression[] = [];
    const partVars = new Set<string>();
    const walk = (node: ts.Node) => {
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "process" && node.name.text === "argv") {
        argvLines.push(node.getStart(source));
      }
      if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "process"
        && ts.isStringLiteral(node.argumentExpression) && node.argumentExpression.text === "argv") {
        argvLines.push(node.getStart(source));
      }
      if (ts.isCallExpression(node)) {
        const callee = unwrap(node.expression);
        if (ts.isIdentifier(callee) && kitNames.has(callee.text)) kitCalls.push(node);
      }
      if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer) {
        const init = unwrap(node.initializer);
        if (ts.isCallExpression(init) && ts.isIdentifier(unwrap(init.expression)) && kitNames.has((unwrap(init.expression) as ts.Identifier).text)) {
          for (const element of node.name.elements) {
            const propName = element.propertyName;
            const keyText = propName && (ts.isIdentifier(propName) || ts.isStringLiteral(propName)) ? propName.text : "part";
            const localName = element.name;
            if (localName && ts.isIdentifier(localName) && keyText === "part") partVars.add(localName.text);
          }
        }
      }
      node.forEachChild(child => { walk(child); return undefined; });
    };
    walk(source);

    let parts: string[] | undefined;
    const appPartsInit = topVars.get("appParts");
    if (appPartsInit !== undefined) {
      const array = ts.isAsExpression(appPartsInit) ? appPartsInit.expression : appPartsInit;
      const items = array && ts.isArrayLiteralExpression(array) ? array.elements : [];
      const names = items.map(item => ts.isStringLiteral(item) ? item.text : "");
      if (!names.length || new Set(names).size !== names.length || names.some(one => !/^[\w-]+$/.test(one))) {
        found.push(`${name}: appParts must be a literal array of distinct part names`);
      } else {
        parts = names;
      }
    }

    if (ALLOWED_ARGV.has(name)) return found;

    if (argvLines.length) found.push(`${name}: reads process.argv directly instead of appCheckArgs from test/kit/`);
    if (kitCalls.length > 1 || (appPartsInit !== undefined && kitCalls.length !== 1) || (kitCalls.length > 0 && !kitImported)) {
      found.push(`${name}: must import appCheckArgs from test/kit/app-parts.ts and call it at most once, and once when appParts is declared (imported=${kitImported}, calls=${kitCalls.length})`);
    } else if (kitCalls.length === 1) {
      const call = kitCalls[0]!;
      const args = call.arguments;
      if (appPartsInit !== undefined) {
        if (args.length !== 1 || !ts.isIdentifier(args[0]!) || args[0]!.text !== "appParts") {
          found.push(`${name}: appCheckArgs must be given the declared appParts literal array`);
        }
      } else if (args.length !== 0) {
        found.push(`${name}: a check without appParts must call appCheckArgs() with no scenario list`);
      }
    }

    if (parts) {
      const declared = new Set(parts);
      const checkLiteral = (value: string, what: string) => {
        if (!declared.has(value)) found.push(`${name}: ${what} uses scenario "${value}" that appParts does not declare`);
      };
      const isPartRef = (expr: ts.Expression | undefined): boolean => {
        if (!expr) return false;
        const inner = unwrap(expr);
        return ts.isIdentifier(inner) && partVars.has(inner.text);
      };
      const checkMapKeys = (obj: ts.ObjectLiteralExpression) => {
        for (const prop of obj.properties) {
          if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
            const key = propertyKey(prop.name);
            if (key !== undefined) checkLiteral(key, "dispatch table for part");
          }
        }
      };
      const inspect = (node: ts.Node) => {
        if (ts.isBinaryExpression(node)) {
          const op = node.operatorToken.kind;
          if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken
            || op === ts.SyntaxKind.EqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) {
            const left = unwrap(node.left), right = unwrap(node.right);
            if (isPartRef(left) && ts.isStringLiteral(right)) checkLiteral(right.text, "comparison of part");
            if (isPartRef(right) && ts.isStringLiteral(left)) checkLiteral(left.text, "comparison of part");
          }
        }
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "includes"
          && node.arguments.length === 1 && isPartRef(node.arguments[0]!)) {
          const list = unwrap(node.expression.expression);
          if (ts.isArrayLiteralExpression(list)) {
            for (const item of list.elements) {
              const value = unwrap(item);
              if (ts.isStringLiteral(value)) checkLiteral(value.text, "includes list for part");
            }
          }
        }
        if (ts.isSwitchStatement(node) && isPartRef(node.expression)) {
          for (const clause of node.caseBlock.clauses) {
            if (ts.isCaseClause(clause) && ts.isStringLiteral(clause.expression)) checkLiteral(clause.expression.text, "switch case on part");
          }
        }
        if (ts.isElementAccessExpression(node) && isPartRef(node.argumentExpression)) {
          const target = unwrap(node.expression);
          if (ts.isObjectLiteralExpression(target)) checkMapKeys(target);
          else if (ts.isIdentifier(target)) {
            const init = topVars.get(target.text);
            const obj = init && unwrap(init);
            if (obj && ts.isObjectLiteralExpression(obj)) checkMapKeys(obj);
          }
        }
        node.forEachChild(child => { inspect(child); return undefined; });
      };
      inspect(source);
    }

    const lines = text.split(/\r?\n/);
    const usageLines = lines.filter(line => line.startsWith("//") && line.includes("node ") && line.includes(".app.check.ts"));
    const expectedTail = parts ? `[${parts.join("|")}] [folder for pictures]` : "[folder for pictures]";
    if (!usageLines.length && parts) found.push(`${name}: missing usage comment at the top with node ...app.check.ts`);
    for (const line of usageLines) {
      const tail = line.slice(line.indexOf(".app.check.ts") + ".app.check.ts".length).trim();
      if (tail !== expectedTail) found.push(`${name}: usage line tail "${tail}" differs from code "${expectedTail}"`);
    }
    return found;
  } finally {
    lease.dispose();
  }
}

test("appCheckArgs puts the scenario first, then the picture folder, and falls back to the environment", () => {
  const parts = ["en", "zh"] as const;
  assert.deepEqual(appCheckArgs(parts, { argv: [], env: {} }), { part: "en", shots: undefined });
  assert.deepEqual(appCheckArgs(parts, { argv: ["zh"], env: {} }), { part: "zh", shots: undefined });
  assert.deepEqual(appCheckArgs(parts, { argv: ["zh", "/cli/pics"], env: { ORBIT_APP_PICTURES: "/env/pics" } }), { part: "zh", shots: "/cli/pics" });
  assert.deepEqual(appCheckArgs(parts, { argv: [], env: { ORBIT_APP_PICTURES: "/app/pics", ORBIT_GATE_OUT: "/gate/pics" } }), { part: "en", shots: "/app/pics" });
  assert.deepEqual(appCheckArgs(parts, { argv: [], env: { ORBIT_GATE_OUT: "/gate/pics", ORBIT_SHOTS: "/shots" } }), { part: "en", shots: "/gate/pics" });
  assert.deepEqual(appCheckArgs(parts, { argv: [], env: { ORBIT_SHOTS: "/shots", ORBIT_SHOTS_DIR: "/shots-dir" } }), { part: "en", shots: "/shots" });
  assert.deepEqual(appCheckArgs(parts, { argv: [], env: { ORBIT_SHOTS_DIR: "/shots-dir" } }), { part: "en", shots: "/shots-dir" });
  assert.deepEqual(appCheckArgs(undefined, { argv: [], env: { ORBIT_APP_PICTURES: "/env/pics" } }), { part: undefined, shots: "/env/pics" });
  assert.deepEqual(appCheckArgs(undefined, { argv: ["/cli/pics"], env: { ORBIT_APP_PICTURES: "/env/pics" } }), { part: undefined, shots: "/cli/pics" });
});

test("appCheckArgs refuses an unknown scenario with the list of known ones, extra arguments, and ends a real process", t => {
  const parts = ["en", "zh", "team"] as const;
  assert.throws(() => appCheckArgs(parts, { argv: ["bogus"], env: {} }), /Unknown scenario "bogus"\. Known scenarios: en, zh, team/);
  assert.throws(() => appCheckArgs(parts, { argv: ["en", "/pics", "extra"], env: {} }), /Unexpected arguments after folder for pictures: extra/);
  assert.throws(() => appCheckArgs(undefined, { argv: ["/pics", "extra"], env: {} }), /Unexpected arguments after folder for pictures: extra/);

  const script = `import { appCheckArgs } from ${JSON.stringify(kitUrl)};
const { part, shots } = appCheckArgs(["en", "zh"] as const);
console.log(JSON.stringify({ part, shots }));`;
  const dir = fixture(t, { "check.ts": script });
  const run = (argv: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, [dir + "/check.ts", ...argv], {
    encoding: "utf8", env: cleanEnv(env), timeout: 20_000,
  });

  const good = run(["zh", "/cli/pics"], { ORBIT_APP_PICTURES: "/env/pics" });
  assert.equal(good.status, 0, good.stderr);
  assert.deepEqual(JSON.parse(good.stdout.trim()), { part: "zh", shots: "/cli/pics" });

  const fromEnv = run([], { ORBIT_APP_PICTURES: "/env/pics" });
  assert.equal(fromEnv.status, 0, fromEnv.stderr);
  assert.deepEqual(JSON.parse(fromEnv.stdout.trim()), { part: "en", shots: "/env/pics" });

  const bad = run(["hidden-one"]);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /Unknown scenario "hidden-one"/);
  assert.match(bad.stderr, /Known scenarios: en, zh/);
});

test("the rule itself flags direct argv reads, undeclared scenarios, undeclared lists and wrong usage lines", () => {
  const api = new API();
  const base = "import { appCheckArgs } from \"../../kit/app-parts.ts\";\n";
  try {
    const direct = inspectAppCheck(api, "test/modules/x/a.app.check.ts", base + "const [shots] = process.argv.slice(2);\n");
    assert.ok(direct.some(one => one.includes("process.argv")), JSON.stringify(direct));

    const undeclared = inspectAppCheck(api, "test/modules/x/a.app.check.ts",
      "// x: node test/modules/x/a.app.check.ts [en|zh] [folder for pictures]\n" + base
      + 'export const appParts = ["en", "zh"] as const;\nconst { part } = appCheckArgs(appParts);\nif (part === "fr") console.log("fr");\n');
    assert.ok(undeclared.some(one => one.includes('uses scenario "fr"')), JSON.stringify(undeclared));

    const mapKey = inspectAppCheck(api, "test/modules/x/a.app.check.ts",
      "// x: node test/modules/x/a.app.check.ts [en|zh] [folder for pictures]\n" + base
      + 'export const appParts = ["en", "zh"] as const;\nconst { part } = appCheckArgs(appParts);\nconst steps = { en: 1, hidden: 2 }[part];\n');
    assert.ok(mapKey.some(one => one.includes('uses scenario "hidden"')), JSON.stringify(mapKey));

    const inline = inspectAppCheck(api, "test/modules/x/a.app.check.ts",
      base + 'const { part } = appCheckArgs(["secret"]);\n');
    assert.ok(inline.some(one => one.includes("without appParts")), JSON.stringify(inline));

    const badUsage = inspectAppCheck(api, "test/modules/x/a.app.check.ts",
      "// x: node test/modules/x/a.app.check.ts [folder for pictures] [en|zh]\n" + base
      + 'export const appParts = ["en", "zh"] as const;\nconst { part } = appCheckArgs(appParts);\nif (part === "zh") console.log(1);\n');
    assert.ok(badUsage.some(one => one.includes("usage line tail")), JSON.stringify(badUsage));

    const clean = inspectAppCheck(api, "test/modules/x/a.app.check.ts",
      "// x: node test/modules/x/a.app.check.ts [en|zh] [folder for pictures]\n" + base
      + 'export const appParts = ["en", "zh"] as const;\nconst { part, shots } = appCheckArgs(appParts);\nif (part === "zh" && shots) console.log(shots);\n');
    assert.deepEqual(clean, []);
  } finally {
    api.close();
  }
});

test("every Obsidian app check reads its command line only through appCheckArgs and runs only declared parts", () => {
  const files = globSync("test/**/*.app.check.ts", { cwd: orbitDir }).map(file => file.replaceAll("\\", "/")).sort();
  assert.ok(files.length >= 100, `Expected the app checks, found ${files.length}`);
  const api = new API();
  try {
    const offences = files.flatMap(file => inspectAppCheck(api, file, readFileSync(posix.join(orbitDir, file), "utf8")));
    assert.ok(offences.length === 0, offences.join("\n"));
  } finally {
    api.close();
  }
});

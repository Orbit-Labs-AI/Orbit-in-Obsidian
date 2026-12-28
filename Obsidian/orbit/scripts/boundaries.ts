import { join, relative, resolve } from "node:path";
import { API } from "typescript/sync";
import { imports, paths } from "./imports.ts";
import { layer, violation } from "./policy.ts";

export function boundaryErrors(dir: string) {
  const api = new API();
  const errors: string[] = [];
  const shared: string[] = [];
  try {
    for (const file of paths(dir, "src/**/*.ts")) {
      const source = layer(file);
      if (!source) {
        errors.push(`${file}: outside the source layout`);
        continue;
      }
      if (source === "shared") shared.push(join(dir, file));
      for (const edge of imports(api, dir, file)) {
        const problem = violation(file, source, edge);
        if (problem) errors.push(`${file}: ${edge.name || "import"}: ${problem}`);
      }
    }
    if (shared.length) {
      const program = api.createProgram(shared, {
        lib: ["es2022"], types: [], strict: true, noEmit: true, allowImportingTsExtensions: true, skipLibCheck: true,
      });
      for (const issue of program.getSemanticDiagnostics(shared)) {
        errors.push(`${relative(dir, issue.fileName!)}: shared requires plain ECMAScript: ${issue.text}`);
      }
    }
    return errors;
  } finally {
    api.close();
  }
}

if (import.meta.main) {
  const errors = boundaryErrors(resolve(import.meta.dirname, ".."));
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  }
}

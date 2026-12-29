import { readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { API } from "typescript/sync";
import { deadCodeErrors } from "./dead-exports.ts";
import { imports, paths } from "./imports.ts";
import { layer, violation } from "./policy.ts";

type ReferenceSource = {
  libReferenceDirectives: readonly { fileName: string }[];
  typeReferenceDirectives: readonly { fileName: string }[];
  referencedFiles: readonly { fileName: string }[];
};

function references(source: ReferenceSource) {
  return [...source.libReferenceDirectives, ...source.typeReferenceDirectives, ...source.referencedFiles].map(ref => ref.fileName);
}

export function boundaryErrors(dir: string) {
  const api = new API();
  const errors: string[] = [];
  const shared: string[] = [];
  const rejected = new Set<string>();
  try {
    for (const file of paths(dir, "src/**/*.ts")) {
      const source = layer(file);
      if (!source) {
        errors.push(`${file}: outside the source layout`);
        continue;
      }
      if (source === "shared") {
        const full = join(dir, file);
        const lease = api.createSourceFile(file, readFileSync(full, "utf8"));
        const refs = references(lease.sourceFile);
        lease.dispose();
        if (refs.length) {
          rejected.add(full);
          for (const ref of refs) errors.push(`${file}: ${ref}: shared requires plain ECMAScript`);
        } else {
          shared.push(full);
        }
      }
      const sources = new Set<string>();
      const edges = imports(api, dir, file, false, file === "src/platform/language.ts" ? undefined : name => sources.add(name));
      for (const name of sources) errors.push(`${file}: ${name}: only platform/language.ts reads the host language`);
      for (const edge of edges) {
        const problem = violation(file, source, edge);
        if (problem) errors.push(`${file}: ${edge.name || "import"}: ${problem}`);
      }
    }
    if (shared.length) {
      const program = api.createProgram(shared, {
        lib: ["es2022"], types: [], strict: true, noEmit: true, allowImportingTsExtensions: true, skipLibCheck: true,
      });
      for (const name of program.getSourceFileNames()) {
        if (rejected.has(name)) continue;
        const source = program.getSourceFile(name);
        if (!source || program.isSourceFileDefaultLibrary(source) || program.isSourceFileFromExternalLibrary(source)) continue;
        for (const ref of references(source)) errors.push(`${relative(dir, name)}: ${ref}: shared requires plain ECMAScript`);
      }
      for (const issue of program.getSemanticDiagnostics(shared)) {
        errors.push(`${relative(dir, issue.fileName!)}: shared requires plain ECMAScript: ${issue.text}`);
      }
    }
    errors.push(...deadCodeErrors(dir, api));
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

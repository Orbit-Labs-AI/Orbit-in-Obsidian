import { join, resolve } from "node:path";
import { API, formatDiagnostics } from "typescript/sync";

export function mobileErrors(dir: string) {
  const api = new API();
  try {
    const config = api.parseConfigFile(join(dir, "tsconfig.mobile.json"));
    if (config.errors.length) return formatDiagnostics(config.errors, api);
    const program = api.createProgram(config.fileNames, config.options);
    return formatDiagnostics(program.getSemanticDiagnostics(config.fileNames), api);
  } finally {
    api.close();
  }
}

if (import.meta.main) {
  const errors = mobileErrors(resolve(import.meta.dirname, ".."));
  if (errors) {
    console.error(errors);
    process.exitCode = 1;
  }
}

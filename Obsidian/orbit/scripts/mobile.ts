import { isEntryPoint } from "./entry.ts";
import { join, resolve } from "node:path";
import { serverFS } from "typescript/fs";
import { API, formatDiagnostics } from "typescript/sync";

const nodeTypes = /[/\\]node_modules[/\\]@types[/\\]node(?:[/\\]|$)/;

export function mobileErrors(dir: string) {
  const api = new API({ fs: {
    directoryExists: path => nodeTypes.test(path) ? false : serverFS.useOS,
    fileExists: path => nodeTypes.test(path) ? false : serverFS.useOS,
    readFile: path => nodeTypes.test(path) ? undefined : serverFS.useOS,
    getAccessibleEntries: serverFS.useOS, realpath: serverFS.useOS, stat: serverFS.useOS,
    writeFile: serverFS.useOS, removeFile: serverFS.useOS,
  } });
  try {
    const config = api.parseConfigFile(join(dir, "tsconfig.mobile.json"));
    if (config.errors.length) return formatDiagnostics(config.errors, api);
    const program = api.createProgram(config.fileNames, config.options);
    return formatDiagnostics(program.getSemanticDiagnostics(config.fileNames), api);
  } finally {
    api.close();
  }
}

if (isEntryPoint(import.meta)) {
  const errors = mobileErrors(resolve(import.meta.dirname, ".."));
  if (errors) {
    console.error(errors);
    process.exitCode = 1;
  }
}

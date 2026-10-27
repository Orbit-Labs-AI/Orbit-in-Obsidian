import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { declarationPaths, discoverHost } from './host-discovery.mjs';

function typecheck() {
  const paths = declarationPaths(discoverHost());
  let ts;
  try {
    ts = createRequire(import.meta.url)('typescript');
  } catch (error) {
    throw new Error('TypeScript is required. From Pi/rich-markdown, install the locked dependencies with ' +
      'npm ci --ignore-scripts --legacy-peer-deps, then rerun this check.', { cause: error });
  }
  const configPath = fileURLToPath(new URL('../tsconfig.json', import.meta.url));
  const loaded = ts.readConfigFile(configPath, ts.sys.readFile);
  let diagnostics;
  if (loaded.error) diagnostics = [loaded.error];
  else {
    // Keep strictness, file selection, and all other options in tsconfig.json.
    // Absolute declaration paths need no home-specific baseUrl or generated file.
    const config = ts.parseJsonConfigFileContent(loaded.config, ts.sys, dirname(configPath), { paths }, configPath);
    const program = ts.createProgram(config.fileNames, config.options);
    // Moving the validator to native ESM must not drop its strict body checks.
    // Keep this program separate so unrelated untyped workers remain unchanged.
    const nativeProgram = ts.createProgram([fileURLToPath(new URL('../src/raster.mjs', import.meta.url))], {
      ...config.options, allowJs: true, checkJs: true,
    });
    diagnostics = [...config.errors, ...ts.getPreEmitDiagnostics(program), ...ts.getPreEmitDiagnostics(nativeProgram)];
  }
  if (diagnostics.length) {
    process.stderr.write(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCanonicalFileName: file => file,
      getCurrentDirectory: ts.sys.getCurrentDirectory,
      getNewLine: () => ts.sys.newLine,
    }));
    process.exitCode = 1;
  }
}

try {
  typecheck();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

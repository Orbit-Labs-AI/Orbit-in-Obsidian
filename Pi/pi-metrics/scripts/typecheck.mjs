import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hostPackage, sdkPath } from "../test/host.mjs";

if (!sdkPath) throw new Error("Pi SDK required for type checking; set PI_SDK_PATH to its dist/index.js");
const require = createRequire(hostPackage("pi-coding-agent"));
const dir = mkdtempSync(join(tmpdir(), "pi-metrics-typecheck-"));
try {
  const paths = {};
  for (const name of ["pi-coding-agent", "pi-ai", "pi-tui"]) {
    paths[`@earendil-works/${name}`] = [hostPackage(name).replace(/\.js$/, ".d.ts")];
  }
  const root = fileURLToPath(new URL("..", import.meta.url));
  const config = join(dir, "tsconfig.json");
  writeFileSync(config, JSON.stringify({
    compilerOptions: {
      target: "ES2023", module: "NodeNext", moduleResolution: "NodeNext", strict: true,
      noEmit: true, allowImportingTsExtensions: true, skipLibCheck: true,
      paths, typeRoots: [dirname(dirname(require.resolve("@types/node/package.json")))], types: ["node"],
    },
    files: ["index.ts", "metrics.ts", "footer.ts", "agents.ts", "agent-bridge.ts", "translator.ts"].map(file => resolve(root, file)),
  }));
  if (process.env.PI_TSC_PATH) execFileSync(process.execPath, [process.env.PI_TSC_PATH, "-p", config], { stdio: "inherit" });
  else execFileSync("tsc", ["-p", config], { stdio: "inherit" });
} finally {
  rmSync(dir, { recursive: true, force: true });
}

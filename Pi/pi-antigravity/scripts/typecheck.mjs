import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findTsc, hostPackage, resolveHostPackageDir, sdkPath } from "../test/host.mjs";

if (!sdkPath) throw new Error("Pi SDK required for type checking; set PI_SDK_PATH to its dist/index.js");

function collectTsFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectTsFiles(full, out);
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

const root = fileURLToPath(new URL("..", import.meta.url));
const files = [
  ...collectTsFiles(resolve(root, "src")),
  ...collectTsFiles(resolve(root, "extensions")),
];

const paths = {};
for (const name of ["pi-coding-agent", "pi-ai", "pi-tui"]) {
  paths[`@earendil-works/${name}`] = [hostPackage(name).replace(/\.js$/, ".d.ts")];
}
const typeboxDir = resolveHostPackageDir("typebox");
paths.typebox = [join(typeboxDir, "build/index.d.mts")];

const typesRoot = dirname(resolveHostPackageDir("@types/node"));
const dir = mkdtempSync(join(tmpdir(), "pi-antigravity-typecheck-"));
try {
  const config = join(dir, "tsconfig.json");
  writeFileSync(
    config,
    JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        esModuleInterop: true,
        types: ["node"],
        typeRoots: [typesRoot],
        paths,
      },
      files,
    }),
  );
  const tscBin = findTsc();
  if (tscBin) {
    execFileSync(process.execPath, [tscBin, "-p", config], { stdio: "inherit" });
  } else {
    execFileSync("tsc", ["-p", config], { stdio: "inherit" });
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

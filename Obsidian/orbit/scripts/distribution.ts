import { existsSync, globSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { PRODUCT_NAME } from "../src/kernel/brand.ts";
import { route } from "../src/shared/usage.ts";
import { buildOptions, compileBundle } from "./build.ts";

const settings = ["telemetry.send", "telemetry.sent"];
const probe = "https://usage.example.invalid";
const sender = /(?:^|[/\\])modules[/\\]telemetry[/\\]/;

export async function checkDistribution(rootDir = resolve(import.meta.dirname, "..")) {
  const dir = resolve(rootDir);
  const errors: string[] = [];
  const { files, metafiles } = await compileBundle(dir);
  const manifest = JSON.parse(files.get("manifest.json")!.toString());
  if (manifest.name !== PRODUCT_NAME) errors.push(`manifest.json: expected name "${PRODUCT_NAME}"`);
  for (const file of globSync("src/**/*.ts", { cwd: dir })) {
    const path = file.split(sep).join("/");
    if (path !== "src/kernel/brand.ts" && readFileSync(join(dir, file), "utf8").includes(PRODUCT_NAME)) {
      errors.push(`${path}: use PRODUCT_NAME instead of hardcoding the display name`);
    }
  }

  for (const meta of metafiles) {
    for (const file of Object.keys(meta.inputs)) {
      if (sender.test(file)) errors.push(`Community bundle includes telemetry input: ${file}`);
    }
  }
  const code = files.get("main.js")!.toString();
  for (const marker of [...settings, "modules/telemetry", "127.0.0.1:8411", probe, route]) {
    if (code.includes(marker)) errors.push(`Community main.js includes ${marker}`);
  }
  if (/fhxgs\.cc|https?:\/\/[^\s"'`]*telemetry/i.test(code)) {
    errors.push("Community main.js includes a telemetry upload URL");
  }

  if (existsSync(join(dir, "src/modules/usage.ts")) || existsSync(join(dir, "src/modules/telemetry/index.ts"))) {
    const direct = await compileBundle(dir, buildOptions(["--distribution=direct", "--usage", `--receiver=${probe}`]));
    const script = direct.files.get("main.js")!.toString();
    const emitted = direct.metafiles.some(meta => Object.values(meta.outputs).some(output =>
      Object.entries(output.inputs).some(([file, part]) => sender.test(file) && part.bytesInOutput > 0)));
    if (!emitted) errors.push("--usage dropped the telemetry sender");
    for (const marker of [...settings, probe, manifest.version]) {
      if (!script.includes(marker)) errors.push(`--usage main.js is missing ${marker}`);
    }
    if (!script.startsWith("\n")) errors.push("--usage main.js must begin with an empty line");
  }
  return { ok: errors.length === 0, errors };
}

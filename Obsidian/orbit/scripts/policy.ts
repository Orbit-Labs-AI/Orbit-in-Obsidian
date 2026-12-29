import { isBuiltin } from "node:module";
import type { Import } from "./imports.ts";

export const hostPackages = [
  "obsidian", "@codemirror/autocomplete", "@codemirror/collab", "@codemirror/commands", "@codemirror/language",
  "@codemirror/lint", "@codemirror/search", "@codemirror/state", "@codemirror/view",
  "@lezer/common", "@lezer/highlight", "@lezer/lr",
];

const allowed: Record<string, readonly string[]> = {
  main: ["kernel", "contracts", "platform", "ui", "shared", "registry", "obsidian"],
  registry: ["kernel", "contracts", "modules"],
  shared: ["shared", "contracts:type", "npm:yaml"],
  contracts: ["contracts", "kernel"],
  kernel: ["kernel", "shared"],
  platform: ["platform", "kernel", "contracts", "shared", "obsidian", "desktop:dynamic"],
  desktop: ["desktop", "platform", "kernel", "contracts", "shared", "obsidian", "node"],
  ui: ["ui", "kernel", "contracts", "shared", "obsidian", "npm:preact", "npm:@preact/signals"],
  modules: ["self", "kernel", "contracts", "ui", "shared", "platform:type", "npm:docx:dynamic", "npm:docx:type", "npm:docx/math:dynamic", "npm:docx/math:type"],
  workers: [
    "workers", "kernel", "shared", "contracts:type", "npm:@earendil-works/pi-durable", "npm:@earendil-works/pi-ai",
    "npm:@earendil-works/pi-schema", "npm:@earendil-works/chord",
  ],
};

export function layer(file: string) {
  if (file === "src/main.ts") return "main";
  if (file === "src/modules/index.ts" || file === "src/modules/usage.ts") return "registry";
  if (file.startsWith("src/platform/desktop/")) return "desktop";
  const [src, folder, name, child] = file.split("/");
  if (src !== "src" || !folder || !name || folder === "modules" && !child) return;
  if (folder !== "main" && folder !== "desktop" && folder !== "registry" && Object.hasOwn(allowed, folder)) return folder;
}

export function desktopPackage(name: string) {
  return isBuiltin(name) || name.startsWith("node:") || name.split("/")[0] === "electron";
}

export function violation(file: string, source: string, { name, mode, target, reexport }: Import) {
  if (mode === "require") return "use an ES module import";
  if (!name) return "import needs a literal path";
  if (target && !name.endsWith(".ts")) return "local imports must end in .ts";
  let to = target ? layer(target) : desktopPackage(name) ? "node" : hostPackages.includes(name) ? "obsidian" : `npm:${name}`;
  if (!to) return "outside the source layout";
  if (source === "workers" && to.startsWith("npm:@")) {
    const parts = to.split("/");
    if (parts.some(part => !part || part === "." || part === ".." || part.includes("\\"))) return "invalid package path";
    to = parts.slice(0, 2).join("/");
  }
  if (source === "modules" && to === "modules") {
    if (file.split("/")[2] !== target!.split("/")[2]) return "cannot import another module";
    to = "self";
  }
  const choices = allowed[source];
  if (!choices) return "outside the source layout";
  if (choices.includes(to) || choices.includes(`${to}:${mode}`)) {
    if (!target && reexport) return "cannot re-export a package";
    return;
  }
  if (to === "node") return "Node and Electron belong in platform/desktop";
  return `${source} permits only ${choices.join(", ")}`;
}

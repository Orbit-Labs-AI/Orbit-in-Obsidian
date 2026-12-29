import { isBuiltin } from "node:module";
import type { Import } from "./imports.ts";

// Each slot is consumed once. These subscriptions last exactly as long as their owning Stay's abort signal.
const wholeStay: Readonly<Record<string, readonly string[]>> = {
  "src/modules/detail/desk.ts": ["blanks"],
  "src/modules/identity/overview.ts": ["known", "devices"],
  "src/modules/identity/status.ts": ["known", "devices"],
  "src/modules/layout/index.ts": ["kind"],
  "src/modules/mention/index.ts": ["rows", "putAway"],
  "src/modules/ui/look.ts": ["looks"],
};

export function lifetimeSubscriptions(file: string) {
  return new Set(wholeStay[file]);
}

const vaultMethods = new Set(["vault.read", "vault.cachedRead", "vault.readBinary", "vault.adapter.read", "vault.adapter.readBinary"]);

// repo-08: privacy decisions stay in the note readers; host bridges only get their specific storage operations.
const vaultReaders: Readonly<Record<string, readonly string[]>> = {
  "src/modules/anchor/notes.ts": ["vault.read"],
  "src/modules/docmodel/index.ts": ["vault.read"],
  "src/modules/review/state.ts": ["vault.read"],
  "src/platform/services/files.ts": ["vault.read", "vault.readBinary", "vault.adapter.read", "vault.adapter.readBinary"],
  "src/platform/services/image-copy.ts": ["vault.readBinary"],
  "src/platform/services/themes.ts": ["vault.adapter.read"],
  "src/platform/services/split-old.ts": ["vault.adapter.read"],
  "src/platform/services/transfer.ts": ["vault.adapter.read"],
  "src/platform/pages/adapter.ts": ["vault.read", "vault.readBinary", "vault.adapter.read", "vault.adapter.readBinary"],
  "src/platform/host/protection.ts": ["vault.adapter.readBinary"],
  "src/platform/export-adapter.ts": ["vault.adapter.read", "vault.cachedRead"],
  "src/platform/word-adapter.ts": ["vault.readBinary"],
};

export function forbiddenRead(file: string, method: string, reader: string | undefined) {
  if (file === "src/platform/services/system-build.ts" && reader === "readProgram" && method === "vault.adapter.readBinary") return false;
  if (file === "src/modules/identity/team/folders/keep.ts" && reader === "fromBefore" && method === "vault.read") return false;
  if (file === "src/modules/lifecycle/index.ts" && reader === "proof" && method === "vault.read") return false;
  if (file === "src/modules/search/keep.ts" && reader === "#readSharedNote" && method === "vault.read") return false;
  if (file === "src/modules/lifecycle/lists.ts" && reader === "readSharedListFile" && method === "vault.read") return false;
  if (file === "src/platform/services/links.ts" && reader === "readFileText"
    && (method === "vault.read" || method === "vault.cachedRead")) return false;
  if (file === "src/platform/services/link-guard.ts" && reader === "references" && method === "vault.read") return false;
  return vaultMethods.has(method) && !vaultReaders[file]?.includes(method);
}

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
  platform: ["platform", "kernel", "contracts", "shared", "obsidian", "desktop:dynamic", "npm:fflate:static"],
  desktop: ["desktop", "platform", "kernel", "contracts", "shared", "obsidian", "node"],
  ui: ["ui", "kernel", "contracts", "shared", "obsidian", "npm:preact", "npm:@preact/signals"],
  modules: ["self", "kernel", "contracts", "ui", "shared", "platform:type"],
  workers: [
    "workers", "kernel", "shared", "contracts:type", "npm:@earendil-works/pi-durable", "npm:@earendil-works/pi-ai",
    "npm:@earendil-works/pi-schema", "npm:@earendil-works/chord", "npm:docx", "npm:docx/math",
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

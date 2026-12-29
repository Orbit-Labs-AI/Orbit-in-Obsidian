import { orbitRoot, legacyOrbitRoot } from "../../../shared/orbit-root.ts";
import { items as detailItems, type ItemCode } from "../../../contracts/detail.ts";
import { fileRegister, type FileRegister } from "../../../contracts/document.ts";
import { createCanvas, graphLimits } from "../../../contracts/graph.ts";
import { tasks, type Task, type TaskKey } from "../../../contracts/task.ts";
import { files, Refusal, type Context, type Eye, type Files, type Key, type Of, type Speaker, type Stay } from "../../../kernel/index.ts";
import { foldVaultPathKey, normalizeVaultPath, portableFileName } from "../../../shared/path.ts";
import { canvasOf, type CanvasItem } from "./build.ts";

const PROTECTED_ROOTS = new Set([".obsidian", ".git", ".trash", orbitRoot.toLowerCase(), legacyOrbitRoot.toLowerCase(), "private", "私人", "私有"]);
const MAX_NAME_TRIES = 200;

function sanitizeFolder(raw: string | undefined): string {
  if (!raw || !raw.trim()) return "";
  const clean = normalizeVaultPath(raw.trim());
  if (!clean) return "";
  const parts = clean.split("/").filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    if (part === "." || part === ".." || part.startsWith(".") || PROTECTED_ROOTS.has(part.toLowerCase())) {
      throw new Refusal("not-written", createCanvas.refuses!["not-written"]!);
    }
    out.push(portableFileName(part, "folder", 120));
  }
  return out.join("/");
}

function extractBlock(at: string): string | undefined {
  const match = /\^([a-zA-Z0-9-]+)$/.exec(at.trim());
  return match?.[1];
}

function taskSource(task: Task, register: FileRegister | undefined, eye: Eye): { readonly path: string; readonly block?: string } | undefined {
  if (!register) return undefined;
  const fileKey = task.home?.file ?? task.files[0];
  if (!fileKey) return undefined;
  const state = register.about(fileKey, eye);
  if (state.is !== "here") return undefined;
  if (register.privacy(state.path, eye) !== "shared") return undefined;
  const block = task.home ? extractBlock(task.home.at) : undefined;
  return { path: state.path, ...(block ? { block } : {}) };
}

function assigneesFor(task: Task, solo: boolean): readonly string[] {
  if (solo) {
    return task.assignees.flatMap(one => one.to === "agent" ? [one.agent] : []);
  }
  return task.assignees.map(one => one.to === "agent" ? one.agent : one.person);
}

function collectExistingFolded(vault: Files): Set<string> {
  const folded = new Set<string>();
  for (const info of vault.all()) folded.add(foldVaultPathKey(info.path));
  return folded;
}

export interface CanvasEnv {
  readonly context: Context;
  readonly getRegister: () => Promise<FileRegister | undefined>;
  readonly getItemCode: (kind: string) => Promise<ItemCode | undefined>;
  readonly stayForItem?: () => Stay | undefined;
}

export async function exportToCanvas(
  env: CanvasEnv,
  input: Of<typeof createCanvas.input>,
  eye: Eye & Speaker,
): Promise<{ readonly path: string; readonly left: readonly string[] }> {
  const title = input.name.trim();
  if (!title) throw new Refusal("unnamed", createCanvas.refuses!.unnamed!);
  if (!input.items.length) throw new Refusal("nothing", createCanvas.refuses!.nothing!);

  const vault = env.context.use(files);
  const register = await env.getRegister();
  const solo = env.context.workspace.kind === "solo";
  const folder = sanitizeFolder(input.folder);

  const uniqueKeys = [...new Set(input.items)].slice(0, graphLimits.canvas);
  const exportable: CanvasItem[] = [];
  const left: string[] = [];

  for (const key of uniqueKeys) {
    const colon = key.indexOf(":");
    const kind = colon > 0 ? key.slice(0, colon) : "task";
    if (kind === "task") {
      const row = eye.get(tasks, key as TaskKey);
      if (!row) continue;
      if (row.$.private) {
        left.push(key);
        continue;
      }
      exportable.push({
        key: row.key,
        kind: "task",
        title: row.title,
        status: row.status,
        assignees: assigneesFor(row, solo),
        prerequisites: row.prerequisites.filter(pre => pre.startsWith("task:")),
        source: taskSource(row, register, eye),
      });
    } else {
      const code = await env.getItemCode(kind);
      const stay = env.stayForItem?.();
      if (!code?.now || !stay) continue;
      const now = code.now(key as Key, stay);
      if (now.fate !== "here") continue;
      if ((now as { readonly private?: boolean }).private) {
        left.push(key);
        continue;
      }
      const titleVal = typeof now.values.title === "string" && now.values.title.trim() ? now.values.title : key;
      const statusVal = typeof now.values.status === "string" ? now.values.status : kind;
      exportable.push({
        key,
        kind,
        title: titleVal,
        status: statusVal,
        assignees: [],
        prerequisites: [],
      });
    }
  }

  if (!exportable.length) {
    if (left.length > 0) throw new Refusal("private", createCanvas.refuses!.private!);
    throw new Refusal("nothing", createCanvas.refuses!.nothing!);
  }

  const allowedKeys = new Set(exportable.map(item => item.key));
  const filtered: CanvasItem[] = exportable.map(item => ({
    ...item,
    prerequisites: item.prerequisites.filter(pre => allowedKeys.has(pre)),
  }));

  const doc = canvasOf(filtered, {
    title,
    actor: solo ? undefined : eye.by.person,
    solo,
  });
  const json = JSON.stringify(doc, null, 2) + "\n";
  const baseName = portableFileName(title, "Orbit tasks", graphLimits.name);
  const existingFolded = collectExistingFolded(vault);

  for (let attempt = 1; attempt <= MAX_NAME_TRIES; attempt += 1) {
    const stem = attempt === 1 ? baseName : baseName + " " + attempt;
    const fileName = stem + ".canvas";
    const candidate = folder ? folder + "/" + fileName : fileName;
    const folded = foldVaultPathKey(candidate);
    if (existingFolded.has(folded)) continue;
    const may = eye.may(createCanvas, { ...input, folder });
    if (!may.yes) throw new Refusal(may.code, may.says);
    try {
      const written = await vault.write(candidate, null, json);
      if (written) return { path: candidate, left };
      existingFolded.add(folded);
    } catch {
      throw new Refusal("not-written", createCanvas.refuses!["not-written"]!);
    }
  }
  throw new Refusal("not-written", createCanvas.refuses!["not-written"]!);
}

export { detailItems, fileRegister };

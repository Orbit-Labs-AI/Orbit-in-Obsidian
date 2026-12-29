import { open, realpath, stat } from "node:fs/promises";
import { basename, delimiter, isAbsolute, join, relative, sep } from "node:path";
import type { ProcessOpenCommand } from "../../contracts/services.ts";
import { Refusal } from "../../kernel/index.ts";

const system = ["PATH", "HOME", "USERPROFILE", "SystemRoot", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL"];
const agents = /^(?:claude|codex|agy|pi|echo|git|node)(?:\.exe)?$/i;
const script = /\.[cm]?js$/i;

function refused(): never {
  throw new Refusal("forbidden", {
    en: "Choose the installed program (.exe on Windows) or its Node.js script outside the vault, not a batch file or command.",
    zh: "请选择仓库外已安装的程序（Windows 上为 .exe）或它的 Node.js 脚本，不要选择批处理文件或命令。",
  });
}

export function environment(supplied?: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = Object.create(null);
  env.NODE_V8_COVERAGE = undefined;
  const source = supplied ?? process.env;
  for (const name of system) {
    if (supplied && name !== "LANG" && name !== "LC_ALL") continue;
    if (Object.hasOwn(source, name) && source[name] !== undefined) env[name] = source[name];
  }
  return env;
}

async function outside(path: string, vault?: string) {
  if (!isAbsolute(path)) refused();
  const actual = await realpath(path);
  if (vault) {
    const rel = relative(await realpath(vault), actual);
    if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep)) refused();
  }
  if (!(await stat(actual)).isFile()) refused();
  return actual;
}

async function locate(name: string, vault?: string) {
  if (isAbsolute(name)) return outside(name, vault);
  if (!agents.test(name)) refused();
  const file = process.platform === "win32" && !/\.exe$/i.test(name) ? name + ".exe" : name;
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    try { return await outside(join(dir, file), vault); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
    }
  }
  throw new Refusal("missing", { en: `Program not found: ${name}`, zh: `找不到程序：${name}` });
}

async function verifyNative(path: string) {
  if (!agents.test(basename(path))) refused();
  const file = await open(path, "r");
  try {
    const bytes = Buffer.alloc(4);
    await file.read(bytes, 0, 4, 0);
    if (process.platform === "win32" ? /\.exe$/i.test(path) && bytes.readUInt16BE() === 0x4d5a
      : [0x7f454c46, 0xcafebabe, 0xcafebabf, 0xcffaedfe, 0xfeedfacf].includes(bytes.readUInt32BE())) return path;
    refused();
  } finally { await file.close(); }
}

export async function entry(command: ProcessOpenCommand, vault?: string) {
  const { program, args } = command;
  if (!agents.test(basename(program)) && !script.test(program)) refused();
  const absolute = await locate(program, vault);
  if (script.test(absolute)) {
    const node = await verifyNative(await locate("node", vault));
    return { path: node, args: [absolute, ...args] };
  }
  const path = await verifyNative(absolute);
  if (/^node(?:\.exe)?$/i.test(basename(path))) {
    const first = args[0];
    if (!first || !script.test(first)) refused();
    const file = await outside(first, vault);
    if (!script.test(file)) refused();
    return { path, args: [file, ...args.slice(1)] };
  }
  if (/^git(?:\.exe)?$/i.test(basename(path)) && (args.length !== 1 || args[0] !== "--version")) refused();
  return { path, args };
}

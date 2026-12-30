import { access, lstat, open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, sep } from "node:path";
import { isPiCheck, piFolder, probes } from "../../contracts/crew.ts";
import type { ProcessCommand, ProcessOpenCommand } from "../../contracts/services.ts";
import { forgePrompt, isForgeCredentialProbe } from "../services/processes.ts";
import { Refusal } from "../../kernel/index.ts";
import { MAC_OCR_SCRIPT, WINDOWS_OCR_SCRIPT } from "./ocr-script.ts";

const system = ["PATH", "HOME", "USERPROFILE", "SystemRoot", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL"];
const agents = /^(?:claude|codex|agy|pi|echo|git|gh|node)(?:\.exe)?$/i;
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
  if (supplied) for (const [name, value] of Object.entries(forgePrompt)) {
    if (Object.hasOwn(supplied, name) && supplied[name] === value) env[name] = value;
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

const inHome = [".local/bin", ".npm-global/bin", ".bun/bin", ".pi/agent/bin"];
const forAll = ["/opt/homebrew/bin", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin"];

/** An app that was opened from the Dock or a menu gets a PATH without the folders in which these programs install themselves. */
async function folders(): Promise<readonly string[]> {
  const home = homedir(), { PATH = "", APPDATA, LOCALAPPDATA } = process.env, nvm = join(home, ".nvm", "versions", "node");
  const known = process.platform === "win32"
    ? [join(home, ".local", "bin"), ...APPDATA ? [join(APPDATA, "npm")] : [], ...LOCALAPPDATA ? [join(LOCALAPPDATA, "Programs")] : []]
    : [...inHome.map(dir => join(home, dir)), ...forAll,
      ...(await readdir(nvm).catch(() => [])).toSorted((a, b) => b.localeCompare(a, "en", { numeric: true })).map(version => join(nvm, version, "bin"))];
  return [...new Set([...PATH.split(delimiter), ...known])].filter(isAbsolute);
}

/** Pi's own installer puts a shell script there, which starts the release that a file beside it names. */
async function released(path: string, vault?: string): Promise<string> {
  if (basename(path) !== "pi") return path;
  const root = join(dirname(dirname(path)), "install"), version = (await readFile(join(root, "current-version"), "utf8").catch(() => "")).trim();
  return /^\w[\w.+-]*$/.test(version) ? outside(join(root, "releases", version, "node_modules", ".bin", "pi"), vault) : path;
}

/** `at` is the name that stays when the program updates itself, `file` what stands behind it now. */
interface Found { readonly at: string; readonly file: string }
async function startable(at: string, vault?: string): Promise<Found> {
  const file = await released(await outside(at, vault), vault);
  return { at, file: script.test(file) ? file : await verifyNative(file) };
}
const absent = (error: unknown) => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");

async function locate(name: string, vault?: string, first: readonly string[] = []): Promise<Found> {
  if (isAbsolute(name)) return startable(name, vault);
  if (!agents.test(name)) refused();
  const windows = process.platform === "win32";
  let isWrapped = false;
  for (const dir of [...first, ...await folders()]) {
    try { return await startable(join(dir, windows && !/\.exe$/i.test(name) ? `${name}.exe` : name), vault); }
    catch (error) {
      if (error instanceof Refusal) isWrapped = true;
      else if (!absent(error)) throw error;
      else if (windows) isWrapped ||= await access(join(dir, `${name}.cmd`)).then(() => true, () => false);
    }
  }
  if (isWrapped) refused();
  throw new Refusal("missing", { en: `Program not found: ${name}`, zh: `找不到程序：${name}` });
}

const versionOfClaude = /[\\/]claude[\\/]versions[\\/][^\\/]+$/;
async function verifyNative(path: string, llama = "", ocr = false) {
  if (ocr ? !/^(?:osascript|powershell\.exe)$/i.test(basename(path)) : llama ? basename(path).toLowerCase() !== (process.platform === "win32" ? `${llama}.exe` : llama) : !agents.test(basename(path)) && !versionOfClaude.test(path)) refused();
  const file = await open(path, "r");
  try {
    const bytes = Buffer.alloc(4);
    await file.read(bytes, 0, 4, 0);
    if (process.platform === "win32" ? /\.exe$/i.test(path) && bytes.readUInt16BE() === 0x4d5a
      : [0x7f454c46, 0xcafebabe, 0xcafebabf, 0xcffaedfe, 0xfeedfacf].includes(bytes.readUInt32BE())) return path;
    refused();
  } finally { await file.close(); }
}

const piName = /^pi(?:\.exe|\.[cm]?js)?$/i;
const piPath = /(?:^|[\\/])(?:\.pi|pi-coding-agent|@earendil-works[\\/]pi[^\\/]*)(?:[\\/]|$)/i;
const piFiles = ["auth.json", "oauth.json", "models.json", "settings.json"] as const;
const matchesArgs = (words: readonly string[], expected: readonly string[], start = 0) =>
  words.length === expected.length + start && expected.every((word, index) => words[index + start] === word);

async function checkPiFolder(name: string, vault?: string, home?: string) {
  if (!piFolder(name)) refused();
  const base = await realpath(home ?? homedir()), folder = join(base, name.slice(2));
  const vaultReal = vault ? await realpath(vault) : undefined;
  const inVault = (target: string) => {
    if (!vaultReal) return false;
    const rel = relative(vaultReal, target);
    return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep);
  };
  if (inVault(folder)) refused();
  const root = await lstat(folder).catch(() => refused());
  if (!root.isDirectory() || root.isSymbolicLink()) refused();
  const realFolder = await realpath(folder).catch(() => refused());
  if (realFolder !== folder || inVault(realFolder)) refused();
  for (const file of piFiles) {
    const path = join(folder, file);
    const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      refused();
    });
    if (!info) continue;
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) refused();
    const realFile = await realpath(path).catch(() => refused());
    if (dirname(realFile) !== realFolder || inVault(realFile)) refused();
  }
}

const embeddingFolders = process.platform === "win32" ? [join(process.env.ProgramFiles ?? "C:\\Program Files", "llama.cpp")] : [...forAll, "/usr/bin"];

async function llama(name: string, vault: string, directories: readonly string[]) {
  const windows = process.platform === "win32";
  for (const dir of directories) {
    try {
      const file = await outside(join(dir, windows ? `${name}.exe` : name), vault);
      await access(file, windows ? 0 : 1);
      return await verifyNative(file, name);
    } catch (error) {
      if (!absent(error) && !(error instanceof Refusal) && (error as NodeJS.ErrnoException).code !== "EACCES") throw error;
    }
  }
  return undefined;
}

export const embeddingProgram = (vault: string, directories: readonly string[] = embeddingFolders) => llama("llama-embedding", vault, directories);
export const serverProgram = (vault: string, directories: readonly string[] = embeddingFolders) => llama("llama-server", vault, directories);

export class EmbeddingPrograms {
  readonly #handles = new WeakMap<object, { file: string; check(): void }>();
  readonly #servers = new WeakMap<object, { file: string; port: number; key: string }>();
  readonly #signal: AbortSignal;
  readonly #more: () => Promise<readonly string[]>;
  /** Where programs install themselves on this computer. */
  readonly own: readonly string[];

  constructor(signal: AbortSignal, directories: readonly string[] = embeddingFolders, more: () => Promise<readonly string[]> = async () => []) {
    this.#signal = signal;
    this.own = directories;
    this.#more = more;
  }

  /** The builds of llama.cpp that were fetched for this vault. */
  fetched(): Promise<readonly string[]> { return this.#more(); }

  /** Where llama.cpp may lie: where programs install themselves, then the builds that were fetched. */
  async folders(): Promise<readonly string[]> { return [...this.own, ...await this.fetched()]; }

  readonly command = (file: string, texts: readonly string[], leaves: () => boolean): ProcessOpenCommand => {
    if (this.#signal.aborted) refused();
    const files = Object.freeze({ "input.txt": texts.map(text => text.replace(/[\r\n]+/g, " ")).join("\n") });
    this.#handles.set(files, { file, check: () => {
      if (this.#signal.aborted) refused();
      if (!leaves()) throw new Refusal("changed", { en: "The source or model changed.", zh: "来源或模型已变。" });
    } });
    return { program: "llama-embedding", files, args: [] };
  };

  /** A server that stays loaded: its model, its port on the loopback and the key of this run are told to nobody but the program itself. */
  readonly serve = (file: string, port: number, key: string): ProcessOpenCommand => {
    if (this.#signal.aborted) refused();
    const files = Object.freeze({});
    this.#servers.set(files, { file, port, key });
    return { program: "llama-server", files, args: [] };
  };

  take(files: object) {
    if (this.#signal.aborted) return;
    const handle = this.#handles.get(files);
    this.#handles.delete(files);
    return handle;
  }

  takeServer(files: object) {
    if (this.#signal.aborted) return;
    const server = this.#servers.get(files);
    this.#servers.delete(files);
    return server;
  }
}

export function ocrBinaryPath(platform = process.platform, systemRoot = process.env.SystemRoot ?? "C:\\Windows"): string {
  if (platform === "darwin") return "/usr/bin/osascript";
  if (platform === "win32") return join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return "";
}

interface OcrCall { readonly program: string; readonly at: string; readonly args: readonly string[]; readonly life: AbortSignal }

export class OcrPrograms {
  readonly #signal: AbortSignal;
  readonly #handles = new WeakMap<object, OcrCall>();
  readonly #program: string;
  readonly #args: readonly string[] | undefined;
  readonly binary: string;

  constructor(signal: AbortSignal, platform = process.platform, systemRoot = process.env.SystemRoot ?? "C:\\Windows") {
    this.#signal = signal;
    this.binary = ocrBinaryPath(platform, systemRoot);
    this.#program = platform === "darwin" ? "osascript" : platform === "win32" ? "powershell.exe" : "";
    this.#args = platform === "darwin"
      ? Object.freeze(["-l", "JavaScript", "-e", MAC_OCR_SCRIPT, "input.png"])
      : platform === "win32"
        ? Object.freeze(["-NoProfile", "-NonInteractive", "-STA", "-Command", WINDOWS_OCR_SCRIPT])
        : undefined;
  }

  readonly command = (image: Uint8Array): ProcessOpenCommand => {
    const args = this.#args;
    if (this.#signal.aborted || !args) refused();
    const files = Object.freeze({ "input.png": new Uint8Array(image) });
    this.#handles.set(files, { program: this.#program, at: this.binary, args, life: this.#signal });
    return { program: this.#program, files, args: [...args] };
  };

  take(files: object): OcrCall | undefined {
    const call = this.#handles.get(files);
    this.#handles.delete(files);
    return call;
  }
}

export async function entry(command: ProcessCommand | ProcessOpenCommand, vault?: string, mode: "run" | "open" = "run", home?: string, embeddings?: EmbeddingPrograms, ocr?: OcrPrograms): Promise<{
  at: string; path: string; args: readonly string[]; env: NodeJS.ProcessEnv; check?(): void;
}> {
  const ocrCall = "files" in command && command.files && ocr?.take(command.files);
  if (ocrCall) {
    const keys = command.files ? Object.keys(command.files) : [];
    if (mode !== "open" || command.cwd !== undefined || command.env !== undefined
      || ocrCall.life.aborted || keys.length !== 1 || keys[0] !== "input.png"
      || command.program !== ocrCall.program || !matchesArgs(command.args, ocrCall.args)) refused();
    const path = await outside(ocrCall.at, vault);
    await verifyNative(path, "", true);
    if (ocrCall.life.aborted) refused();
    return {
      at: ocrCall.at, path, args: [...ocrCall.args], env: environment(),
      check: () => { if (ocrCall.life.aborted) refused(); },
    };
  }
  const open = embeddings && "files" in command && command.files && vault && mode === "open" && !command.cwd && !command.args.length
    ? { programs: embeddings, files: command.files, vault } : undefined;
  const server = open && command.program === "llama-server" ? open.programs.takeServer(open.files) : undefined;
  if (open && server) {
    const path = await serverProgram(open.vault, await open.programs.folders());
    if (!path) refused();
    return { at: path, path, env: { ...environment(), LLAMA_API_KEY: server.key }, args: ["--offline", "-m", server.file, "--host", "127.0.0.1", "--port", String(server.port), "--embeddings", "-c", "8192", "-b", "8192", "-ub", "8192"] };
  }
  const embedding = open && command.program === "llama-embedding" ? open.programs.take(open.files) : undefined;
  if (open && embedding) {
    const path = await embeddingProgram(open.vault, await open.programs.folders());
    if (!path) refused();
    return { at: path, path, env: environment(), check: embedding.check, args: ["--offline", "-m", embedding.file, "-f", "input.txt", "--no-escape", "--embd-output-format", "json", "--embd-separator", "\n", "-c", "8192", "-b", "8192", "-ub", "8192"] };
  }
  const { program, args } = command;
  if (!agents.test(basename(program)) && !script.test(program)) refused();
  const { at, file } = await locate(program, vault);
  const tool = (path: string) => /^(gh|git)(?:\.exe)?$/i.exec(basename(path))?.[1]?.toLowerCase();
  const requested = tool(program);
  if (requested !== tool(file)) refused();
  const ready = (path: string, args: readonly string[]) => ({ at, path, args, env: environment(command.env) });
  if (requested) {
    if (requested === "git" && args.length === 1 && args[0] === "--version") return ready(file, args);
    if (mode !== "run" || "files" in command || !isForgeCredentialProbe(command)) refused();
    return { at, path: file, args, env: Object.assign(environment(), environment(command.env)) };
  }
  let runPath = file, runArgs = args, target = file, cmdArgs = args;
  if (script.test(file)) {
    const node = await locate("node", vault, [dirname(at)]).catch((error: unknown) => {
      if (!(error instanceof Refusal && error.code === "missing")) throw error;
      throw new Refusal("failed", { en: "This program needs Node.js, which was not found on this computer.", zh: "这个程序需要 Node.js，但这台电脑上没有找到。" });
    });
    runPath = node.file;
    runArgs = [file, ...args];
  } else if (/^node(?:\.exe)?$/i.test(basename(file))) {
    const first = args[0];
    if (!first || !script.test(first)) refused();
    const own = await outside(first, vault);
    if (!script.test(own)) refused();
    target = own;
    cmdArgs = args.slice(1);
    runArgs = [own, ...cmdArgs];
  }
  if (cmdArgs.some(word => /^(?:--credentials|--api-key|--min-expiry|print-bearer-token|print-api-key)(?:=|$)/i.test(word) || /^--agent-dir=/i.test(word))) refused();
  if (cmdArgs.includes("auth") && !isPiCheck(cmdArgs)) refused();
  const isPi = [program, at, target].some(path => piName.test(basename(path)) || piPath.test(path))
    || cmdArgs.includes("--agent-dir")
    || cmdArgs.some(word => /^--(?:mode|list-models)(?:=|$)/i.test(word));
  if (isPi) {
    if (mode === "run") {
      if (!matchesArgs(cmdArgs, probes.version)) {
        const scopedModels = cmdArgs[0] === "--agent-dir" && piFolder(cmdArgs[1] ?? "") && matchesArgs(cmdArgs, probes.models, 2);
        if (!scopedModels && !isPiCheck(cmdArgs)) refused();
        await checkPiFolder(cmdArgs[1]!, vault, home);
      }
    } else {
      if (cmdArgs[0] !== "--agent-dir" || !piFolder(cmdArgs[1] ?? "") || cmdArgs.lastIndexOf("--agent-dir") !== 0 || cmdArgs[2] !== "--mode" || cmdArgs[3] !== "rpc" || cmdArgs.slice(4).some(word => /^--(?:mode|list-models)(?:=|$)/i.test(word))) refused();
      await checkPiFolder(cmdArgs[1]!, vault, home);
    }
  }
  return ready(runPath, runArgs);
}

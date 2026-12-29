import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Refusal } from "../../kernel/index.ts";

export const jobFailed = 0x70000001;
const jobBadArgs = 0x70000002;
const jobWaitFailed = 0x70000004;
const jobCreateProcessFailed = 0x70010000;

export function jobFailureReason(code: number): string | null {
  if (code === jobFailed) return "Windows could not create or join its private job";
  if (code === jobBadArgs) return "Windows job helper could not read its arguments";
  if ((code & 0xffff0000) === jobCreateProcessFailed) return "Windows could not start the program (error " + (code & 0xffff) + ")";
  if (code === jobWaitFailed) return "Windows job helper could not read the exit code";
  return null;
}

function brief(error: unknown): string {
  const code = (error as { code?: unknown; killed?: unknown }).code;
  if ((error as { killed?: unknown }).killed) return "csc timed out";
  return typeof code === "number" ? "csc exit " + code : typeof code === "string" ? "csc " + code : "csc did not run";
}

const source = String.raw`using System;
using System.Runtime.InteropServices;
using System.Text;
using System.IO;
using System.Diagnostics;
using System.Security.Principal;

class OrbitJob {
  [StructLayout(LayoutKind.Sequential)]
  struct Startup {
    public int size;
    public IntPtr reserved, desktop, title;
    public int x, y, width, height, columns, lines, fill, flags;
    public short show, length;
    public IntPtr reserved2, input, output, error;
  }
  struct Child { public IntPtr process, thread; public int pid, tid; }
  [DllImport("kernel32")] static extern IntPtr CreateJobObjectW(IntPtr attributes, IntPtr name);
  [DllImport("kernel32")] static extern bool SetInformationJobObject(IntPtr job, int kind, byte[] info, int size);
  [DllImport("kernel32")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32")] static extern IntPtr GetStdHandle(int kind);
  [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CreateProcessW(IntPtr file, StringBuilder argv,
    IntPtr a, IntPtr b, bool inherit, int flags, IntPtr env, IntPtr cwd, ref Startup startup, out Child child);
  [DllImport("kernel32")] static extern int WaitForSingleObject(IntPtr handle, int timeout);
  [DllImport("kernel32")] static extern bool GetExitCodeProcess(IntPtr handle, out int code);

  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int kind, byte[] buffer, int size, out int needed);
  static int Inspect(string operation) {
    string value = Console.ReadLine();
    if (operation == "--owner") {
      byte[] boot = new byte[64]; int needed;
      if (NtQuerySystemInformation(90, boot, boot.Length, out needed) != 0) return 1;
      using (Process p = Process.GetProcessById(Int32.Parse(value))) {
        Console.WriteLine(BitConverter.ToString(boot, 0, 16) + " " + p.StartTime.ToUniversalTime().Ticks);
      }
    } else if (operation == "--index") {
      string path = Encoding.Unicode.GetString(Convert.FromBase64String(value));
      var owner = File.GetAccessControl(path).GetOwner(typeof(SecurityIdentifier));
      if (!owner.Equals(WindowsIdentity.GetCurrent().User)) return 0;
      foreach (var p in Process.GetProcesses()) using (p) {
        string name = p.ProcessName.ToLowerInvariant();
        if (name == "git" || name.StartsWith("git-")) return 0;
      }
      Console.WriteLine("free");
    } else {
      int i = 0;
      while (value != null) {
        string path = Encoding.Unicode.GetString(Convert.FromBase64String(value));
        try { using (File.Open(path, FileMode.Open, FileAccess.Read, FileShare.None)) { } }
        catch (IOException) { Console.WriteLine(i); }
        catch (UnauthorizedAccessException) { Console.WriteLine(i); }
        i++; value = Console.ReadLine();
      }
    }
    return 0;
  }

  static int Main(string[] args) {
    if (args.Length == 1 && args[0] == "--probe") {
      IntPtr probe = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero);
      byte[] limits = new byte[IntPtr.Size == 8 ? 144 : 112];
      BitConverter.GetBytes(0x2000).CopyTo(limits, 16);
      return probe != IntPtr.Zero && SetInformationJobObject(probe, 9, limits, limits.Length)
        && AssignProcessToJobObject(probe, GetCurrentProcess()) ? 0 : 1;
    }
    if (args.Length == 1 && (args[0] == "--owner" || args[0] == "--index" || args[0] == "--files")) {
      try { return Inspect(args[0]); } catch { return 1; }
    }
    const int failure = ${jobFailed};
    IntPtr job = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero);
    byte[] extendedLimits = new byte[IntPtr.Size == 8 ? 144 : 112];
    const int killOnClose = 0x2000;
    BitConverter.GetBytes(killOnClose).CopyTo(extendedLimits, 16);
    if (job == IntPtr.Zero || !SetInformationJobObject(job, 9, extendedLimits, extendedLimits.Length)
      || !AssignProcessToJobObject(job, GetCurrentProcess())) return failure;
    Startup streams = new Startup();
    streams.size = Marshal.SizeOf(streams);
    streams.flags = 0x100;
    streams.input = GetStdHandle(-10);
    streams.output = GetStdHandle(-11);
    streams.error = GetStdHandle(-12);
    string line = Environment.CommandLine.TrimStart();
    int end = line[0] == '"' ? line.IndexOf('"', 1) + 1 : line.IndexOf(' ');
    Child child;
    if (args.Length == 0 || end <= 0) return ${jobBadArgs};
    if (!CreateProcessW(IntPtr.Zero, new StringBuilder(line.Substring(end).TrimStart()),
      IntPtr.Zero, IntPtr.Zero, true, 0x08000000, IntPtr.Zero, IntPtr.Zero, ref streams, out child))
      return unchecked((int)(0x70010000u | ((uint)Marshal.GetLastWin32Error() & 0xFFFFu)));
    int code;
    return WaitForSingleObject(child.process, -1) == 0 && GetExitCodeProcess(child.process, out code) ? code : ${jobWaitFailed};
  }
}`;

const remove = (folder: string) => rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });

async function compile() {
  const root = process.env.SystemRoot;
  if (!root) throw new Error("Missing Windows system root");
  const folder = await mkdtemp(join(tmpdir(), "orbit-job-"));
  try {
    const file = join(folder, "job.cs");
    await writeFile(file, source, { flag: "wx" });
    const compiler = join(root, "Microsoft.NET", process.arch === "ia32" ? "Framework" : "Framework64", "v4.0.30319", "csc.exe");
    await promisify(execFile)(compiler, ["/noconfig", "/nologo", "/reference:System.dll", "/target:exe", "/out:job.exe", "job.cs"], {
      cwd: folder, timeout: 60_000, windowsHide: true, maxBuffer: 65536,
      env: { SystemRoot: root, TEMP: folder, TMP: folder },
    });
    return await readFile(join(folder, "job.exe"));
  } finally { await remove(folder); }
}

class JobImage {
  #compiling: Promise<Buffer> | undefined;
  #why = "csc.exe did not run";

  get(): Promise<Buffer> {
    return this.#compiling ??= compile().catch(error => {
      this.#compiling = undefined;
      this.#why = brief(error);
      throw new Refusal("off", {
        en: "Windows could not prepare a private job for this program. Check that the .NET Framework compiler (csc.exe) is available.",
        zh: "Windows 无法为这个程序准备专用作业，请检查 .NET Framework 编译器（csc.exe）是否可用。",
      }, this.#why);
    });
  }

  get why() { return this.#why; }
}

const executable = new JobImage();
let probe: Promise<boolean> | undefined;

export function jobsAvailable(): Promise<boolean> {
  return probe ??= (async () => {
    try {
      const image = await executable.get();
      const folder = await mkdtemp(join(tmpdir(), "orbit-job-"));
      try {
        const file = join(folder, "job.exe");
        await writeFile(file, image, { flag: "wx" });
        await promisify(execFile)(file, ["--probe"], { timeout: 5000, windowsHide: true, env: { SystemRoot: process.env.SystemRoot } });
        return true;
      } finally { await remove(folder); }
    } catch { return false; }
  })();
}

export async function windowsJob() {
  const image = await executable.get();
  const folder = await mkdtemp(join(tmpdir(), "orbit-job-"));
  const file = join(folder, "job.exe");
  try {
    await writeFile(file, image, { flag: "wx" });
    return { file, close: () => remove(folder) };
  } catch (error) {
    await remove(folder);
    throw error;
  }
}

export async function inspectWindows(mode: "--owner" | "--index" | "--files", values: readonly string[], signal?: AbortSignal) {
  const job = await windowsJob();
  try {
    const task = promisify(execFile)(job.file, [mode], {
      timeout: 5000, windowsHide: true, encoding: "utf8", env: { SystemRoot: process.env.SystemRoot },
      ...signal && { signal },
    });
    const lines = mode === "--owner" ? values : values.map(value => Buffer.from(value, "utf16le").toString("base64"));
    task.child.stdin!.end(lines.join("\n") + "\n");
    return (await task).stdout.trim();
  } finally { await job.close(); }
}

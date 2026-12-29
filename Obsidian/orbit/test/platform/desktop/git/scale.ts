import { execFile } from "node:child_process";
import type { lab } from "./lab.ts";

export const paths = Array.from({ length: 1501 }, (_, i) => "notes/" + (i % 40) + "/page-" + i + ".md");

export async function populate(repo: Awaited<ReturnType<typeof lab>>, count: number, parent?: string) {
  const data: string[] = [];
  const put = (path: string, serial: number) => {
    const body = "version " + serial + "\n" + path + "\n";
    data.push("M 100644 inline " + path + "\ndata " + Buffer.byteLength(body) + "\n" + body + "\n");
  };
  for (let i = 0; i < count; i++) {
    const serial = i + (parent ? 20000 : 0);
    const who = "Author " + (serial % 5) + " <person" + (serial % 5) + "@example.invalid> " + (1700000000 + serial) + " +0000";
    data.push("commit refs/heads/main\ncommitter " + who + "\ndata 4\nedit\n");
    if (i === 0 && parent) data.push("from " + parent + "\n");
    if (serial === 0) for (const path of paths) put(path, serial);
    else put(paths[serial % paths.length]!, serial);
    data.push("\n");
  }
  data.push("done\n");
  await new Promise<void>((resolve, reject) => {
    const child = execFile("git", ["fast-import", "--quiet", "--done"], { cwd: repo.root, env: repo.env, timeout: 60000 },
      error => error ? reject(error) : resolve());
    child.stdin!.on("error", reject);
    child.stdin!.end(data.join(""));
  });
  return repo.git("rev-parse", "HEAD");
}

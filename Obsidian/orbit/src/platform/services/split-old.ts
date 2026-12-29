import type { App } from "obsidian";
import type { Files } from "../../kernel/index.ts";
import type { PreviousSplit } from "../../contracts/split.ts";

export async function readPrevious(app: App, files: Pick<Files, "read">): Promise<PreviousSplit> {
  const { adapter, configDir } = app.vault;
  const base = (configDir || ".obsidian") + "/plugins/orbit-split-explorer";
  const read = async (path: string) => (await adapter.stat(path))?.type === "file" ? adapter.read(path) : null;
  const load = (suffix: string): unknown => app.loadLocalStorage("split-explorer-" + suffix);
  const id = load("device"), account = load("sections-account");
  const device = typeof id === "string" && /^[a-f0-9]{6,16}$/.test(id) ? id : null;
  const sections = [load("sections")];
  if (typeof account === "string" && /^[a-z\d][a-z\d-]{0,38}$/.test(account)) sections.unshift(load("sections:" + account));
  async function* history() {
    const list = async (dir: string) => (await adapter.stat(dir))?.type === "folder" ? adapter.list(dir) : { files: [], folders: [] };
    const dirs = [".split-explorer-history"];
    for (const root of ["Collaboration/log/explorer", "Orbit/data/explorer"]) {
      for (const path of (await list(root)).folders) if (path.startsWith(root + "/") && /^\d{4}-\d{2}$/.test(path.slice(root.length + 1))) dirs.push(path);
    }
    for (const dir of dirs) for (const path of (await list(dir)).files) {
      if (!path.startsWith(dir + "/") || !/^(?:\d{4}-\d{2}-)?[a-f0-9]{6,16}\.jsonl$/.test(path.slice(dir.length + 1))) continue;
      yield { path, text: dir.startsWith("Collaboration/") ? await files.read(path) : await adapter.read(path) };
    }
  }
  return {
    settings: await read(base + "/data.json"), scope: load("scope"), sections, device,
    pending: device ? await read(base + "/pending-drop-" + device + ".jsonl") : null,
    own: load("own-history"), history: history(),
  };
}

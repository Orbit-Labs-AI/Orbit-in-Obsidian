import { isUtf8 } from "node:buffer";
import { GITHUB_LOGIN } from "../../../contracts/identity.ts";
import type { DeviceSummary } from "../../../contracts/transfer.ts";
import { earlier } from "../../../shared/old-devices.ts";
import { oldTeamLayouts } from "../../../shared/old.ts";
import type { GitRepository } from "../git/index.ts";
import { Trouble } from "./trouble.ts";

const evidence = oldTeamLayouts.flatMap(([root, config, state]) => root !== "Collaboration" ? [] : [
  root + "/" + config + "team.json", root + "/" + config + "members.json",
  root + "/" + state + "devices", root + "/" + state + "accounts",
]);

export async function verifyRetirement(repo: GitRepository, tip: string, view: DeviceSummary, now: number, signal: AbortSignal) {
  const paths: string[] = [], specs: { oid: string }[] = [];
  const folders = new Map<string, string[]>();
  for await (const { path, mode, oid } of repo.tree(tip, signal, evidence)) {
    if (mode !== "100644" || paths.length >= 4096) throw new Trouble("policy");
    const cut = path.lastIndexOf("/"), name = path.slice(cut + 1), parent = path.slice(0, cut);
    if (name === "README.md" || name === ".DS_Store") continue;
    const list = folders.get(parent) ?? [];
    list.push(path);
    folders.set(parent, list);
    paths.push(path);
    specs.push({ oid });
  }
  const contents = new Map<string, string>();
  let index = 0, total = 0;
  for await (const blob of repo.objects(specs, { signal, maxBytes: 1_048_576 })) {
    if (blob?.type !== "blob" || blob.truncated || blob.oid !== specs[index]?.oid || !isUtf8(blob.bytes)) throw new Trouble("policy");
    total += blob.bytes.length;
    if (total > 32 * 1024 * 1024) throw new Trouble("policy");
    contents.set(paths[index++]!, blob.bytes.toString());
  }
  if (contents.size !== paths.length) throw new Trouble("policy");
  const members = new Set<string>(), problems = new Set<string>(), unread = new Set(paths);
  const { old } = await earlier({
    async read(path) { unread.delete(path); return contents.get(path) ?? null; },
    async list(folder) { return folders.get(folder) ?? []; },
  }, now, members, problems, GITHUB_LOGIN);
  const moved = view.devices.filter(device => device.is === "moved");
  const people = new Set(moved.map(device => device.person));
  if (unread.size || problems.size || !members.size || [...members].some(person => !people.has(person))) throw new Trouble("policy");
  for (const row of old.values()) {
    if (!people.has(row.person)) throw new Trouble("policy");
    if (row.is === "silent") continue;
    if (!moved.some(device => device.person === row.person && device.old.includes(row.device) &&
        device.seen && row.seen && Date.parse(device.seen) >= Date.parse(row.seen))) throw new Trouble("policy");
  }
}

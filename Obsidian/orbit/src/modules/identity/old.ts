import { GITHUB_LOGIN, oldNameWriter, type earlierNames } from "../../contracts/identity.ts";
import type { OldKind } from "../../contracts/old-records.ts";
import { histories, oldAuthor, oldVersions } from "../../shared/old-journal.ts";
import { isOldMarker, oldFolderMarker, plain, UUID } from "../../shared/old.ts";

const folderMap = /^(?:Collaboration|Agent\/collaboration)\/(?:team\/folders|member-folders)\/([^/]+)\.json$/;
const folderProblem = (path: string) => ({ private: true, unread: true, remark: { is: "folder", path, says: {
  zh: "旧成员文件夹的标记和登记信息不匹配。请核对原文件夹。", en: "The earlier member folder could not be matched to its registration. Check the original folder.",
} } });
const roster = /^(?:Collaboration\/(?:team\/)?|Agent\/collaboration\/)members\.json$/;
const valid = (name: unknown): name is string => typeof name === "string" && name.length <= 80 && !!name.trim() && !/[\x00-\x1f]/.test(name);
const says = { zh: "无法核实旧版作者名。设备信任和成员权限保持不变。", en: "This old byline could not be verified. Device trust and membership are unchanged." };

export const oldNames: OldKind<typeof earlierNames> = {
  writer: oldNameWriter, feature: "identity.alias", accepts: (path, event) => event === "member" || roster.test(path) || isOldMarker(path) || folderMap.test(path),
  async *read(source) {
    if (source.edition !== "team") return;
    const labels = new Map<string, { place: string; label: string }>();
    for await (const file of source.files(path => roster.test(path))) {
      let raw: unknown;
      try { raw = JSON.parse(file.text); } catch { raw = null; }
      if (!plain(raw) || raw.schema !== 1 || !Array.isArray(raw.members)) {
        yield { private: true, unread: true, remark: { is: "name", says, path: file.path, words: file.text } };
        continue;
      }
      for (const row of raw.members) {
        if (plain(row) && typeof row.id === "string" && GITHUB_LOGIN.test(row.id)) {
          labels.set(row.id, { place: file.path, label: valid(row.label) ? row.label.trim() : row.id });
        } else yield { private: true, unread: true, remark: { is: "name", says, path: file.path, words: JSON.stringify(row) } };
      }
    }
    const folders = new Map<string, { own?: string; weekly?: string }>();
    const matched = new Set<string>();
    const markers = new Map<string, { login: string; token: string; kind: "member" | "weekly" }>();
    for await (const { path, text } of source.files(path => isOldMarker(path) && !source.private(path))) {
      let raw: unknown;
      try { raw = JSON.parse(text); } catch { yield folderProblem(path); continue; }
      if (!plain(raw) || raw.schema !== 1 || typeof raw.login !== "string" || !GITHUB_LOGIN.test(raw.login) ||
        typeof raw.token !== "string" || !UUID.test(raw.token) || raw.kind !== "member" && raw.kind !== "weekly") {
        yield folderProblem(path); continue;
      }
      markers.set(path, { login: raw.login, token: raw.token, kind: raw.kind });
    }
    for await (const { path, text } of source.files(path => folderMap.test(path))) {
      let raw: unknown;
      try { raw = JSON.parse(text); } catch { yield folderProblem(path); continue; }
      const login = folderMap.exec(path)![1]!;
      if (!plain(raw) || raw.schema !== 1 || raw.login !== login || !GITHUB_LOGIN.test(login) || !plain(raw.folders) || !labels.has(login)) {
        yield folderProblem(path); continue;
      }
      const found = folders.get(login) ?? {};
      for (const kind of ["member", "weekly"] as const) {
        const entry = raw.folders[kind];
        if (!plain(entry) || entry.pending || typeof entry.path !== "string" || entry.path.length > 1_000 || !entry.path) {
          yield folderProblem(path); continue;
        }
        const marker = entry.path + "/" + oldFolderMarker, verified = markers.get(marker);
        if (!verified || verified.login !== login || verified.kind !== kind || verified.token !== raw.token) {
          yield folderProblem(path); continue;
        }
        const which = kind === "member" ? "own" : "weekly";
        if (found[which] && found[which] !== entry.path) { yield folderProblem(path); continue; }
        found[which] = entry.path;
        matched.add(marker);
      }
      folders.set(login, found);
    }
    for (const path of markers.keys()) if (!matched.has(path)) yield folderProblem(path);
    const events = await histories(source, "member");
    for (const id of new Set([...labels.keys(), ...events.keys()])) {
      const record = labels.get(id), group = events.get(id), state = group && oldVersions(group), head = state?.heads[0];
      const name = state?.values.label ?? record?.label, aliases = state?.values.aliases ?? [];
      if (!GITHUB_LOGIN.test(id) || !valid(name) || !Array.isArray(aliases) || aliases.length > 100 || !aliases.every(valid) ||
          group && (!head || state?.conflicts.size || state?.values.owner !== id || group.some(event => event.actor !== id))) {
        yield { private: true, unread: true, remark: { is: "name", says, id, path: group?.[0]?.path ?? record!.place } };
        continue;
      }
      const signed = head ? oldAuthor(source, head) : {};
      const device = source.device?.edition === "team" && source.device.login === id ? source.device.ids.find(id => UUID.test(id)) : undefined;
      yield { key: id, record: { from: "team/member", place: head?.path ?? record!.place, ...signed, made: signed,
        values: { label: name.trim(), aliases: [...new Set(aliases)], ...(device && { device }), ...folders.get(id) } } };
    }
  },
};

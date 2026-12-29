import {
  ambiguousPart, decideDeletions, deletionDecided, deletionLimit, guardModule, keptVersions, oldFolder, pathPrivacy, policyChanged, privateFolder, setupFolder,
  type Guard, type GuardReason,
} from "../../contracts/guard.ts";
import { excludedFolders } from "../../contracts/document.ts";
import { deviceSettings, implement, personSettings, Refusal, settings, type Context } from "../../kernel/index.ts";
import { Side } from "./side.ts";

function policy(context: Context) {
  const team = context.workspace.kind === "team", folders = new Set<string>(), excluded = new Set<string>();
  const base = context.get(settings, "guard");
  const normalize = (path: string) => path.replaceAll("\\", "/").normalize("NFC").toLowerCase();
  if (context.get(settings, "document")?.values[excludedFolders.id] == null)
    for (const folder of excludedFolders.normal) excluded.add(normalize(folder));
  let known = !team || base?.values[privateFolder.id] != null, limit: number = deletionLimit.normal;
  function add(key: string, value: unknown) {
    if (value == null) return;
    if (key === excludedFolders.id && Array.isArray(value)) {
      for (const folder of value) if (typeof folder === "string") excluded.add(normalize(folder));
    } else if (key === "lifecycle.archive-folder" && typeof value === "string" && value) excluded.add(normalize(value));
    else if (key === privateFolder.id) {
      const name = oldFolder(value);
      if (name === undefined) known = false;
      else if (name) folders.add(name.normalize("NFC").toLowerCase());
    } else if (key === deletionLimit.id) limit = Math.min(limit, typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0);
  }
  for (const module of ["guard", "document", "lifecycle"]) {
    const me = personSettings(module, !team, context.me);
    const solo = team && context.keptSoloSettings && context.get(settings, module + "@me");
    for (const row of [context.get(settings, module), solo, me && context.get(settings, me), context.get(deviceSettings, module)]) {
      if (!row) continue;
      for (const [key, value] of Object.entries(row.values)) add(key, value);
      for (const rival of row.$.open) {
        if (rival.is === "other-value") add(rival.field.slice("values/".length), rival.value);
        else if (module === "guard") known = false;
      }
    }
  }
  return { team, folder: known ? "" : null, additional: [...folders].sort(), limit, excluded: [...excluded].sort() };
}

export default implement(guardModule, context => {
  let teamStamp = context.newest(settings), localStamp = context.newest(deviceSettings), rules = policy(context);
  let announced = rules, generation = 0, lookup: Parameters<Guard["ignoresChanged"]>[0];
  const current = () => {
    const team = context.newest(settings), local = context.newest(deviceSettings);
    if (team !== teamStamp || local !== localStamp) {
      rules = policy(context);
      teamStamp = team;
      localStamp = local;
    }
    return rules;
  };
  const changed = () => {
    generation++;
    for (const side of [going, coming]) side.forget();
    context.emit(policyChanged, null);
  };
  const refresh = () => {
    const updated = current();
    if (JSON.stringify(updated) === JSON.stringify(announced)) return;
    announced = updated;
    changed();
  };
  const privacy: Guard["privacy"] = (path, ignored = lookup ? lookup(path) : false) => context.signal.aborted ? "unknown" : pathPrivacy(path, { ...current(), ignored });
  const now = { get rules() { return rules; }, get generation() { return generation; }, privacy };
  const going = new Side(context, now, "going"), coming = new Side(context, now, "coming", going);
  for (const table of [settings, deviceSettings]) context.live(table, { where: row => /^(guard|document|lifecycle)(@|$)/.test(row.id) }, refresh);
  changed();

  return {
    gives: { "guard.check": {
      get generation() { return generation; }, get limit() { return rules.limit; }, privacy,
      excluded(path) {
        const clean = path.replaceAll("\\", "/").normalize("NFC").toLowerCase();
        return context.signal.aborted || privacy(clean, false) === "private" ||
          clean.split("/").some(part => ambiguousPart(part) || /^(?:archive|archived|archives|归档)$/.test(part)) ||
          rules.excluded.some(folder => clean === folder || clean.startsWith(folder + "/"));
      },
      async beforeWrite(path, previous, reason) { await context.use(keptVersions).keep(path, previous, reason); },
      ignoresChanged(read) { lookup = read; changed(); },
      delivered(direction) { (direction === "going" ? going : coming).delivered(); },
      going: going.check, coming: coming.check,
    } },
    operations: {
      listKept: ({ offset = 0 }) => context.use(keptVersions).list(offset),
      showKept: ({ id, offset = 0 }) => context.use(keptVersions).show(id, offset),
      restoreKept: { run: ({ id }, turn) => context.use(keptVersions, turn).restore(id, turn.signal) },
      guardStatus({ offset = 0 }, eye) {
        const sides = [going, coming], counts = new Map<GuardReason, number>();
        for (const why of sides.flatMap(side => side.reasons)) counts.set(why, (counts.get(why) ?? 0) + 1);
        return {
          counts: [...counts].map(([why, count]) => ({ why, count })),
          limit: rules.limit, setup: rules.team && rules.folder === null ? setupFolder : null,
          held: eye.by.agent ? [] : sides.flatMap(side => side.held(offset)),
          git: { zh: "Git 同步和备份收发前都会检查私有文件和删除。", en: "Git sync and backup check private files and deletions in both directions." },
          obsidianSync: { zh: "Orbit 无法拦截 Obsidian Sync 的传输或删除。请在 Obsidian Sync 中排除私有文件夹。", en: "Orbit cannot stop Obsidian Sync from sending files or deletions. Exclude private folders in Obsidian Sync." },
          none: { zh: "未启用同步时，不会传输文件。", en: "Without sync, no files are transferred." },
          waiting: eye.by.agent ? [] : sides.flatMap(side => side.waiting(offset)),
        };
      },
      decideDeletions: { async run({ batch, action }, turn) {
        const announce = () => context.emit(deletionDecided, null, turn);
        const requested = going.decide(batch, action, announce) ?? coming.decide(batch, action, announce);
        if (requested === undefined) throw new Refusal("stale", decideDeletions.refuses!["stale"]!);
        return { requested };
      } },
    },
  };
});

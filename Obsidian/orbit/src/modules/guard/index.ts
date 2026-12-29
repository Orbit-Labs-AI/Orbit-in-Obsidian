import {
  decideDeletions, deletionDecided, deletionLimit, guardModule, guardReasons, pathPrivacy, privateFolder,
  setupFolder, validFolder, type Guard, type GuardReason, type Moving,
} from "../../contracts/guard.ts";
import { digest, implement, Refusal, settings, type Context, type Of } from "../../kernel/index.ts";

type Direction = keyof Guard;
type Decision = Of<typeof decideDeletions.input>["action"];
type Loss = { path: string; device: string | null; version: string | undefined; record: boolean };
interface Review {
  batch: string;
  policy: string;
  direction: Direction;
  since: string;
  why: "many" | "unexpected";
  files: Map<string, Loss>;
  order: readonly Loss[];
  decided: Decision | null;
}

const sharedRecord = (path: string) => /^Orbit\/log\//i.test(path) ||
  (/^(?:Agent\/)?Collaboration\//i.test(path) && !path.endsWith(".tmp"));

function policy(context: Context) {
  const team = context.workspace.kind === "team", row = context.get(settings, "guard");
  const folder = row?.values[privateFolder.id] ?? (team ? null : "");
  const additional = [context.setting(privateFolder)];
  const limits: unknown[] = [context.setting(deletionLimit), row?.values[deletionLimit.id] ?? deletionLimit.normal];
  let known = validFolder(folder);
  for (const other of row?.$.open ?? []) {
    if (other.is !== "other-value") known = false;
    else if (other.field === "values/" + privateFolder.id) {
      if (validFolder(other.value)) additional.push(other.value);
      else known = false;
    } else if (other.field === "values/" + deletionLimit.id) limits.push(other.value);
  }
  const limit = Math.min(...limits.map(n => typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : 0), deletionLimit.normal);
  return { folder: known && validFolder(folder) && additional.every(validFolder) ? folder : null, additional, limit };
}

export default implement(guardModule, context => {
  const reviews = new Map<Direction, Review>();
  let next = 0;
  const current = (rules: ReturnType<typeof policy>) => {
    const key = JSON.stringify(rules);
    return [...reviews.values()].filter(one => one.policy === key);
  };

  const check = (direction: Direction): Guard["going"] => async (files: readonly Moving[], signal) => {
    signal.throwIfAborted();
    context.signal.throwIfAborted();
    const rules = policy(context), held = new Map<string, GuardReason>(), missing = new Map<string, Loss>();
    const outgoing = direction === "going", old = reviews.get(direction);
    const key = JSON.stringify(rules);
    let unexpected = false, overlapping = false, same = old?.policy === key;
    for (const [i, file] of files.entries()) {
      if (i && i % 512 === 0) {
        await context.work.breathe();
        signal.throwIfAborted();
        context.signal.throwIfAborted();
      }
      const { path, ignored, tracked, gone, version } = file;
      const privacy = pathPrivacy(path, { ...rules, ignored });
      if (privacy === "private") held.set(path, tracked ? "shared-before" : ignored ? "excluded" : "private");
      else if (privacy === "unknown" && outgoing) held.set(path, "unknown");
      else if (gone) {
        const record = sharedRecord(path);
        if (record && file.byOrbit && version) continue;
        const device = file.device ?? (outgoing ? context.device : null), previous = old?.files.get(path);
        missing.set(path, { path, device, version, record });
        unexpected ||= record;
        overlapping ||= !!previous;
        same &&= !!version && previous?.version === version && previous.device === device;
      }
    }
    if (old !== reviews.get(direction) || key !== JSON.stringify(policy(context)))
      throw new Refusal("changed", { en: "The sync rules changed. Check again.", zh: "同步规则已变化，请重新检查。" });
    same &&= old?.files.size === missing.size;
    if (same && old?.decided) {
      reviews.delete(direction);
      if (old.decided === "restore") for (const path of missing.keys()) held.set(path, "restore");
    } else if (unexpected || missing.size > rules.limit || overlapping) {
      const why = unexpected ? "unexpected" : "many";
      if (!same) {
        const since = new Date(context.now()).toISOString();
        const batch = digest([context.device, direction, since, ++next].join(":"));
        reviews.set(direction, { batch, direction, since, why, policy: key, files: missing, order: [...missing.values()], decided: null });
      }
      for (const path of missing.keys()) held.set(path, why);
    } else reviews.delete(direction);
    return held;
  };

  return {
    gives: { "guard.check": { going: check("going"), coming: check("coming") } },
    operations: {
      guardStatus({ offset = 0 }) {
        const rules = policy(context);
        return {
          limit: rules.limit, setup: rules.folder === null ? setupFolder : null,
          git: { zh: "Git 同步和备份会先检查私有文件和删除。", en: "Git sync and backup check private files and deletions before sending." },
          obsidianSync: { zh: "Orbit 无法拦截 Obsidian Sync 的传输或删除。请在 Obsidian Sync 中排除私有文件夹。", en: "Orbit cannot stop Obsidian Sync from sending files or deletions. Exclude private folders in Obsidian Sync." },
          none: { zh: "未启用同步时，不会传输文件。", en: "Without sync, no files are transferred." },
          waiting: current(rules).map(({ batch, direction, since, order, why, decided }) => ({
            batch, direction, since, count: order.length, says: guardReasons[why], decided,
            files: order.slice(offset, offset + 100).map(({ path, device, record }) => ({ path, device, record })),
          })),
        };
      },
      decideDeletions: { async run({ batch, action }, turn) {
        const review = current(policy(context)).find(one => one.batch === batch);
        if (!review || review.decided) throw new Refusal("stale", decideDeletions.refuses!["stale"]!);
        review.decided = action;
        try { context.emit(deletionDecided, null, turn); }
        catch (error) { review.decided = null; throw error; }
        return { requested: review.files.size };
      } },
    },
  };
});

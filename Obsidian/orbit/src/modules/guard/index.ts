import {
  guardModule, pathPrivacy, privateFolder, validFolder, type GuardReason, type Moving,
} from "../../contracts/guard.ts";
import { implement, settings, type Context } from "../../kernel/index.ts";

function policy(context: Context) {
  const team = context.workspace.kind === "team", row = context.get(settings, "guard");
  const folder = row?.values[privateFolder.id] ?? (team ? null : "");
  const additional = [context.setting(privateFolder)];
  let known = validFolder(folder);
  for (const other of row?.$.open ?? []) {
    if (other.is !== "other-value") known = false;
    else if (other.field === "values/" + privateFolder.id) {
      if (validFolder(other.value)) additional.push(other.value);
      else known = false;
    }
  }
  return { folder: known && validFolder(folder) ? folder : null, additional };
}

export default implement(guardModule, context => {
  async function check(files: readonly Moving[], signal: AbortSignal) {
    signal.throwIfAborted();
    context.signal.throwIfAborted();
    const rules = policy(context), held = new Map<string, GuardReason>();
    for (const { path, ignored, tracked } of files) {
      const privacy = pathPrivacy(path, { ...rules, ignored });
      if (privacy === "private") held.set(path, tracked ? "shared-before" : ignored ? "excluded" : "private");
      else if (privacy === "unknown") held.set(path, "unknown");
    }
    return held;
  }
  return { gives: { "guard.check": { going: check, coming: check } } };
});

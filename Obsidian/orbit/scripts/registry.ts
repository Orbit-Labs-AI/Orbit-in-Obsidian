import { isEntryPoint } from "./entry.ts";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

const rootDir = resolve(import.meta.dirname, "../../..");

function formatLoadError(error: unknown): string {
  const code = typeof error === "object" && error !== null && "code" in error ? (error as { code?: unknown }).code : undefined;
  const message = error instanceof Error ? error.message : String(error);
  if (code === "ERR_MODULE_NOT_FOUND" && /Cannot find package ['"]typescript['"]/.test(message)) {
    return "registry: dependencies are not installed (missing package typescript); run npm ci first";
  }
  return message;
}

async function main() {
  const started = performance.now();
  const { values } = parseArgs({
    options: {
      release: { type: "boolean", default: false },
      full: { type: "boolean", default: false },
      show: { type: "boolean", default: false },
      takeover: { type: "boolean", default: false },
      "renamed-lives-on": { type: "boolean", default: false },
      all: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      proof: { type: "string" },
    },
    allowPositionals: false,
  });

  const [{ formatFeature }, { loadRepoRegistry }] = await Promise.all([
    import("./registry/check.ts"),
    import("./registry/repo.ts"),
  ]);

  if (values["renamed-lives-on"]) {
    const { result } = await loadRepoRegistry(rootDir, { release: values.release, full: values.full });
    for (const row of result.renamedLivesOn) console.log(JSON.stringify(row));
    return;
  }

  if (values.release && values.proof === undefined) {
    const { result, errors } = await loadRepoRegistry(rootDir, { release: true, full: values.full });
    const limit = values.all ? errors.length : 20;
    const blockers = errors.filter(line => !line.endsWith("; no passing test proves it"));
    console.error("registry: --release needs a kept round of this commit; no passing test proves it without one: make one with `node Obsidian/orbit/scripts/test.ts --out DIR` (join shares with `--join`), then run again with `--proof DIR`.");
    for (const line of blockers.slice(0, limit)) console.error(line);
    if (blockers.length > limit) console.error(`${blockers.length - limit} more; pass --all to list every error`);
    if (values.all && result.renamedLivesOn.length) {
      console.error(`renamed lives-on rows requiring audit (${result.renamedLivesOn.length}):`);
      for (const row of result.renamedLivesOn) {
        const succ = Array.isArray(row.successor) ? row.successor.join(", ") : row.successor;
        console.error(`  ${row.old} -> ${succ} [reader: ${row.reader}; test: ${row.test}]`);
      }
    }
    process.exitCode = 1;
    return;
  }

  const { summary, result, errors } = await loadRepoRegistry(rootDir, {
    release: values.release,
    full: values.full,
    ...(values.proof === undefined ? {} : { proof: values.proof }),
  });
  const ms = Math.round(performance.now() - started);

  if (!errors.length) {
    if (values.takeover) {
      for (const row of result.takeover) console.log(JSON.stringify(row));
    } else if (values.show) {
      console.log(result.rows.map(formatFeature).join("\n\n"));
    } else if (values.json) {
      console.log(JSON.stringify({ ...summary, ms, rows: result.rows }, null, 2));
    } else {
      console.log(
        `registry: ${summary.modulesLoaded}/${summary.modulesTotal} modules, ${summary.features} features (${summary.proven} proven, ${summary.tested} tested, ${summary.open} open), ${summary.originsOwned}/${summary.originsTotal} origins (${summary.originsUnmapped} unmapped), ${summary.releasedClaimed}/${summary.releasedTeam} released claimed (${summary.releasedLive} live), ${summary.awaitedPersonal} personal awaited, ${summary.words} words — ok (${ms} ms)`,
      );
      const missingPlatforms = Object.entries(summary.platformsMissingByModule).map(([mod, count]) => `${mod} ${count}`);
      if (missingPlatforms.length) console.log(`missing platforms (${summary.platformsMissing}): ${missingPlatforms.join(", ")}`);
      const unclaimed = Object.entries(summary.unclaimedByPlugin).map(([plugin, count]) => `${plugin} ${count}`);
      if (unclaimed.length) console.log(`unclaimed dev.23: ${unclaimed.join(", ")}`);
      if (result.renamedLivesOn.length) {
        if (values.all) {
          console.log(`renamed lives-on (${result.renamedLivesOn.length}):`);
          for (const row of result.renamedLivesOn) {
            const succ = Array.isArray(row.successor) ? row.successor.join(", ") : row.successor;
            console.log(`  ${row.old} -> ${succ} [reader: ${row.reader}; test: ${row.test}]`);
          }
        } else {
          console.log(`renamed lives-on: ${result.renamedLivesOn.length} (pass --renamed-lives-on to list)`);
        }
      }
      console.log(`proof: ${summary.proofReader}`);
    }
    return;
  }

  console.error(`registry: ${errors.length} error(s) in ${ms} ms (proof: ${summary.proofReader})`);
  const limit = values.all ? errors.length : 20;
  for (const line of errors.slice(0, limit)) console.error(line);
  if (errors.length > limit) console.error(`${errors.length - limit} more; pass --all to list every error`);
  process.exitCode = 1;
}

if (isEntryPoint(import.meta)) {
  main().catch(error => {
    console.error(formatLoadError(error));
    process.exitCode = 2;
  });
}

import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { formatFeature } from "./registry/check.ts";
import { loadRepoRegistry } from "./registry/repo.ts";

const rootDir = resolve(import.meta.dirname, "../../..");

async function main() {
  const started = performance.now();
  const { values } = parseArgs({
    options: {
      release: { type: "boolean", default: false },
      full: { type: "boolean", default: false },
      show: { type: "boolean", default: false },
      takeover: { type: "boolean", default: false },
      all: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
    },
    allowPositionals: false,
  });

  const { summary, result, errors } = await loadRepoRegistry(rootDir, {
    release: values.release,
    full: values.full,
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
        `registry: ${summary.modulesLoaded}/${summary.modulesTotal} modules, ${summary.features} features (${summary.proven} proven, ${summary.tested} tested, ${summary.open} open), ${summary.originsOwned}/${summary.originsTotal} origins, ${summary.releasedClaimed}/${summary.releasedTeam} released claimed (${summary.releasedLive} live), ${summary.awaitedPersonal} personal awaited, ${summary.words} words — ok (${ms} ms)`,
      );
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

if (import.meta.main) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  });
}

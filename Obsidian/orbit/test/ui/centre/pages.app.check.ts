// Every page of the program at rest: node test/ui/centre/pages.app.check.ts [wide|phone] [zh|en] [folder for pictures]
import { join } from "node:path";
import { places, Stand } from "./stand.ts";

export const appParts = ["wide", "phone"] as const;
const [form = appParts[0], language = "en", shots] = process.argv.slice(2) as [(typeof appParts)[number]?, ("zh" | "en")?, string?];
const stand = await Stand.open(language, shots && join(shots, `${language}-${form}-`)), began = Date.now();
let failed = 0;
try {
  await stand.start(language);
  await stand.size(form);
  console.log(`stands after ${Date.now() - began} ms`);
  for (const place of places) {
    const name = place.id.replace("/", "-");
    try { await stand.go(place); await stand.hand.picture(name); }
    catch (error) { failed += 1; console.log(`${place.id}: ${String(error).slice(0, 500)}`); await stand.hand.picture("wrong-" + name).catch(() => {}); }
  }
  console.log(`done after ${Date.now() - began} ms`, stand.app.host.consoleErrors.slice(0, 4).join("\n").slice(0, 900));
} finally { await stand.app.close(); }
process.exit(failed ? 1 : 0);

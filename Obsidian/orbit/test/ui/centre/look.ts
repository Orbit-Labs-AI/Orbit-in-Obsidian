// Pictures of the pages in the real Obsidian, filled like a vault after half a year: node test/ui/centre/look.ts zh board/list,dialog/* desk,desk-dark,tablet,phone,phone-dark FOLDER
import { join } from "node:path";
import { allPlaces, Full, windows } from "./full.ts";

const [language = "zh", which = "board/list", sizes = "desk,desk-dark,tablet,phone,phone-dark", folder = process.env.ORBIT_GATE_OUT!] = process.argv.slice(2) as ["zh" | "en" | undefined, string | undefined, string | undefined, string | undefined];
const stand = await Full.open(language, join(folder, language + "-"), 900_000), asked = which.split(",");
let failed = 0;
try {
  await stand.start(language);
  for (const size of sizes.split(",")) {
    const [device, dark] = size.split("-") as [keyof typeof windows, "dark"?];
    await stand.fit(device, windows[device][0], windows[device][1], dark !== undefined);
    for (const place of allPlaces.filter(({ id }) => asked.some(one => id === one || one.endsWith("*") && id.startsWith(one.slice(0, -1))))) {
      const name = `${place.id.replace("/", "-")}-${size}`;
      try { await stand.go(place); await stand.hand.picture(name); }
      catch (error) { failed += 1; console.log(`${name}: ${String(error).slice(0, 400)}`); await stand.hand.picture("wrong-" + name).catch(() => {}); }
    }
  }
  console.log(stand.app.host.consoleErrors.slice(0, 4).join("\n").slice(0, 900));
} finally { await stand.app.close(); }
process.exit(failed ? 1 : 0);

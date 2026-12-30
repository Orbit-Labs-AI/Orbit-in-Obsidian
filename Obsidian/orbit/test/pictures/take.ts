// Takes the windows of the plates in real Obsidian and puts them together into the document plates.
// Command from the repository root: node Obsidian/orbit/test/pictures/take.ts [zh|en] [plate…]
// Without a language both languages are taken side by side; without plate names every plate of plates.ts is taken.
// Output goes to $ORBIT_GATE_OUT (or ./pictures-taken): finished plates in plates/plate-<plate>-<lang>.png, raw windows in <lang>/, failure screenshots in red/.
// A full run of all 20 plates in both languages takes about ten minutes.
// Needs a Mac running two Obsidians side by side (one per language) with about 5 GB of free memory, plus headless Chrome for composing.
// A plate prints ok at the end only if its scene finished and accepted every window and the composed plate matched those windows; otherwise RED and exit code 1.
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { built, Stage } from "./kit.ts";
import { plates, windowsOf } from "./plates.ts";

/** A scene begins the story anew (`gather` or `alone` in story.ts), brings the windows of its plate into view and takes them. */
export type Scene = (stage: Stage) => Promise<void>;

const START_MS = 60_000, SCENE_MS = 60_000;
const given = process.argv.slice(2), languages = (["zh", "en"] as const).filter(one => !given.some(two => two === "zh" || two === "en") || given.includes(one));
const names = given.filter(one => one !== "zh" && one !== "en"), unknown = names.filter(one => !(one in plates)), scenes = names.length ? names : Object.keys(plates), out = resolve(process.env["ORBIT_GATE_OUT"] ?? "pictures-taken");
if (unknown.length) throw new Error("no plate is called " + unknown.join(", "));
scenes.sort((a, b) => Number(b === "first-window") - Number(a === "first-window"));
const began = Date.now(), since = () => Math.round((Date.now() - began) / 1000) + " s";

const accepted = new Map<string, boolean>(), reasons = new Map<string, string>();
for (const language of languages) for (const scene of scenes) accepted.set(`${language} ${scene}`, false);
const sceneOk = new Map<string, Set<string>>(languages.map(language => [language, new Set<string>()]));

const compose = (language: string, okScenes: readonly string[]) => new Promise<void>((done, failed) => {
  if (!okScenes.length) return done();
  const child = spawn(process.execPath, [join(import.meta.dirname, "compose.mjs"), out, join(out, "plates"), language, ...okScenes], { stdio: ["ignore", "pipe", "inherit"] });
  let tail = "";
  child.stdout!.on("data", (chunk: Buffer) => {
    tail += chunk.toString("utf8");
    const lines = tail.split("\n");
    tail = lines.pop() ?? "";
    for (const line of lines) {
      process.stdout.write(line + "\n");
      const match = /^(?:ok|!!) (\w+) (\S+):/.exec(line);
      if (match) accepted.set(`${match[1]} ${match[2]}`, true);
    }
  });
  child.once("error", failed).once("exit", () => {
    if (tail) process.stdout.write(tail + "\n");
    done();
  });
});

// Each Git demonstration must start without the other repository's device-local checkpoint.
const batches: string[][] = [];
for (const scene of scenes) {
  const previous = batches.at(-1);
  if (scene === "sync" || scene === "vault-care") batches.push([scene]);
  else if (!previous || previous[0] === "sync" || previous[0] === "vault-care") batches.push([scene]);
  else previous.push(scene);
}

await mkdir(out, { recursive: true });
await built(async () => {
  await Promise.all(languages.map(async language => {
    for (const batch of batches) {
      const stage = await Stage.open({ language, out, deadlineMs: START_MS + batch.length * SCENE_MS });
      try {
        for (const scene of batch) {
          for (const one of windowsOf(plates[scene as keyof typeof plates])) {
            await rm(join(out, language, `${scene}-${one.name}.png`), { force: true });
          }
          await rm(join(out, "plates", `plate-${scene}-${language}.png`), { force: true });
          const { default: play } = await import(`./scenes/${scene}.ts`) as { default: Scene };
          try {
            await play(stage);
            sceneOk.get(language)!.add(scene);
            console.log(`${language} ${scene} scene finished after ${since()}`);
          } catch (error) {
            const why = error instanceof Error ? error.stack ?? error.message : String(error);
            reasons.set(`${language} ${scene}`, why.split("\n")[0] ?? "");
            console.error(`RED ${language} ${scene} after ${since()}: ${why}`.slice(0, 1500));
            console.error("console: " + stage.session.host.consoleErrors.splice(0).slice(-5).join(" | ").slice(0, 800));
            const { data } = await stage.send("Page.captureScreenshot", { format: "png" }) as { data: string };
            await mkdir(join(out, "red"), { recursive: true });
            await writeFile(join(out, "red", `${scene}-${language}.png`), Buffer.from(data, "base64"));
          }
        }
      } finally { await stage.end(); }
    }
  }));
});

for (const language of languages) {
  await compose(language, scenes.filter(scene => sceneOk.get(language)!.has(scene)));
}

for (const language of languages) {
  for (const scene of scenes) {
    const ok = accepted.get(`${language} ${scene}`) === true;
    if (!ok) process.exitCode = 1;
    console.log(`${ok ? "ok" : "RED"} ${language} ${scene}${!ok && reasons.has(`${language} ${scene}`) ? ": " + reasons.get(`${language} ${scene}`) : ""}`);
  }
}

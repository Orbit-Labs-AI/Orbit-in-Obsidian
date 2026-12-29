import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { startsWithOrbit } from "../../../src/contracts/config.ts";
import { surroundings, surroundingsChanged, themes, type Surroundings } from "../../../src/contracts/services.ts";
import { lookPart, looks, setLook, uiModule } from "../../../src/contracts/ui.ts";
import { digest, offer, Orbit, settingsParts, type Line, type LineWord, type Refusal } from "../../../src/kernel/index.ts";
import { carried, due } from "../../../src/modules/ui/files.ts";
import { samples, sheet, version } from "../../../src/modules/ui/theme.ts";
import { probeBorrowed } from "../../../src/platform/borrowed.ts";
import { createObsidianThemes, createSignalBridge } from "../../../src/platform/services/index.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { ObsidianThemes } from "../../kit/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const folder = ".obsidian/themes/Orbit", css = folder + "/theme.css", manifest = folder + "/manifest.json";
const signed = (version: string, body: string) => `/* Orbit ${version} ${digest(body)}: a look. */\n${body}`;
type Setting = { readonly own?: string; readonly prepare?: (obsidian: ObsidianThemes) => void; readonly without?: true; readonly late?: true };

/** Orbit with its module ui on a device, in an Obsidian that has this theme. */
async function device({ own = "", prepare, without, late }: Setting = {}) {
  let attached = !late, signal!: AbortSignal;
  const waiting: ((session: AbortSignal) => void)[] = [];
  const world = new World(7), mac = new Device(world, [{ of: uiModule, load: () => import("../../../src/modules/ui/index.ts") }], "ada");
  let obsidian = new ObsidianThemes(mac.clock), dark = false;
  if (own) { obsidian.install(own); obsidian.config["cssTheme"] = own; obsidian.customCss.theme = own; }
  prepare?.(obsidian);
  const reported: unknown[] = [];
  const open = async () => {
    const life = new AbortController();
    signal = life.signal;
    let orbit!: Orbit;
    if (without) delete obsidian.app.customCss;
    await world.finish(obsidian.start());
    const home = { host: { life: { ended: true } } }, ui = { host: { home, report: (error: unknown) => { reported.push(error); } }, stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal), ...(late && { whenAttached: (run: (session: AbortSignal) => void) => { if (attached) run(life.signal); else waiting.push(run); return () => {}; } }) };
    const service = createObsidianThemes({ app: obsidian.app, borrowed: probeBorrowed(obsidian.app, { desktop: false }), emit: (signal, theme) => { bridge.emit(signal, theme); }, signal: life.signal }), bridge = createSignalBridge();
    orbit = await world.finish(Orbit.open(mac.host(), [bridge.module, ...mac.modules], { ...mac.setup(), services: [offer(themes, service), offer(surroundings, { get dark() { return dark; } } as Surroundings), offer(screens, { for: () => ui as unknown as Screens })] }));
    await world.finish(orbit.part(bridge.module.of.id).start());
    orbit.me.items(startsWithOrbit, () => {});
    await world.finish(orbit.still());
    assert.deepEqual([reported, orbit.problems], [[], []]);
    return { orbit, service, end: () => { life.abort(); }, turnDark: () => { dark = !dark; bridge.emit(surroundingsChanged, { dark } as Surroundings); } };
  };
  let now = await open();
  const set = async (look: "orbit" | "own") => (await world.finish(now.orbit.me.call(setLook, { look }))).out;
  return {
    world, reported, set,
    /** The shell comes to its window; what waited for it starts now. */
    attach: async () => { attached = true; for (const run of waiting.splice(0)) run(signal); await world.finish(now.orbit.still()); },
    get obsidian() { return obsidian; }, get orbit() { return now.orbit; }, get service() { return now.service; }, get turnDark() { return now.turnDark; },
    refused: (look: "orbit" | "own") => set(look).then(() => assert.fail("it was not refused"), (error: Refusal) => error),
    remembered: () => now.orbit.me.get(looks, "here")?.own,
    /** Obsidian ends without a word and is opened again; what stood on the disk is there. */
    async again(change?: (obsidian: ObsidianThemes) => void) {
      now.end();
      await world.finish(now.orbit.close());
      obsidian = obsidian.reopen(mac.clock);
      change?.(obsidian);
      now = await open();
    },
  };
}
const says = (lines: readonly Line[]) => lines.map(line => {
  assert.equal(line.kind, "says");
  const { says, places } = line as Extract<Line, { kind: "says" }>, word = places["look"] as Extract<LineWord, { choose: unknown }> | undefined, now = word?.choose.find(({ id }) => id === word.now)?.words;
  return { says: { zh: says.zh.replace("{look}", `{${now?.zh}}`), en: says.en.replace("{look}", `{${now?.en}}`) }, offer: word?.offer, choose: word?.choose };
});
type Pair = { readonly zh: string; readonly en: string };
/** The words of the register of the settings. */
const register = JSON.parse(readFileSync(new URL("../../../scripts/settings/parts.jsonl", import.meta.url), "utf8").split("\n").find(line => line.includes('"ui.look"'))!) as { readonly name: Pair; readonly says: Record<"plain" | "theme" | "orbit", Pair>; readonly captions: Record<"plain" | "theme" | "orbit", Pair>; readonly notes: { readonly kept: Pair } };
const named = ({ zh, en }: Pair, text: string, english = text) => ({ zh: zh.replace("<text>", text), en: en.replace("<text>", english) });

test("Orbit's look goes on whole, and one's own theme comes back as it was", { tags: ["ui.look"] }, async () => {
  const { obsidian, set, remembered } = await device({ own: "Minimal" });
  assert.deepEqual(await set("orbit"), { before: "own", theme: "Minimal", kept: [] });
  assert.equal(obsidian.config["cssTheme"], "Orbit");
  assert.equal(obsidian.shown, carried["theme.css"]);
  assert.ok(obsidian.shown.endsWith(sheet));
  assert.equal(JSON.parse(obsidian.files.get(manifest)!).version, version);
  assert.equal(remembered(), "Minimal");
  assert.deepEqual(await set("own"), { before: "orbit", theme: "Orbit", kept: [] });
  assert.deepEqual([obsidian.config["cssTheme"], obsidian.shown], ["Minimal", "/* Minimal */"]);
  assert.deepEqual([...obsidian.files.keys()].filter(path => path.endsWith(".part")), []);
});

test("Obsidian's own look comes back where there was no theme, or where one's theme is gone", { tags: ["ui.look"] }, async () => {
  const plain = await device();
  await plain.set("orbit");
  await plain.set("own");
  assert.deepEqual([plain.obsidian.config["cssTheme"], plain.obsidian.shown], ["", ""]);
  const gone = await device({ own: "Minimal" });
  await gone.set("orbit");
  for (const file of ["theme.css", "manifest.json"]) gone.obsidian.files.delete(".obsidian/themes/Minimal/" + file);
  await gone.set("own");
  assert.equal(gone.obsidian.config["cssTheme"], "");
});

test("doing it twice changes nothing, and answers what was on before", { tags: ["ui.look"] }, async () => {
  const { obsidian, set } = await device({ own: "Minimal" });
  assert.deepEqual(await set("own"), { before: "own", theme: "Minimal", kept: [] });
  assert.deepEqual(obsidian.done, []);
  await set("orbit");
  const done = obsidian.done.length;
  assert.deepEqual(await set("orbit"), { before: "orbit", theme: "Orbit", kept: [] });
  assert.equal(obsidian.done.length, done);
});

test("of two presses right after each other the last one counts", { tags: ["ui.look"] }, async () => {
  const { world, orbit, obsidian } = await device({ own: "Minimal" });
  const [first, second] = await world.finish(Promise.all([orbit.me.call(setLook, { look: "orbit" }), orbit.me.call(setLook, { look: "own" })]));
  assert.deepEqual([first.out.before, second.out.before, obsidian.config["cssTheme"]], ["own", "orbit", "Minimal"]);
});

test("whichever step fails, everything is as before and the person hears why", { tags: ["ui.look"] }, async () => {
  const older = signed("0.0.9", "body { --x: 1; }\n");
  for (const [name, prepare] of [["nothing there", undefined], ["an older look there", (one: ObsidianThemes) => { one.install("Orbit", older); one.files.delete(manifest); }]] as const) {
    const whole = await device({ own: "Minimal", ...prepare && { prepare } });
    await whole.set("orbit");
    const steps = whole.obsidian.done.filter(step => !step.startsWith("theme ")).length;
    assert.ok(steps >= 6, name);
    for (let at = 0; at < steps; at++) {
      const one = await device({ own: "Minimal", ...prepare && { prepare } }), before = one.obsidian.state();
      let step = 0;
      one.obsidian.before = () => { if (step++ === at) throw new Error("ENOSPC: no space left on device"); };
      const { code, says } = await one.refused("orbit");
      assert.equal(code, "failed");
      assert.match(says.en, /nothing has changed/);
      assert.match(says.zh, /原有设置保持不变/);
      assert.deepEqual(one.obsidian.state(), before, `${name}, step ${at}`);
      await one.set("orbit");
      assert.equal(one.obsidian.shown, carried["theme.css"], "it goes on once there is room again");
    }
  }
});

test("Obsidian may end at any step: the next start finds the window as it was, or the look whole", { tags: ["ui.look"] }, async () => {
  const whole = await device({ own: "Minimal" });
  await whole.set("orbit");
  const steps = whole.obsidian.done.length;
  for (let at = 0; at < steps; at++) for (const torn of [false, true]) {
    const one = await device({ own: "Minimal" });
    let step = 0;
    one.obsidian.before = name => {
      if (step++ < at) return;
      const path = /^write (.+)$/.exec(name)?.[1];
      if (torn && path && step === at + 1) one.obsidian.files.set(path, (path.includes("theme.css") ? carried["theme.css"] : carried["manifest.json"]).slice(0, 40));
      return new Promise(() => {});
    };
    void one.orbit.me.call(setLook, { look: "orbit" }).then(() => {}, () => {});
    await one.world.run(one.world.now + 5_000);
    one.obsidian.before = () => {};
    await one.again();
    const { shown, config } = one.obsidian;
    assert.ok(config["cssTheme"] === "Minimal" && shown === "/* Minimal */" || config["cssTheme"] === "Orbit" && shown === carried["theme.css"], `step ${at}`);
    await one.set("orbit");
    assert.deepEqual([one.obsidian.shown, one.obsidian.files.get(manifest)], [carried["theme.css"], carried["manifest.json"]], `step ${at}, torn: ${torn}`);
  }
});

test("a phone may take its time to read the theme: the look is on when the answer comes", { tags: ["ui.look"] }, async () => {
  const { obsidian, set } = await device({ own: "Minimal" });
  obsidian.reading = 20_000;
  assert.deepEqual(await set("orbit"), { before: "own", theme: "Minimal", kept: [] });
  assert.equal(obsidian.shown, carried["theme.css"]);
  assert.deepEqual(await set("own"), { before: "orbit", theme: "Orbit", kept: [] });
  assert.equal(obsidian.shown, "/* Minimal */");
});

test("a theme that Obsidian holds back is taken off again and leaves nothing behind", { tags: ["ui.look"] }, async () => {
  const { obsidian, refused } = await device({ own: "Minimal" }), before = obsidian.state();
  obsidian.held.add("Orbit");
  const { code, says } = await refused("orbit");
  assert.equal(code, "failed");
  assert.match(says.en, /window stays as it was/);
  assert.deepEqual(obsidian.state(), before);
  assert.equal(obsidian.shown, "/* Minimal */");
});

test("where Obsidian lets nobody change its theme, the files stand ready and a sentence says where to choose", { tags: ["ui.look"] }, async () => {
  const { obsidian, refused } = await device({ without: true });
  const { code, says } = await refused("orbit");
  assert.equal(code, "off");
  assert.match(says.en, /Settings -> Appearance/);
  assert.match(says.zh, /设置 → 外观/);
  assert.deepEqual([obsidian.files.get(css), obsidian.files.get(manifest), obsidian.config["cssTheme"]], [carried["theme.css"], carried["manifest.json"], undefined]);
});

test("a file where the theme folder should be is refused in one sentence, and nothing changes", { tags: ["ui.look"] }, async () => {
  const one = await device();
  one.obsidian.files.set(".obsidian/themes", "This is a file where Obsidian has a folder.");
  const before = one.obsidian.state();
  const { code, says } = await one.refused("orbit");
  assert.equal(code, "failed");
  assert.match(says.en, /nothing has changed/);
  assert.match(says.zh, /原有设置保持不变/);
  assert.deepEqual(one.obsidian.state(), before);
  assert.equal(one.obsidian.files.get(".obsidian/themes"), "This is a file where Obsidian has a folder.");
  assert.deepEqual(one.reported, []);
});

test("files that somebody has changed stay, on every device and after every update; ours are renewed", { tags: ["ui.look"] }, async () => {
  const one = await device({ own: "Minimal" });
  await one.set("orbit");
  const mine = carried["theme.css"].replace("--radius-s: 5px", "--radius-s: 0px");
  assert.notEqual(mine, carried["theme.css"]);
  await one.again(obsidian => { obsidian.files.set(css, mine); obsidian.files.delete(manifest); });
  assert.deepEqual([one.obsidian.files.get(css), one.obsidian.files.get(manifest)], [mine, carried["manifest.json"]]);
  assert.equal(one.orbit.me.get(looks, "here")?.told, version, "it is said once for each version");
  assert.deepEqual((await one.set("orbit")).kept, ["theme.css"]);
  assert.equal(one.obsidian.files.get(css), mine);

  const body = "body { --x: 1; }\n", there = (sheet: string, said = carried["manifest.json"]) => due({ "theme.css": sheet, "manifest.json": said });
  assert.deepEqual(there(carried["theme.css"].replaceAll("\n", "\r\n")), { write: {}, kept: [] }, "a carrier may change the ends of lines");
  assert.deepEqual(there(signed("0.0.9", body)).write, { "theme.css": carried["theme.css"] });
  assert.deepEqual(there(signed("9.0.0", body)), { write: {}, kept: [] }, "another device has a newer Orbit");
  assert.deepEqual(there(signed("0.0.9", body) + "a {}").kept, ["theme.css"]);
  const older = JSON.stringify({ ...JSON.parse(carried["manifest.json"]), version: "0.0.9", minAppVersion: "1.14.0" }, null, 2) + "\n";
  assert.deepEqual(there(carried["theme.css"], older).write, { "manifest.json": carried["manifest.json"] });
  assert.deepEqual(there(carried["theme.css"], older.replace("Orbit Labs", "Ada")).kept, ["manifest.json"]);
  assert.deepEqual(there(carried["theme.css"], "{").kept, ["manifest.json"]);
});

test("a device that gets the theme without its files, or an older one, has it whole after the start", { tags: ["ui.look"] }, async () => {
  const bare = await device({ prepare: obsidian => { obsidian.config["cssTheme"] = "Orbit"; obsidian.customCss.theme = "Orbit"; } });
  assert.deepEqual([bare.obsidian.shown, bare.obsidian.files.get(manifest)], [carried["theme.css"], carried["manifest.json"]]);
  const old = await device({ prepare: obsidian => { obsidian.install("Orbit", signed("0.0.9", "body {}\n")); obsidian.config["cssTheme"] = "Orbit"; obsidian.customCss.theme = "Orbit"; } });
  assert.equal(old.obsidian.files.get(css), carried["theme.css"]);
  const none = await device({ own: "Minimal" });
  assert.equal(none.obsidian.files.has(css), false, "nothing is written for somebody who has his own theme");
  none.obsidian.files.clear();
  none.obsidian.customCss.setTheme("");
  await none.world.run();
  none.obsidian.arrives("Orbit");
  await none.world.run();
  assert.equal(none.obsidian.shown, carried["theme.css"], "also when the choice of another device arrives while Obsidian is open");
});

test("a theme picked in Obsidian holds, and the way back leads to the one that was there at the start", { tags: ["ui.look"] }, async () => {
  const one = await device({ own: "Minimal" });
  one.obsidian.install("Things");
  await one.set("orbit");
  await one.world.finish(one.obsidian.customCss.readThemes());
  one.obsidian.customCss.setTheme("Things");
  await one.world.run();
  assert.equal(one.service.worn, "Things");
  await one.again();
  assert.equal(one.obsidian.shown, "/* Things */");
  one.obsidian.customCss.setTheme("Orbit");
  await one.world.run();
  assert.deepEqual(await one.set("own"), { before: "orbit", theme: "Orbit", kept: [] });
  assert.equal(one.obsidian.shown, "/* Things */");
});

test("the settings say what the window wears, whoever changed it, and never mark Orbit's look unasked", { tags: ["ui.look"] }, async () => {
  const shown = async (one: Awaited<ReturnType<typeof device>>) => {
    const seen: (readonly Line[])[] = [];
    let part!: { load(): Promise<unknown> };
    one.orbit.me.items(settingsParts, items => { part = items.find(({ id }) => id === lookPart.id)! as never; });
    await one.world.finish(one.orbit.still());
    const draw = await one.world.finish(part.load()) as (stay: unknown, show: (lines: readonly Line[]) => void) => () => void;
    const stop = draw(one.orbit.me, lines => { seen.push(lines); });
    await one.world.run();
    return { now: () => says(seen.at(-1)!), times: () => seen.length, stop };
  };
  assert.equal((lookPart.data as { readonly first?: number }).first, undefined);
  const plain = await device(), row = await shown(plain);
  const seen = () => row.now().map(({ says, offer }) => [says, offer]);
  assert.deepEqual(seen(), [[register.says.plain, undefined]]);
  assert.deepEqual(row.now()[0]!.choose!.map(({ sample, caption }) => [sample, caption]), [["now", register.captions.plain], [samples.light, register.captions.orbit]]);
  assert.deepEqual(lookPart.name, register.name);
  plain.turnDark();
  await plain.world.run();
  assert.deepEqual(row.now()[0]!.choose![1]!.sample, samples.dark);
  await plain.set("orbit");
  assert.deepEqual(seen(), [[register.says.orbit, undefined]]);
  plain.obsidian.install("Things");
  await plain.world.finish(plain.obsidian.customCss.readThemes());
  plain.obsidian.customCss.setTheme("Things");
  await plain.world.run();
  assert.deepEqual(seen(), [[named(register.says.theme, "Things"), undefined]]);
  await plain.set("orbit");
  assert.deepEqual(row.now()[0]!.choose![0]!.caption, named(register.captions.theme, "Things"), "the way back is called by its name");
  const { customCss } = plain.obsidian;
  customCss.setTheme("");
  await plain.world.run(plain.world.now + 20);
  customCss.setTheme("Orbit");
  await plain.world.run();
  assert.deepEqual(seen(), [[register.says.orbit, undefined]], "there and back before Obsidian has loaded anything");
  row.stop();
  const times = row.times();
  await plain.set("own");
  assert.equal(row.times(), times, "a page that is closed hears nothing");

  for (const [key, value] of [["accentColor", "#2f7d4f"], ["enabledCssSnippets", ["mine"]]] as const) {
    const one = await shown(await device({ prepare: obsidian => { obsidian.config[key] = value; } }));
    assert.equal(one.now()[0]!.offer, undefined, key);
    if (key === "accentColor") assert.equal((one.now()[0]!.choose![1]!.sample as Record<string, string>)["--interactive-accent"], value, "one's own accent counts in every look");
  }
  const changed = await device({ prepare: obsidian => { obsidian.install("Orbit", "a {}"); obsidian.config["cssTheme"] = "Orbit"; obsidian.customCss.theme = "Orbit"; } });
  assert.deepEqual((await shown(changed)).now()[1]!.says, named(register.notes.kept, "theme.css、manifest.json", "theme.css and manifest.json"));
});

test("an agent asks before it changes the look", { tags: ["ui.look"] }, async () => {
  const { world, orbit, obsidian } = await device({ own: "Minimal" }), agent = orbit.as({ person: "ada", agent: { id: "alphaino", name: "AlphainO" } } as never, "tool");
  await assert.rejects(world.finish(agent.call(setLook, { look: "orbit" })), { code: "ask-first" });
  assert.deepEqual(obsidian.done, []);
});

test("the first look notice waits until the shell is attached", { tags: ["ui.look"] }, async () => {
  const { reported, remembered, attach } = await device({ late: true });
  assert.equal(remembered(), undefined, "nothing is noted before the shell is attached");
  await attach();
  assert.notEqual(remembered(), undefined, "the person's own theme is noted once the shell is attached");
  assert.deepEqual(reported, []);
});

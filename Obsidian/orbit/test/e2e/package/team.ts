import type { WalkWindow } from "./window.ts";
import { moved as changed, oldTeam, observe, wait } from "./kit.ts";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { openOrbitApp } from "../app.ts";
import { MOD, pastFirstPage } from "../hand.ts";

declare const window: WalkWindow;

const name = "team-dev23";
const files = oldTeam();
const secret = "Quillwarden", notes = ["私有/" + secret + "-pay.md", secret + "-shared.md"], word = "zephyrine";
const session = await openOrbitApp({ name, deadlineMs: 110000, seedFiles: { ...files, ...Object.fromEntries(notes.map(path => [path, "# Pay\n\nSynthetic text.\n"])) } });
const { hand, ok, finish } = observe(session);
const vault = session.vault;
const state = async () => { const all = new Map<string, string>(); for (const one of await readdir(vault, { recursive: true, withFileTypes: true }))
  if (one.isFile()) {
    const path = join(one.parentPath, one.name), short = relative(vault, path);
    if (!short.startsWith(".obsidian/plugins/orbit/main"))
      all.set(short, createHash("sha256").update(await readFile(path)).digest("hex"));
  } return all; };
const holding = async (words: string[]) => { const out: string[] = []; for (const path of (await state()).keys()) {
  const text = path + "\n" + (await readFile(join(vault, path))).toString("utf8");
  for (const one of words)
    if (text.includes(one) && !notes.includes(path))
      out.push(one + " in " + path);
} return out; };
const shot = (step: string) => hand.picture(step);
const mine = (all: string[]) => all.filter(one => !/ \.obsidian\/(workspace|app|appearance|core-plugins|community-plugins|graph|types)/.test(one));

try {
  const zero = await state();
  console.log("     files of the old vault: " + zero.size);
  await session.launch({ enableOrbit: true });
  await pastFirstPage(hand);
  await wait(800);
  const first = await state();
  console.log("     the first start: " + JSON.stringify(mine(changed(zero, first))).slice(0, 900));
  ok("no old record is touched", !mine(changed(zero, first)).some(one => /^(changed|gone) /.test(one)));
  console.log("     kind of space: " + JSON.stringify(await hand.run(() => { const { host } = window.app.plugins.plugins.orbit.running; return { kind: host.space?.kind ?? null, person: host.person?.id ?? null }; })));
  await shot("1-start");
  for (const [at, path] of notes.entries()) {
    await hand.run(async (path) => { await window.app.workspace.getLeaf(false).openFile(window.app.vault.getAbstractFileByPath(path)); }, path);
    await wait(400);
    await hand.run(() => { window.app.commands.executeCommandById("orbit:comment.open-new"); });
    await wait(900);
    const field = await hand.run(() => !!document.querySelector(".orbit-dialog .cm-content"));
    if (field) {
      await hand.type("The " + word + " is **secret**");
      await wait(200);
      await hand.key("Enter", "Enter", 13, MOD);
      await wait(900);
    }
    const said = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog, .notice, .orbit-toast, [role=alert], [role=status]")].map(one => one.innerText).join(" | "));
    console.log("     said for note " + at + " (" + (field ? "with" : "without") + " a box): " + JSON.stringify(said).slice(0, 700));
    await shot("2-refused-" + at);
    ok((at === 0 ? "refused or kept on this device " : "refused, the draft stays ") + at, !field || (at === 0 && /This (?:thread|discussion) stays on this device|这段讨论只保存在这台设备上|此讨论仅保留在这台设备上/.test(said)) || await hand.run(word => [...document.querySelectorAll<HTMLElement>(".orbit-dialog .cm-content")].some(one => one.innerText.includes(word)), word));
    for (let i = 0; i < 4 && await hand.run(() => !!document.querySelector(".orbit-dialog")); i += 1) {
      await hand.key("Escape", "Escape", 27);
      await wait(300);
    }
  }
  await wait(600);
  const found = mine(await holding([word, secret]));
  ok("no word and no path of it in any file", !found.length, found);
  if (await hand.run(() => !!window.app.plugins.plugins.orbit.running.orbit.named("layout.set-startup-views"))) {
    const answers = await hand.run(async (notes: string[]) => { const { orbit } = window.app.plugins.plugins.orbit.running, call = (name: string, input: unknown) => orbit.me.call(orbit.named(name), input).then(all => ({ out: all.out }), (error: Error) => ({ refused: String(error?.message ?? error).slice(0, 200) })); return { handoff: await call("layout.save-tab-handoff", { deviceName: "Here", form: "computer", paths: notes, active: notes[0] }), start: await call("layout.set-startup-views", { scope: "person", entries: notes.map(target => ({ kind: "note", target, place: "tab" })) }), team: await call("layout.set-startup-views", { scope: "team", entries: notes.map(target => ({ kind: "note", target, place: "tab" })) }) }; }, notes);
    console.log("     asked of the layout: " + JSON.stringify(answers));
    ok("open tabs are not handed on in a team", "refused" in answers.handoff);
    ok("a person keeps his own start list", "out" in answers.start);
    await wait(500);
    const told = mine(await holding([secret]));
    ok("neither stands in any file", !told.length, told);
  }
  const second = await state();
  ok("the refused comments change nothing", !mine(changed(first, second)).length, mine(changed(first, second)));
  await session.relaunch();
  ok("starts again", await (async () => {
    for (let i = 0; i < 90; i += 1) {
      if (await hand.run(() => !!window.app?.plugins?.plugins?.orbit?.running).catch(() => false))
        return true;
      await wait(80);
    }
    return false;
  })());
  await wait(1500);
  const third = await state(), late = mine(changed(second, third));
  ok("the second start changes nothing", !late.length, late);
  for (const one of late.filter(one => one.startsWith("new ")))
    console.log("     it holds", (await readFile(join(vault, one.slice(4)), "utf8")).slice(0, 1500));
  await shot("3-again");
  ok("still no word and no path", !mine(await holding([word, secret])).length);
  ok("no error in the console", !session.host.consoleErrors.length, session.host.consoleErrors.slice(0, 3));
}
catch (error) {
  ok("old team", false, error);
}
finally {
  await finish();
}

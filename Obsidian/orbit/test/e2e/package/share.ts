import type { WalkWindow } from "./window.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pastFirstPage } from "../hand.ts";
import { differs, ENTER, MOD, moved, oldTeam, previous, person, wait } from "./kit.ts";

declare const window: WalkWindow;

const secret = "Quillwarden", OWN = "私有/" + secret + "-pay.md", NOTE = "Harbour.md";
const team = Object.entries(oldTeam());
const it = await person("join-old-team", { [NOTE]: "# Harbour fees\n\nThe fee is 40 crowns.\n", [OWN]: "# Pay\n\nSynthetic text.\n" });
const { hand, ok, say } = it;

await it.all(async () => {
  it.install(previous());
  await it.start(true);
  await pastFirstPage(hand);
  await it.call("task.create", { title: "Print the harbour guide", description: "Bring 40 copies" });
  await it.step("a comment and a draft on the open note", async () => {
    await it.comments(NOTE);
    await hand.type("The fee rises");
    await hand.key(...ENTER, MOD);
    await hand.until("the comment", () => document.querySelector(".orbit-dialog [data-entry]"));
    await wait(400);
    await it.into("the reply", ".orbit-dialog .orbit-composer .cm-content");
    await hand.type("half a reply about winter");
    await wait(900);
    await it.leave();
  });
  await it.step("a comment and a draft on the private note", async () => {
    await it.comments(OWN);
    await hand.type("The zephyrine pay");
    await hand.key(...ENTER, MOD);
    await wait(1500);
    say("after a comment on the private note", await it.said());
    if (await hand.run(() => !!document.querySelector(".orbit-dialog [data-entry]"))) {
      await it.into("the reply", ".orbit-dialog .orbit-composer .cm-content");
      await hand.type("an unsent zephyrine line");
      await wait(900);
    }
    await it.shot("private-alone");
    await it.leave();
  });
  await it.session.quit();
  it.install(it.fresh);
  await it.start();
  await wait(1500);
  const s0 = await it.state(), f0 = it.disk();
  say("alone", it.counts(s0));
  say("files with the private word", it.holding("zephyrine"));
  it.errors("alone");
  for (const [path, text] of team) {
    const at = join(it.session.vault, path);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, text);
  }
  const arrived = it.disk();
  let kind = "";
  const began = Date.now();
  for (; Date.now() < began + 20000; await wait(200)) {
    kind = await hand.run(() => window.app.plugins.plugins.orbit.running?.orbit?.me?.workspace?.kind ?? "").catch(() => "");
    if (kind === "team")
      break;
  }
  say("the team is seen after ms", Date.now() - began);
  ok("Orbit goes into team mode by itself", kind === "team", kind);
  await wait(1500);
  say("what is said", await it.said());
  await it.shot("team-arrived");
  if (kind !== "team") {
    await it.session.quit();
    await it.start();
    await wait(1500);
    say("after a restart", await it.said());
    await it.shot("team-restart");
  }
  const s1 = await it.state();
  say("in the team", it.counts(s1));
  say("differs", differs(s0, s1, ["config.start", "document.snapshot"]));
  ok("every draft is kept", !differs(s0, s1).some(one => one.startsWith("editor.drafts") && / is now undefined$/.test(one)));
  ok("no record of the team is touched", !moved(arrived, it.disk()).some(one => /^(changed|gone) /.test(one)), moved(arrived, it.disk()));
  say("files since the team came", moved(arrived, it.disk()));
  it.errors("when the team came");
  await it.step("the open note in the team", async () => {
    await it.openNote(NOTE);
    await it.command("orbit:comment.open-new");
    await wait(1200);
    say("the open note in the team", await it.said());
    await it.shot("team-note");
    await it.leave();
  });
  await it.step("the private note in the team", async () => {
    const was = it.disk();
    await it.openNote(OWN);
    await it.command("orbit:comment.open-new");
    await wait(1200);
    say("the private note in the team", await it.said());
    await it.shot("team-private");
    if (await hand.run(() => !!document.querySelector(".orbit-dialog .cm-content"))) {
      await hand.type("one more zephyrine word");
      await hand.key(...ENTER, MOD);
      await wait(1500);
      say("after sending there", await it.said());
    }
    await it.leave();
    await wait(500);
    ok("nothing new names the private note in a shared file", !moved(was, it.disk()).some(one => /^(new|changed) Orbit-Ob\/(?!private\/)/.test(one)), moved(was, it.disk()));
  });
  const s2 = await it.state();
  await it.session.quit();
  await it.start();
  await wait(1500);
  const s3 = await it.state();
  ok("the same after a restart", !differs(s2, s3, ["document.snapshot"]).length, differs(s2, s3, ["document.snapshot"]));
  say("said after the restart", await it.said());
  await it.command("orbit:board.open");
  await it.shot("team-board");
  it.errors("in the team");
  void f0;
});

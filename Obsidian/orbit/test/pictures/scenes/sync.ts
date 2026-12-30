import { VIEW, type Stage } from "../kit.ts";
import { alone, earlier, notes, passages, paths, TODAY } from "../story.ts";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { GAP } from "../plates.ts";

const HISTORY = '.workspace-leaf-content[data-type="orbit-history.note"] .view-content', HALF = 570, PAGE = 180;
const ENV = { PATH: process.env["PATH"], HOME: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };

/** 林青 works at his Mac and at the computer of the station. On both he has changed the same words of the report. */
export default async function sync(stage: Stage): Promise<void> {
  const tell = stage.say.bind(stage), at = paths(stage.language), { error: words } = passages(stage.language), folder = await mkdtemp(join(tmpdir(), "orbit-pictures-sync-"));
  const server = join(folder, "server.git"), station = join(folder, "station"), { vault } = stage.session;
  const git = (cwd: string, args: readonly string[], day?: string) => promisify(execFile)("git", args, { cwd, timeout: 20_000, env: { ...ENV, ...day && { GIT_AUTHOR_DATE: day, GIT_COMMITTER_DATE: day } } });
  const person = async (cwd: string) => { for (const [key, value] of [["user.name", tell("林青", "Qing Lin")], ["user.email", "qing@station.invalid"], ["commit.gpgSign", "false"]] as const) await git(cwd, ["config", key, value]); };
  const change = async (cwd: string, to: string) => { const path = join(cwd, at.report), text = await readFile(path, "utf8"); if (!text.includes(words)) throw new Error("the report no longer says: " + words); await writeFile(path, text.replace(words, to)); };
  const settled = () => stage.hand.until("everything is in step", async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running, { out } = await orbit.me.call(orbit.named("sync.status"), {});
    return out.phase === "settled" && !out.waiting;
  });
  try {
    await alone(stage);
    await git(folder, ["init", "-q", "--bare", "-b", "main", server]);
    await git(vault, ["init", "-q", "-b", "main"]);
    await person(vault);
    await git(vault, ["remote", "add", "origin", server]);
    const now = notes(stage.language)[at.report]!, first = now.split("\n\n").slice(0, 3).join("\n\n") + "\n";
    for (const [text, day, message] of [
      [first, "2026-10-14T16:20:00+0800", tell("报告开头", "Beginning of the report")], [earlier(stage.language), "2026-11-13T17:10:00+0800", tell("两轮的结果", "Results of both rounds")], [now, "2026-11-17T15:50:00+0800", tell("补低潮线的数字", "Figures of the low shore")],
    ] as const) {
      await writeFile(join(vault, at.report), text);
      await git(vault, ["add", "-A"]);
      await git(vault, ["commit", "-qm", message], day);
    }
    await git(vault, ["push", "-qu", "origin", "main"]);
    await git(folder, ["clone", "-q", server, station]);
    await person(station);
    await stage.at(TODAY);
    await stage.hand.run(() => (window as any).app.internalPlugins.plugins["file-recovery"].disable());

    await stage.call("config.update", { for: "device", set: { "sync.git": true } });
    await settled();
    const { versions: [latest] } = await stage.call("history.list-versions", { path: at.report });

    await stage.call("config.update", { for: "device", set: { "sync.git": false } });
    await change(station, tell("只少 3.7%，没有明显变化", "3.7% less, no clear change"));
    await git(station, ["commit", "-qam", tell("站房电脑", "Station computer")], "2026-11-18T09:12:00+0800");
    await git(station, ["push", "-q", "origin", "main"]);
    await change(vault, tell("相差 3.7%，在允许的 5% 之内", "3.7% apart, within the 5% we allow"));
    await stage.call("config.update", { for: "device", set: { "sync.git": true } });
    await stage.call("sync.now", {});
    await stage.hand.until("the conflict", async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running, { out } = await orbit.me.call(orbit.named("sync.list-conflicts"), {});
      return out.total === 1;
    });
    await stage.call("sync.now", {});
    await settled();
    await stage.call("history.open", { path: at.report, version: latest.id });
    const { height: least } = await stage.side(HISTORY, HALF, 400);
    const height = PAGE + GAP + await stage.dialog("sync-conflict", () => stage.call("sync.show-conflicts", { path: at.report }), HALF, least - PAGE - GAP);
    await stage.shot("sync-history", await stage.side(HISTORY, HALF, height));
    await stage.call("sync.open", {});
    await stage.bare();
    await stage.shot("sync-page", await stage.fit(VIEW, HALF, PAGE));
  } finally { await rm(folder, { recursive: true, force: true }); }
}

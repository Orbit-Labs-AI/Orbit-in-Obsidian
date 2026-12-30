import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { reasons } from "../../../src/contracts/agent-state.ts";
import { setupSwarmCase, toolTurn } from "./swarm-programs-kit.ts";

const c = await setupSwarmCase("b2r");
try {
  await c.initModelAndPrograms(false);
  await c.runSteps([
    ["B2+B3 reload with one part working and one waiting", async () => {
      await c.call("config.update", { for: "device", set: { "agent.at-once": 1 } });
      writeFileSync(join(c.dirA, "act"), "hangs");
      writeFileSync(join(c.dirB, "act"), "hangs");
      writeFileSync(join(c.dirB, "answer"), "继续完成的部分结果Z902");
      let turns = 0;
      c.setModelHandler(asking => {
        turns++;
        if (turns === 1) toolTurn(asking, [
          { key: "b2c", title: "重启前在做的部分", prompt: "RESTART_PART_ONE", agent: "claude" },
          { key: "b2k", title: "重启前等待的部分", prompt: "RESTART_PART_TWO", agent: "codex" },
        ]);
      });
      await c.askAlphaino("B2 重启时测试子任务 B2MARK");
      await c.waitFor("one part working and one waiting before reload", async () => {
        const mine = (await c.partsRows()).filter(r => r.agent === "claude" || r.agent === "codex");
        return mine.length === 2 && mine.some(r => r.state === "working") && mine.some(r => r.state === "waiting") && c.pidsIn("a").length === 1;
      });
      const oldPidA = c.pidsIn("a")[0]!;
      const aliveBeforeQuit = c.isAlive(oldPidA);
      writeFileSync(join(c.dirB, "act"), "ok");
      await c.session.relaunch({ enableOrbit: true });
      const oldPidAliveAfterQuit = c.isAlive(oldPidA);
      c.summary.facts.afterQuit = { oldPidA, aliveBeforeQuit, oldPidAliveAfterQuit };
      c.saveSummary();
      await c.postReady();
      c.setModelHandler(asking => { asking.say("重启后答复"); asking.end({ read: 60, written: 10, thinking: 0 }); });

      for (const end = Date.now() + 20_000; Date.now() < end;) {
        const mine = (await c.partsRows()).filter(r => r.agent === "codex");
        if (mine[0]?.state === "answered") break;
        await new Promise(done => setTimeout(done, 150));
      }
      const newPidB = c.pidsIn("b").at(-1) ?? null;
      const mineAfter = (await c.partsRows()).filter(r => r.agent === "claude" || r.agent === "codex");
      const rootAfter = (await c.requestRows()).find(r => r.request === mineAfter[0]?.root);

      await c.hand.run(() => (window as any).app.commands.executeCommandById("orbit:comment.open-list"));
      await new Promise(done => setTimeout(done, 800));
      await c.openThreadWith("B2MARK");
      await c.hand.picture("b2-1-after-restart-before-unfold");
      await c.unfoldSwarm();
      await c.hand.picture("b2-2-after-restart-unfolded");
      const uiText = await c.bodyText();
      const facts = {
        oldPidA, aliveBeforeQuit, oldPidAliveAfterQuit, oldPidAliveAtEnd: c.isAlive(oldPidA),
        newPidB, newPidBAlive: newPidB ? c.isAlive(newPidB) : null, bSeen: c.seenIn("b"),
        mineAfter, rootAfter,
        uiHasInterruptedReason: uiText.includes(reasons.interrupted.zh) || uiText.includes("处理途中关闭"),
        uiHasStoppedStateWords: uiText.includes("已停止"),
        uiHasResumedResult: uiText.includes("继续完成的部分结果Z902") || uiText.includes("Z902"),
        uiHasPartTitles: uiText.includes("重启前在做的部分") && uiText.includes("重启前等待的部分"),
        uiSnippet: uiText.slice(Math.max(0, uiText.indexOf("B2MARK") - 200), uiText.indexOf("B2MARK") + 1400),
      };
      (c.summary.facts as any).b2 = facts;
      c.saveSummary();
      const a = mineAfter.find(r => r.agent === "claude"), b = mineAfter.find(r => r.agent === "codex");
      const problems: string[] = [];
      if (!oldPidAliveAfterQuit === false) problems.push("old part process still alive after Obsidian quit");
      if (!(a?.state === "failed" && a?.why === "interrupted")) problems.push("working part not failed/interrupted: " + JSON.stringify(a));
      if (b?.state !== "answered") problems.push("waiting part did not go on to answered: " + JSON.stringify(b));
      if (!facts.uiHasInterruptedReason) problems.push("interrupted reason not shown in conversation");
      if (!facts.uiHasResumedResult) problems.push("resumed result not shown in conversation");
      if (problems.length) throw new Error(problems.join(" | ") + " || uiSnippet: " + facts.uiSnippet);
      return facts;
    }],
  ]);
} finally {
  await c.cleanup();
}
await c.finish();

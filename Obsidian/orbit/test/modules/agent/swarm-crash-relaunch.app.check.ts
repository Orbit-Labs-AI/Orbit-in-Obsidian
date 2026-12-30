import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setupSwarmCase, toolTurn } from "./swarm-programs-kit.ts";

const c = await setupSwarmCase("crashr");
try {
  await c.initModelAndPrograms(false);
  await c.runSteps([
    ["Crash Obsidian mid-part, relaunch, and the next start ends the program and closes the part as interrupted", async () => {
      await c.call("config.update", { for: "device", set: { "agent.at-once": 2 } });
      writeFileSync(join(c.dirA, "act"), "hangs");
      let turns = 0;
      c.setModelHandler(asking => {
        turns++;
        if (turns === 1) toolTurn(asking, [{ key: "kp", title: "崩溃进程丙", prompt: "CRASH_PROC_PROMPT", agent: "claude" }]);
      });
      await c.askAlphaino("请崩溃测试丙 CRASHMARK");
      await c.waitFor("part at work before crash", async () => {
        const rows = (await c.partsRows()).filter(r => r.agent === "claude");
        return rows.some(r => r.state === "working") && c.pidsIn("a").length > 0;
      });
      const pidCrash = c.pidsIn("a").at(-1)!;
      if (!c.isAlive(pidCrash)) throw new Error("part process not alive before crash: " + pidCrash);
      const proof = await c.session.crash();
      await new Promise(done => setTimeout(done, 1500));
      const aliveAfterCrash = c.isAlive(pidCrash);
      if (!aliveAfterCrash) throw new Error("process did not survive the crash, nothing for the next start to end: " + pidCrash);
      const before = (await c.partsRows()).filter(r => r.agent === "claude");
      await c.session.launch({ enableOrbit: true });
      await c.postReady();
      for (const end = Date.now() + 15_000; c.isAlive(pidCrash) && Date.now() < end;) await new Promise(done => setTimeout(done, 200));
      const aliveAfterRestart = c.isAlive(pidCrash);
      const after = (await c.partsRows()).filter(r => r.agent === "claude");
      const facts = { pidCrash, aliveAfterCrash, aliveAfterRestart, crashProof: { how: proof.how, gone: proof.gone }, before, after, requests: await c.requestRows() };
      console.log("CRASH_FACTS " + JSON.stringify(facts));
      if (aliveAfterRestart) throw new Error("leftover program still alive after next start: " + pidCrash);
      const part = after.find(r => r.title === "崩溃进程丙");
      if (!(part?.state === "failed" && part?.why === "interrupted")) throw new Error("working part not failed/interrupted after crash restart: " + JSON.stringify(after));
      return facts;
    }],
  ]);
} finally {
  await c.cleanup();
}
await c.finish();

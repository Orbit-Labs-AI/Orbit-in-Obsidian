// Programs in a Swarm in the real Obsidian: two at work with Stop, and real reasons when a program cannot answer: node test/modules/agent/swarm-programs.app.check.ts [work|reasons] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { reasons, type Why } from "../../../src/contracts/agent-state.ts";
import { setupSwarmCase, toolTurn } from "./swarm-programs-kit.ts";

export const appParts = ["work", "reasons"] as const;
const { part } = appCheckArgs(appParts);
const c = await setupSwarmCase("swarm-" + part);
try {
  if (part === "work") {
    const setup = await c.initModelAndPrograms(true);
    const readyPrograms = (setup as { programs: { kind: string; connected: boolean; status: string }[] }).programs;
    assert.equal(readyPrograms.length, 2, "two stand-in programs are visible");
    assert.ok(readyPrograms.every(one => one.connected && one.status === "ready"), "both stand-in programs are connected and ready: " + JSON.stringify(readyPrograms));
    await c.runSteps([
      ["AlphainO hands two parts to two programs, the person sees both at work and stops one alone", async () => {
        await c.call("config.update", { for: "device", set: { "agent.at-once": 2 } });
        writeFileSync(join(c.dirA, "act"), "hangs");
        writeFileSync(join(c.dirB, "act"), "hangs");
        writeFileSync(join(c.dirA, "answer"), "Claude甲部分结果全文");
        writeFileSync(join(c.dirB, "answer"), "Codex乙部分结果全文");
        let turns = 0;
        c.setModelHandler(asking => {
          turns++;
          if (turns === 1) toolTurn(asking, [
            { key: "swc", title: "统计浮标数量", prompt: "BUOYS_PART_ONLY_甲", agent: "claude" },
            { key: "swk", title: "清点系缆环", prompt: "RINGS_PART_ONLY_乙", agent: "codex" },
          ]);
          else { asking.say("根答复"); asking.end({ read: 60, written: 20, thinking: 0 }); }
        });
        await c.askAlphaino("请分给两个程序处理浮标和系缆环 SWARMWORKMARK");
        await c.waitFor("both program parts working", async () => {
          const mine = (await c.partsRows()).filter(row => row.agent === "claude" || row.agent === "codex");
          return mine.length === 2 && mine.every(row => row.state === "working")
            && c.pidsIn("a").length === 1 && c.pidsIn("b").length === 1
            && c.seenIn("a").some(seen => seen.input?.includes("BUOYS_PART_ONLY_甲")) && c.seenIn("b").some(seen => seen.input?.includes("RINGS_PART_ONLY_乙"));
        });
        const pidA = c.pidsIn("a")[0]!, pidB = c.pidsIn("b")[0]!;
        const inputA = c.seenIn("a").filter(seen => seen.input !== undefined).at(-1)!.input!;
        const inputB = c.seenIn("b").filter(seen => seen.input !== undefined).at(-1)!.input!;
        assert.ok(c.isAlive(pidA) && c.isAlive(pidB), "both part processes are alive at work");
        assert.ok(!inputA.includes("SWARMWORKMARK") && !inputB.includes("SWARMWORKMARK"), "each program received only its own brief");
        await c.openThreadWith("SWARMWORKMARK");
        await c.waitFor("part titles visible in the conversation", async () => { const text = await c.bodyText(); return text.includes("统计浮标数量") && text.includes("清点系缆环"); }, 12_000).catch(() => {});
        const textAtWork = await c.bodyText();
        assert.ok(textAtWork.includes("统计浮标数量") && textAtWork.includes("清点系缆环"), "the person sees both part titles at work");
        await c.hand.picture("work-1-two-at-work");

        await c.openThreadWith("SWARMWORKMARK");
        await c.stopPartUi("统计浮标数量");
        await c.waitFor("the claude part stopped and its process is dead", async () => {
          const row = (await c.partsRows()).find(one => one.agent === "claude");
          return row?.state === "stopped" && !c.isAlive(pidA);
        }, 12_000);
        const codexState = (await c.partsRows()).find(one => one.agent === "codex")?.state;
        assert.equal(codexState, "working", "stopping one part leaves the other working");
        assert.equal(c.isAlive(pidB), true, "stopping one part leaves the other process alive");
        await c.hand.picture("work-2-one-stopped-one-working");

        await c.openThreadWith("SWARMWORKMARK");
        await c.stopPartUi("清点系缆环");
        await c.waitFor("the codex part stopped and its process is dead", async () => {
          const row = (await c.partsRows()).find(one => one.agent === "codex");
          return row?.state === "stopped" && !c.isAlive(pidB);
        }, 12_000);
        assert.equal(c.isAlive(pidA), false, "the first stopped part process stays dead");
        console.log("PASS swarm work: two programs at work with only their briefs; Stop kills one process and leaves the other working; second Stop ends it");
      }],
    ]);
  } else {
    await c.initModelAndPrograms(false);
    await c.runSteps([
      ["signed-out and error-ending programs are named with their real reason", async () => {
        await c.call("config.update", { for: "device", set: { "agent.at-once": 2 } });
        writeFileSync(join(c.dirA, "act"), "signed-out");
        writeFileSync(join(c.dirB, "act"), "breaks");
        writeFileSync(join(c.dirB, "answer"), "ErrPartToken");
        let turns = 0;
        c.setModelHandler(asking => {
          turns++;
          if (turns === 1) toolTurn(asking, [
            { key: "sw1", title: "未登录程序测试部分", prompt: "SIGNOUT_PROMPT", agent: "claude" },
            { key: "sw2", title: "出错退出程序测试部分", prompt: "ERROR_PROMPT", agent: "codex" },
          ]);
          else { asking.say("根答复：已尝试两个程序子任务。"); asking.end({ read: 60, written: 20, thinking: 0 }); }
        });
        await c.askAlphaino("测试失败程序原因 SWARMREASONMARK");
        await c.waitFor("both parts ended", async () => {
          const mine = (await c.partsRows()).filter(row => row.agent === "claude" || row.agent === "codex");
          return mine.length === 2 && mine.every(row => !["waiting", "working", "publishing"].includes(row.state));
        }, 25_000);
        const mine = (await c.partsRows()).filter(row => row.agent === "claude" || row.agent === "codex");
        const pids = [...c.pidsIn("a"), ...c.pidsIn("b")];
        await c.waitFor("failed program processes exited", () => pids.every(pid => !c.isAlive(pid)), 10_000);
        await c.openThreadWith("SWARMREASONMARK");
        await c.hand.picture("reasons-1-folded");
        await c.unfoldSwarm();
        await c.hand.picture("reasons-2-unfolded");
        const uiText = await c.bodyText();
        const outClaude = mine.find(row => row.title === "未登录程序测试部分")!, outCodex = mine.find(row => row.title === "出错退出程序测试部分")!;
        const claudeZh = outClaude.why && Object.hasOwn(reasons, outClaude.why) ? reasons[outClaude.why as Why].zh : "";
        const codexZh = outCodex.why && Object.hasOwn(reasons, outCodex.why) ? reasons[outCodex.why as Why].zh : "";
        assert.equal(outClaude.state, "failed", "signed-out part state: " + JSON.stringify(outClaude));
        assert.equal(outClaude.why, "signed-out", "signed-out part reason: " + JSON.stringify(outClaude));
        assert.ok(claudeZh.length > 0, "signed-out reason has words");
        assert.ok(uiText.includes(claudeZh), "the signed-out reason is shown in the conversation: " + uiText.slice(-900));
        assert.equal(outCodex.state, "failed", "error-ending part state: " + JSON.stringify(outCodex));
        assert.ok(outCodex.why !== null && codexZh.length > 0, "error-ending part names a real reason: " + JSON.stringify(outCodex));
        assert.ok(uiText.includes(codexZh), "the error reason is shown in the conversation: " + uiText.slice(-900));
        assert.equal(pids.every(pid => !c.isAlive(pid)), true, "failed program processes are gone");
        console.log("PASS swarm reasons: signed-out and error-ending programs show their real Chinese reasons; no process stays alive");
      }],
    ]);
  }
} finally {
  await c.cleanup();
}
await c.finish();

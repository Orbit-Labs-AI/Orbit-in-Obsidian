import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const shots = process.argv[2], language = process.argv[3] ?? "en";
const say = (zh: string, en: string) => language === "zh" ? zh : en;
const session = await openOrbitApp({ name: "decision-team", deadlineMs: 43_000, seedFiles: { "Collaboration/team/Guide.md": "# Press\n" } });
const send = (name: string, input?: Record<string, unknown>) => session.host.cdp!.send(name, input);
const hand = new Hand(send, shots && join(shots, language + "-"));
const ready = () => hand.until("Orbit", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
const call = (id: string, input: object) => hand.run(async (id, input) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(id), input)).out;
}, id, input);
const press = async (text: string) => {
  await hand.until(text, text => [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].some(b => b.innerText.trim() === text), text);
  await hand.reach(text, text => [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].find(b => b.innerText.trim() === text), text);
};
const show = async (words: string) => hand.until(words, words => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(words), words);
const size = async (width: number) => {
  await send("Emulation.setDeviceMetricsOverride", { width, height: width === 360 ? 790 : 940, deviceScaleFactor: 1, mobile: false });
  await new Promise(done => setTimeout(done, 240));
};
await walk(session, hand, "team decision", ready, [["start, cast and change by keyboard, withdraw, end and count", async () => {
  if (language === "zh") { await hand.run(() => localStorage.setItem("language", "zh")); await session.relaunch(); await ready(); }
  await size(1440);
  const me = await hand.run(() => {
    const { app } = window as any;
    app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse();
    return app.plugins.plugins.orbit.running.orbit.me.me as string;
  });
  const question = say("下一版画册用什么纸？", "Which paper for the next print run?");
  const options = [say("轻型纸", "Lightweight paper"), say("哑粉纸", "Matte coated paper")].map(words => ({ words }));
  const { decisions: [decision] } = await call("decision.create", { question, options, voters: [me, "Lin"], quorum: 1 });
  await call("detail.open", { item: decision });
  await press(say("开始投票", "Start the vote"));
  await show(say("投票中", "Voting"));
  await hand.reach("first option", () => document.querySelector(".orbit-dialog [role=radio]"));
  const withdraw = say("撤回选票", "Withdraw the vote");
  await show(withdraw);
  const get = () => call("decision.get", { decision });
  assert.deepEqual((await get()).poll.ballots[0].labels, [options[0]!.words]);
  await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog [role=radio]")!.focus());
  await hand.key("ArrowDown", "ArrowDown", 40);
  await hand.key(" ", "Space", 32);
  await hand.until("second option", () => document.querySelectorAll(".orbit-dialog [role=radio]")[1]?.getAttribute("aria-checked") === "true");
  const overflow: string[] = [];
  for (const dark of [false, true]) {
    await hand.run(dark => { document.body.classList.toggle("theme-dark", dark); document.body.classList.toggle("theme-light", !dark); }, dark);
    for (const width of [1440, 760, 360]) {
      await size(width);
      await hand.picture(`voted-${dark ? "dark" : "light"}-${width}`);
      const wide = await hand.run(() => {
        const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!;
        const { left, right } = dialog.getBoundingClientRect();
        return [...dialog.querySelectorAll<HTMLElement>(".orbit-dialog-body, .orbit-segmented-option, .orbit-action-row, .orbit-dialog-text, .orbit-plain-field, .orbit-sentence-pattern, .orbit-segmented-name, .orbit-segmented-note")].flatMap(el => {
          const box = el.getBoundingClientRect();
          const cropped = getComputedStyle(el).overflowX !== "visible" && el.scrollWidth > el.clientWidth + 1;
          return box.width && (box.left < left - 1 || box.right > right + 1 || cropped) ? [`${el.className}: ${box.left}–${box.right}, ${el.scrollWidth}/${el.clientWidth}`] : [];
        });
      });
      overflow.push(...wide.map(name => width + ": " + name));
    }
  }
  await size(1440);
  assert.deepEqual((await get()).poll.ballots[0].labels, [options[1]!.words]);
  await press(withdraw);
  await hand.until("no current ballot", text => !document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(text), withdraw);
  assert.equal((await get()).poll.ballots.length, 0);
  await hand.reach("vote again", () => document.querySelector(".orbit-dialog [role=radio]"));
  await show(withdraw);
  await press(say("结束投票", "End the vote"));
  await show(say("计票中", "Counting"));
  assert.equal((await get()).state, "counting");
  assert.deepEqual(overflow, []);
  await hand.key("Escape", "Escape", 27);
  await hand.until("closed while counting", () => !document.querySelector(".orbit-dialog"));
  await hand.run(() => {
    const { clock } = (window as any).app.plugins.plugins.orbit.running.host, now = clock.now.bind(clock);
    clock.now = () => now() + 200_000;
  });
  await call("detail.open", { item: decision });
  await show(say("已决定", "Decided"));
  await hand.picture("decided");
  await press(say("重新决定", "Decide again"));
  await show(say("投票中", "Voting"));
  const again = await get();
  assert.equal(again.state, "open");
  assert.ok(Date.parse(again.closes) > Date.now() + 2 * 86_400_000, "opened again for three days");
  await hand.picture("reopened");
}], ["several answers stay together on one ballot", async () => {
  await hand.key("Escape", "Escape", 27);
  await hand.until("first question closed", () => !document.querySelector(".orbit-dialog"));
  const options = [say("封面", "Cover"), say("内页", "Text pages")].map(words => ({ words }));
  const { decisions: [decision] } = await call("decision.create", { question: say("哪些部分用哑粉纸？", "Which parts use matte paper?"), options, several: true });
  await call("detail.open", { item: decision });
  await press(say("开始投票", "Start the vote"));
  await show(say("投票中", "Voting"));
  for (const { words } of options) {
    await hand.reach(words, words => [...document.querySelectorAll<HTMLElement>(".orbit-dialog label")].find(label => label.innerText.includes(words)), words);
  }
  await press(say("投票", "Vote"));
  await show(say("撤回选票", "Withdraw the vote"));
  const result = await call("decision.get", { decision });
  assert.equal(result.poll.ballots.length, 1);
  assert.deepEqual(result.poll.ballots[0].labels, options.map(o => o.words));
  await hand.picture("several");
}]]);

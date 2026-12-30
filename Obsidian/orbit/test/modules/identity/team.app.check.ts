import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { invite, join as enter } from "../../../src/contracts/identity.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";
import { deliver } from "./deliver.ts";
import { Seat } from "./seats.ts";

const { shots } = appCheckArgs();
const session = await openOrbitApp({ name: "identity-team", deadlineMs: 135_000, seedFiles: { "Collaboration/team/marker.json": "{}" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots ? join(shots, "join-") : undefined);
const ready = () => hand.until("a team vault", () => (window as any).app?.plugins?.plugins?.orbit?.running?.orbit?.me?.workspace.kind === "team");
const says = (words: string) => hand.until(words, words => document.body.innerText.includes(words), words);
const identity = () => hand.run(async () => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named("identity.get"), {})).out;
});

await walk(session, hand, "identity-team", ready, [
  ["enter my own name and see it on this device", async () => {
    await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:identity.open"); });
    await hand.press("join", "Join the team");
    await hand.reach("name", () => document.querySelector(".orbit-page input"));
    await hand.type("Ada");
    await hand.picture("name");
    await hand.press("join under my name", "Join the team");
    await says("Change my name");
    assert.equal((await identity()).called, "Ada");
  }],
  ["a second signed device arrives, the invitation selects nothing and an answer takes one press", async () => {
    const pad = await Seat.at("iPad", { team: true, form: "tablet", signedLog: true });
    try {
      await pad.press(enter, { name: "Lin" });
      const { address } = (await pad.orbit.me.call(invite, {})).out;
      const fields = Object.fromEntries(new URL(address).searchParams);
      await deliver(hand, pad);
      await says("Check devices");
      await hand.run(async fields => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        await orbit.me.call(orbit.named("identity.open"), { source: fields.source, invitedBy: fields.invitedBy });
      }, fields);
      await says("Compare each code");
      const checkbox = ".orbit-page input[type=checkbox], .orbit-page [role=checkbox]";
      assert.equal(await hand.run(selector => document.querySelectorAll(selector).length, checkbox), 1);
      assert.equal(await hand.run(() => document.querySelectorAll(".orbit-page input:checked, .orbit-page [role=checkbox][aria-checked=true]").length), 0);
      const acts = () => hand.run(() => [...document.querySelectorAll<HTMLButtonElement>(".orbit-page button")]
        .filter(button => button.getClientRects().length > 0 && button.innerText.startsWith("Confirm as"))
        .map(button => [button.innerText, button.dataset["tone"], button.getAttribute("aria-disabled")]));
      assert.deepEqual(await acts(), [["Confirm as devices of Lin", "main", "true"]]);
      await hand.picture("check");
      await hand.reach("check the tablet", selector => document.querySelector(selector), checkbox);
      await says("Confirm as my devices");
      assert.deepEqual(await acts(), [["Confirm as devices of Lin", "main", null], ["Confirm as my devices", "quiet", null]], "whose device it is are two acts beside each other, and his is the filled one");
      await hand.picture("check-ticked");
      await hand.press("confirm Lin’s device", "Confirm as devices of Lin");
      await says("Change my name");
      const whose = await hand.run(async key => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        return (await orbit.me.call(orbit.named("identity.list-devices"), {})).out.find((row: any) => row.source === key)?.whose;
      }, pad.host.key);
      assert.equal(whose, pad.person);
    } finally { await pad.orbit.close(); }
  }],
  ["the list of members takes a name, and a group takes people, each in one slip", async () => {
    await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:identity.open-members"); });
    await hand.until("the list", () => document.querySelectorAll(".orbit-page [role=row]").length >= 2);
    await hand.press("add", "Add a name");
    await hand.until("the slip", () => document.activeElement?.matches(".orbit-popover input"));
    await hand.type("Cem");
    await hand.press("add him", "Add");
    await says("Cem");
    await says("Hasn’t joined yet");
    await hand.picture("members");
    await hand.reach("groups", () => [...document.querySelectorAll<HTMLElement>(".orbit-page-views [role=radio]")].find(one => one.getClientRects().length > 0 && one.innerText.startsWith("Groups")) ?? null);
    await says("No groups yet");
    await hand.press("new group", "New group");
    await hand.until("the slip", () => document.activeElement?.matches(".orbit-popover input"));
    await hand.type("Design");
    await hand.press("create it", "Create");
    await says("Nobody yet");
    await hand.reach("the group", () => [...document.querySelectorAll<HTMLElement>(".orbit-page [role=row]")].find(row => row.innerText.includes("Design")) ?? null);
    await hand.press("who is in it", "Who is in it");
    await hand.reach("Cem", () => [...document.querySelectorAll<HTMLElement>(".orbit-popover [role=option]")].find(one => one.innerText.includes("Cem")) ?? null);
    await says("1 person");
    await hand.key("Escape", "Escape", 27);
    await hand.until("the slip is closed", () => document.querySelector(".orbit-popover") === null);
    await hand.picture("groups");
  }],
]);

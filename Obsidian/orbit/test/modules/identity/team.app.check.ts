import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createMember, invite, join as enter } from "../../../src/contracts/identity.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";
import { deliver } from "./deliver.ts";
import { Seat } from "./seats.ts";

const { shots } = appCheckArgs();
const session = await openOrbitApp({ name: "identity-team", deadlineMs: 135_000, seedFiles: { "Collaboration/team/marker.json": "{}", "Mira Board.md": "Earlier notes", "Projects/Ferry/Index.md": "# Ferry", "Members/Index.md": "# Members" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots ? join(shots, "join-") : undefined);
const ready = () => hand.until("a team vault", () => (window as any).app?.plugins?.plugins?.orbit?.running?.orbit?.me?.workspace.kind === "team");
const says = (words: string) => hand.until(words, words => document.body.innerText.includes(words), words);
await walk(session, hand, "identity-team", ready, [
  ["enter my own name and see it on this device", async () => {
    await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:identity.open"); });
    await hand.press("join", "Join the team");
    await hand.reach("name", () => document.querySelector(".orbit-page input"));
    await hand.type("Ada");
    await hand.picture("name");
    await hand.press("join under my name", "Join the team");
    await says("Change my name");
    await hand.until("the device shows the name just entered", async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("identity.get"), {})).out.called === "Ada";
    });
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
  ["a member’s card makes a note in the chosen language, and its link opens just that board", async () => {
    const [mira, yun] = await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const { added } = (await orbit.me.call(orbit.named("identity.create-member"), { members: [{ name: "Mira", username: "mira" }, { name: "小云", username: "yun" }] })).out;
      for (const [person, title] of [[added[0], "Check the tide"], [added[0], "Book the ferry"], [added[1], "取船票"]]) {
        await orbit.me.call(orbit.named("task.create"), { title, assignees: [{ to: "person", person }] });
      }
      return added;
    });
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("config.update"), { set: { "ui.language": "zh-CN" }, for: "person" });
    });
    await hand.until("the new note title uses Chinese", () => (window as any).app.plugins.plugins.orbit.running.orbit.me.say({ zh: "中", en: "EN" }) === "中");
    const checks = await hand.run(async person => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const member = { person, name: "小云" };
      const create = async (id: string, input: object) => {
        try { return (await orbit.me.call(orbit.named(id), input)).out.path; }
        catch (error) {
          if (error instanceof Error && "code" in error && error.code === "protected") return error.code;
          throw error;
        }
      };
      return {
        board: await create("board.create-member-note", { ...member, folder: "Members" }),
        note: await create("document.create", { title: "Cafe\u0301.MD", path: "Members/Index.md" }),
        rootBoard: await create("board.create-member-note", member),
        rootNote: await create("document.create", { title: "Root" }),
      };
    }, yun);
    assert.deepEqual(checks, { board: "Members/小云的看板.md", note: "Members/Café.md", rootBoard: "protected", rootNote: "protected" });
    assert.match(await readFile(join(session.vault, checks.board), "utf8"), /取船票/);
    await assert.rejects(readFile(join(session.vault, "Root.md")), { code: "ENOENT" });
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const status = await orbit.me.call(orbit.named("guard.team-status"), {});
      if (status.out?.verified !== true) await orbit.me.call(orbit.named("guard.begin-team"), { folder: "" }, { press: orbit.press() });
    });
    for (const [lang, person, label, path, open, title, other] of [
      ["en", mira, "Create board note", "Mira Board 2.md", "Open note", "Book the ferry", "取船票"],
      ["zh-CN", yun, "新建看板笔记", "小云的看板.md", "打开笔记", "取船票", "Book the ferry"],
    ] as const) {
      await hand.run(async lang => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        await orbit.me.call(orbit.named("config.update"), { set: { "ui.language": lang }, for: "person" });
      }, lang);
      const showCard = async () => {
        await hand.run(async person => {
          const { orbit } = (window as any).app.plugins.plugins.orbit.running;
          await orbit.me.call(orbit.named("identity.open-card"), { person });
        }, person);
        await says(label);
      };
      await showCard();
      const actions = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-identity-card button")].slice(0, 2).map(button => [button.innerText.trim(), button.dataset.tone]));
      assert.deepEqual(actions, [[lang === "en" ? "2 open tasks" : "1 项未完成的任务", "main"], [label, "quiet"]]);
      for (const width of [1100, 390]) {
        await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: width === 390 });
        await hand.picture(`board-note-${lang}-${width}`);
      }
      await hand.key("Escape", "Escape", 27);
      await hand.until("the card closed without creating a note", () => !document.querySelector(".orbit-identity-card"));
      await assert.rejects(readFile(join(session.vault, path)), { code: "ENOENT" });
      await showCard();
      await hand.run(() => document.querySelector<HTMLElement>(".orbit-identity-card .orbit-action-row button")!.focus());
      await hand.key("Tab", "Tab", 9);
      await hand.until("the note button has focus inside the narrow pane", label => {
        const button = document.activeElement;
        if (!(button instanceof HTMLButtonElement) || button.innerText.trim() !== label) return false;
        const { left, right, width } = button.getBoundingClientRect();
        return left >= 0 && right <= innerWidth && width > 0 && button.scrollWidth <= button.clientWidth + 1;
      }, label);
      if (lang === "en") await hand.press("create the note in one press", label);
      else await hand.key("Enter", "Enter", 13);
      await says(path);
      await hand.press("open the created note", open);
      await hand.until("the new note is active", path => (window as any).app.workspace.getActiveFile()?.path === path, path);
      const note = await readFile(join(session.vault, path), "utf8");
      assert.ok(note.includes(title) && !note.includes(other));
      const link = note.match(/\]\((obsidian:\/\/[^\n]+)\)/)?.[1];
      assert.ok(link);
      assert.equal(new URL(link).searchParams.get("person"), person);
      await hand.run(link => (window as any).app.workspace.protocolHandler.execCapacitorUrl(link), link);
      await hand.until("the link shows this member’s tasks", (title, other) => [...document.querySelectorAll<HTMLElement>(".workspace-leaf-content")].some(leaf =>
        leaf.getClientRects().length && leaf.querySelector(".orbit-list-line") && leaf.innerText.includes(title) && !leaf.innerText.includes(other)), title, other);
    }
    assert.equal(await readFile(join(session.vault, "Mira Board.md"), "utf8"), "Earlier notes");
    const location = await hand.run(async person => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("board.create-member-note"), { person, name: "小云", folder: "Projects/Ferry" })).out.path;
    }, yun);
    assert.equal(location, "Projects/Ferry/小云的看板.md");
    assert.match(await readFile(join(session.vault, location), "utf8"), /取船票/);
  }],
  ["a confirmed teammate’s card on a signed comment finds the same assigned tasks as the roster card", async () => {
    const pad = await Seat.at("Tablet", { team: true, form: "tablet", signedLog: true });
    try {
      const { added: [member] } = await pad.press(createMember, { members: [{ name: "Bo", username: "bo" }] });
      assert.ok(member && member !== pad.person);
      await pad.press(enter, { name: "Bo", as: member });
      await deliver(hand, pad);
      await hand.until("the teammate's tablet arrived", async key => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        return (await orbit.me.call(orbit.named("identity.list-devices"), {})).out.some((row: any) => row.source === key);
      }, pad.host.key);
      const { before, roster, signed } = await hand.run(async (key, member, person, device) => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        const card = async (of: object) => {
          const { out } = await orbit.me.call(orbit.named("identity.get-card"), of);
          const input = (id: string) => out.lines.find((one: any) => one.opens === id).input;
          return { name: out.name, board: input("board.open"), note: input("board.create-member-note") };
        };
        const before = await card({ person, device });
        await orbit.me.call(orbit.named("identity.trust-device"), { key, person: member }, { press: orbit.press() });
        await orbit.me.call(orbit.named("task.create"), { title: "Mend the sail", assignees: [{ to: "person", person: member }] });
        await orbit.still();
        const note = async (of: object) => {
          const shown = await card(of);
          return { ...shown, ...(await orbit.me.call(orbit.named("board.create-member-note"), shown.note)).out };
        };
        return { before, roster: await note({ person: member }), signed: await note({ person, device }) };
      }, pad.host.key, member, pad.person, pad.host.id);
      assert.equal(before.note.person, pad.person, "the unconfirmed claim does not select the roster entry");
      assert.equal(roster.name, "Bo");
      assert.equal(signed.name, roster.name);
      assert.deepEqual(signed.note, { person: member, name: roster.name });
      assert.deepEqual(signed.board, { view: { layout: "list", filters: { assignees: [member] } } });
      assert.deepEqual(signed.board, roster.board);
      assert.match(await readFile(join(session.vault, roster.path), "utf8"), /Mend the sail/);
      assert.match(await readFile(join(session.vault, signed.path), "utf8"), /Mend the sail/);
      assert.equal(signed.link, roster.link);
      assert.equal(new URL(signed.link).searchParams.get("person"), member);
    } finally { await pad.orbit.close(); }
  }],
]);

import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { dialogs, offer, Refusal, type Draw, type Setup, type Stay } from "../../../src/kernel/index.ts";
import { foundTeam, foundTeamDialog, foundTeamStatus, foundTeamStops, teamFoundHost, type FoundTeamState, type TeamFoundHost } from "../../../src/contracts/guard-team.ts";
import { getIdentity } from "../../../src/contracts/identity.ts";
import { modules } from "../../../src/modules/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Device, World } from "../../kit/world/world.ts";

async function open(t: TestContext, host?: TeamFoundHost, device: "computer" | "phone" = "computer") {
  const world = new World(29);
  const seat = new class extends Device {
    override setup(): Setup {
      const base = super.setup();
      return { ...base, workspace: { kind: "solo", name: "Studio" }, environment: { device, carrier: "git" },
        ...(host ? { services: [...base.services ?? [], offer(teamFoundHost, host)] } : {}) };
    }
  }(world, modules.filter(m => m.of.id === "guard"), "alice");
  const orbit = await seat.open();
  const stop = new AbortController();
  t.after(async () => { stop.abort(); await seat.close(); });
  await world.finish(orbit.part("guard").start());
  const stay = orbit.stay(orbit.me, stop.signal);
  const windows = new Map<string, Draw>();
  stay.items(dialogs, items => { for (const i of items) if (i.code) windows.set(i.id, i.code); });
  await world.finish(orbit.still());
  return { stay, windows, orbit, world };
}

test("the founding operations ask the host and refuse with its reason", { tags: ["guard.found-team"] }, async t => {
  const state: FoundTeamState = { why: null, remote: "github.com/me/vault", syncOn: false, privateFiles: 0 };
  const looks: string[] = [], wishes: unknown[] = [];
  const host: TeamFoundHost = {
    async look(folder) { looks.push(folder); return state; },
    async found(wish) { wishes.push(wish); return wish.folder === "Diary" ? "private-in-git" : null; },
  };
  const { orbit, world } = await open(t, host);
  const status = await world.finish(orbit.me.call(foundTeamStatus, { folder: "Private" }));
  assert.deepEqual(status.out, state);
  assert.deepEqual(looks, ["Private"]);
  await assert.rejects(world.finish(orbit.me.call(foundTeam, { name: "Studio", called: "Mei", folder: "Diary" }, { press: orbit.press() })),
    (error: { reason?: string; says?: { en: string } }) => error.reason === "private-in-git" && error.says?.en === foundTeamStops["private-in-git"].en);
  await world.finish(orbit.me.call(foundTeam, { name: "Studio", called: "Mei", folder: "" }, { press: orbit.press() }));
  assert.deepEqual(wishes, [{ name: "Studio", called: "Mei", folder: "Diary" }, { name: "Studio", called: "Mei", folder: "" }]);
});

test("a solo computer offers the founding dialog, a phone does not", { tags: ["guard.found-team"] }, async t => {
  const desk = await open(t);
  assert.equal(desk.windows.has(foundTeamDialog.id), true);
  const phone = await open(t, undefined, "phone");
  assert.equal(phone.windows.has(foundTeamDialog.id), false);
});

test("the founding dialog shows every Git state, blocks until it is ready and sends the wish", { tags: ["guard.found-team"] }, async t => {
  const { stay, windows, orbit, world } = await open(t);
  const dom = domHost();
  t.after(() => dom.dispose());
  const draw = windows.get(foundTeamDialog.id);
  assert.ok(draw);
  const show = async (options: { status: FoundTeamState | "fail"; called?: string; refuse?: boolean }) => {
    const el = dom.win.document.createElement("div");
    dom.win.document.body.appendChild(el);
    const calls: unknown[] = [];
    const looks: string[] = [];
    let closed = false;
    const frame = { el, host: dom.host, signal: stay.signal, input: {}, title() {}, close() { closed = true; }, pressed: (event: unknown) => event ? orbit.press() : undefined };
    const local: Stay = {
      ...stay,
      answer(op, input, receive, failed) {
        if (op.id === foundTeamStatus.id) {
          if (options.status === "fail") { failed?.(new Error("no host")); return () => {}; }
          looks.push(String((input as { folder?: string }).folder ?? ""));
          receive(options.status as never, stay);
          return () => {};
        }
        if (op.id === getIdentity.id) { receive({ called: options.called ?? "Mei" } as never, stay); return () => {}; }
        return stay.answer(op, input, receive, failed);
      },
      call(op, input, callOptions) {
        if (op.id === foundTeam.id) {
          calls.push([input, !!callOptions?.press]);
          if (options.refuse) return Promise.reject(new Refusal("no-git", foundTeamStops["no-git"])) as never;
          return Promise.resolve({ out: {} }) as never;
        }
        return stay.call(op, input, callOptions);
      },
    };
    await draw(frame, local);
    await world.run();
    dom.flushFrames();
    const buttons = () => [...el.querySelectorAll<HTMLButtonElement>("button")];
    return {
      el, text: () => el.textContent ?? "", calls, looks, closed: () => closed,
      main: () => buttons().find(b => b.textContent?.includes("Set up a team workspace")),
      button: (label: string) => buttons().find(b => b.textContent?.includes(label)),
      settle: async () => { await world.run(); dom.flushFrames(); },
    };
  };

  const ready = await show({ status: { why: null, remote: "github.com/me/vault", syncOn: true, privateFiles: 0 } });
  const readyText = ready.text();
  assert.match(readyText, /Members share this vault through Git; each has their own devices and agents\./);
  assert.equal(ready.el.querySelector(".orbit-setting-state-name")?.textContent, "Git is ready", "the state alone is the emphasized word");
  assert.equal(ready.el.querySelector(".orbit-setting-state-says[data-place]")?.textContent, "github.com/me/vault", "the whole address stands in one quiet line");
  assert.ok(!readyText.includes("also turns sync on"));
  assert.match(readyText, /You become the first super administrator and can appoint maintainers later\./);
  assert.ok(readyText.includes("Members who join later see everything in this vault except Private/, also what you wrote before today: notes, tasks, comments, decisions and projects, your saved board views, your daily word counts and the history in Git. Setting up a team workspace cannot be undone automatically."));
  assert.ok(readyText.includes("Your chats with AlphainO, its memories and your drafts stay on your devices."));
  const inputs = [...ready.el.querySelectorAll<HTMLInputElement>("input")];
  assert.equal(inputs.length, 2);
  assert.equal(inputs[0]!.value, "Studio");
  assert.equal(inputs[1]!.value, "Mei");
  assert.equal(ready.main()?.getAttribute("aria-disabled"), null);
  ready.main()!.click();
  await ready.settle();
  assert.deepEqual(ready.calls, [[{ name: "Studio", called: "Mei", folder: "" }, true]]);
  assert.equal(ready.closed(), true);

  const unsynced = await show({ status: { why: null, remote: "github.com/me/vault", syncOn: false, privateFiles: 0 } });
  assert.match(unsynced.text(), /Git is ready.*github\.com\/me\/vault.*also turns sync on\./);

  const missing = await show({ status: { why: "no-git", remote: null, syncOn: false, privateFiles: 0 } });
  assert.ok(missing.text().includes("No Git remote yet"));
  assert.ok(missing.text().includes("Members sync through it."));
  assert.ok(missing.button("Open sync settings"));
  assert.equal(missing.main()?.getAttribute("aria-disabled"), "true");
  assert.ok(missing.main()?.textContent?.includes(foundTeamStops["no-git"].en));

  const broken = await show({ status: { why: "unreachable", remote: "github.com/me/vault", syncOn: true, privateFiles: 0 } });
  assert.ok(broken.text().includes(foundTeamStops.unreachable.en));
  assert.ok(!broken.main() || broken.main()?.getAttribute("aria-disabled") === "true");
  const again = broken.button("Try again");
  assert.ok(again);
  assert.equal(broken.looks.length, 1);
  again.click();
  await broken.settle();
  assert.equal(broken.looks.length, 2);

  const unchecked = await show({ status: { why: "already-team", remote: null, syncOn: true, privateFiles: 0 } });
  assert.ok(unchecked.text().includes(foundTeamStops["already-team"].en));
  assert.equal(unchecked.main()?.getAttribute("aria-disabled"), "true");

  const failed = await show({ status: "fail" });
  assert.match(failed.text(), /Git could not be checked right now\./);
  assert.equal(failed.main()?.getAttribute("aria-disabled"), "true");

  const nameless = await show({ status: { why: null, remote: "github.com/me/vault", syncOn: true, privateFiles: 0 }, called: "" });
  assert.equal(nameless.main()?.getAttribute("aria-disabled"), "true");
  assert.ok(nameless.main()?.textContent?.includes("Enter your name first."));

  const refused = await show({ status: { why: null, remote: "github.com/me/vault", syncOn: true, privateFiles: 0 }, refuse: true });
  refused.main()!.click();
  await refused.settle();
  assert.ok(refused.text().includes(foundTeamStops["no-git"].en));
  assert.equal(refused.closed(), false);
  assert.deepEqual(dom.errors.map(String), []);
});

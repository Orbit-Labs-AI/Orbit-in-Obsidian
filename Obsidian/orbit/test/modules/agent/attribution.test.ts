import assert from "node:assert/strict";
import { test } from "node:test";
import { happened } from "../../../src/contracts/activity.ts";
import { agentModule, creditActivity, describeAttribution } from "../../../src/contracts/agent.ts";
import { identityReads, type IdentityReads } from "../../../src/contracts/identity.ts";
import { counted } from "../../../src/contracts/metrics.ts";
import { contract, give, implement, type Module } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { Desk } from "./desk.ts";

function fakeIdentity(names: Record<string, string>, me: string): Module {
  const of = contract({
    id: "id-stub",
    gives: [give(identityReads, { id: "id-stub.reads", feature: "agent.notification-attribution", data: {} })],
  });
  const reads = {
    here: () => ({ device: "device-a", person: me, called: names[me] ?? "Alice" }),
    mine: () => [me],
    localAgents: () => [],
    places: () => [],
    byline: ({ by }: Parameters<IdentityReads["byline"]>[0]) => {
      const person = by?.person ?? "";
      const personName = names[person] ?? "";
      return {
        you: person === me && !by?.agent,
        name: personName,
        person: person || null,
        agent: by?.agent ? { name: by.agent.id === "alphaino" ? "AlphainO" : by.agent.id, model: by.agent.model ?? null, mine: person === me } : null,
        sure: personName ? "known" : "open",
      };
    },
  } as unknown as IdentityReads;
  return { of, load: async () => ({ default: implement(of, () => ({ gives: { "id-stub.reads": reads } })) }) };
}

async function openAgent(workspace: "solo" | "team", me = "gh-alice") {
  const world = new World();
  const names: Record<string, string> = { "gh-alice": "Alice", "gh-bob": "Bob" };
  const device = new Device(
    world,
    [
      { of: agentModule, load: () => import("../../../src/modules/agent/index.ts") },
      fakeIdentity(names, me),
    ],
    me,
  );
  device.setup = () => ({
    ...Device.prototype.setup.call(device),
    workspace: workspace === "team" ? { kind: "team", name: "orbit" } : { kind: "solo", name: "" },
  });
  const orbit = await device.open();
  return { world, device, orbit };
}

test("agent.activity-credit classifies Assisted-by trailers, agent pages, outside edits and stored requests separately for metrics and activity", { tags: ["agent.activity-credit"] }, async () => {
  const { world, device, orbit } = await openAgent("team");
  try {
    const trailer = await world.finish(orbit.me.call(creditActivity, {
      text: "docs(note): summarize harbor\n\nAssisted-by: Pi:claude-sonnet-4",
      person: "gh-bob",
    }));
    assert.equal(trailer.out.source, "agent");
    assert.equal(trailer.out.assisted, true);
    assert.equal(trailer.out.person, "gh-bob");
    assert.equal(trailer.out.agent, "Pi");
    assert.equal(trailer.out.model, "claude-sonnet-4");
    assert.equal(trailer.out.reason, "trailer");

    const page = await world.finish(orbit.me.call(creditActivity, { path: "Agents/alphaino/daily.md", person: "gh-alice" }));
    assert.equal(page.out.source, "agent");
    assert.equal(page.out.agent, "alphaino");
    assert.equal(page.out.reason, "agent-page");

    const outside = await world.finish(orbit.me.call(creditActivity, { fromOutside: true }));
    assert.equal(outside.out.source, "outside");
    assert.equal(outside.out.assisted, false);

    const human = await world.finish(orbit.me.call(creditActivity, { person: "gh-alice" }));
    assert.equal(human.out.source, "own");
    assert.equal(human.out.assisted, false);

    let countedItem: any;
    let happenedItem: any;
    const stopC = orbit.me.items(counted, items => { countedItem = items.find(i => i.id === "agent.counted"); });
    const stopH = orbit.me.items(happened, items => { happenedItem = items.find(i => i.id === "agent.happened"); });
    stopC();
    stopH();
    assert.ok(countedItem);
    assert.ok(happenedItem);
    assert.ok(countedItem.data.metrics.some((m: { id: string }) => m.id === "agent.assisted-answers"));
  } finally {
    await device.close();
  }

  const desk = await new Desk().open();
  try {
    const comment = await desk.question();
    const sent = await desk.ask(comment);
    const byRequest = await desk.soon(desk.orbit.me.call(creditActivity, { request: sent.ask.request }));
    assert.equal(byRequest.out.source, "agent");
    assert.equal(byRequest.out.reason, "request");
    assert.equal(byRequest.out.model, "small-1");

    let countedSource: any;
    let happenedSource: any;
    const s1 = desk.orbit.me.items(counted, items => { countedSource = items.find(i => i.id === "agent.counted")?.code; });
    const s2 = desk.orbit.me.items(happened, items => { happenedSource = items.find(i => i.id === "agent.happened")?.code; });
    s1();
    s2();
    const rows = countedSource.read(desk.orbit.me);
    assert.ok(rows.some((r: any) => r.metric === "agent.assisted-answers" && r.by?.agent?.model === "small-1"));
    const feed = happenedSource.read(desk.orbit.me, { before: null, until: null, record: null, visit: null, most: 10 });
    assert.ok(feed.lines.some((l: any) => l.event === "agent.answered" && l.says.en.includes("small-1")));
  } finally {
    await desk.device.close();
  }

  const solo = await openAgent("solo");
  try {
    const other = await solo.world.finish(solo.orbit.me.call(creditActivity, {
      text: "Assisted-by: claude-code:claude-opus-4",
      person: "gh-bob",
    }));
    assert.equal(other.out.source, "agent");
    assert.equal(other.out.person, null);
    assert.equal(other.out.agent, "claude-code");
    assert.equal(other.out.model, "claude-opus-4");
  } finally {
    await solo.device.close();
  }
});

test("agent.notification-attribution names person, agent and model in team updates and hides others in solo mode", { tags: ["agent.notification-attribution"] }, async () => {
  const team = await openAgent("team");
  try {
    const teamComment = await team.world.finish(team.orbit.me.call(describeAttribution, {
      person: "gh-bob",
      agent: "alphaino",
      model: "claude-sonnet-4",
      kind: "comment",
    }));
    assert.equal(teamComment.out.assisted, true);
    assert.equal(teamComment.out.model, "claude-sonnet-4");
    assert.ok(teamComment.out.person?.includes("Bob"));
    assert.match(teamComment.out.label.en, /Bob/);
    assert.equal(teamComment.out.label.en.match(/claude-sonnet-4/g)?.length, 1);
    assert.equal(teamComment.out.label.zh.match(/claude-sonnet-4/g)?.length, 1);
    assert.ok(teamComment.out.tags.some(t => t.kind === "model" && t.text === "@alphaino/claude-sonnet-4"));
    assert.ok(teamComment.out.tags.some(t => t.kind === "agent"));
    assert.ok(teamComment.out.tags.some(t => t.kind === "person" && t.text.includes("Bob")));
  } finally {
    await team.device.close();
  }

  const solo = await openAgent("solo");
  try {
    const soloOther = await solo.world.finish(solo.orbit.me.call(describeAttribution, {
      person: "gh-bob",
      trailer: "Assisted-by: Pi:gpt-5",
      kind: "message",
    }));
    assert.equal(soloOther.out.assisted, true);
    assert.equal(soloOther.out.person, null);
    assert.equal(soloOther.out.model, "gpt-5");
    assert.ok(!soloOther.out.label.en.includes("Bob"));
    assert.ok(!soloOther.out.summary.en.includes("Bob"));
    assert.ok(!soloOther.out.tags.some(t => t.kind === "person"));
  } finally {
    await solo.device.close();
  }
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { anotherOfferLabel, deviceCalled, emptyReason, localTabs, waiting } from "../../../src/modules/layout/offers.ts";
import { changes, notesOf, sideTabs, sketchOf, withStartup, type Naming } from "../../../src/modules/layout/panels.ts";
import { applyTeamToLayout } from "../../../src/modules/layout/workspace.ts";

const leaf = (type: string, more: Record<string, unknown> = {}) => ({ id: type, type: "leaf", state: { type, ...more } });
const side = (...groups: readonly (readonly ReturnType<typeof leaf>[])[]) => ({ type: "split", width: 300, children: groups.map((children, index) => ({ id: `tabs-${index}`, type: "tabs", children })) });
const inbox = { id: "inbox.main", data: { place: "side", type: "orbit-notify-inbox" } } as const, board = { id: "board.main", data: { place: "main" } } as const;
const naming: Naming = {
  own: new Map([["orbit-inbox.main", { name: ["收件箱", "Inbox"], icon: "inbox" }]]),
  called: type => ({ outline: "大纲", backlink: "反向链接" })[type] ?? null, has: path => path !== "Notes/Gone.md",
};
const drawn = (one: { readonly groups: readonly (readonly { readonly name: readonly [string, string]; readonly is?: string | undefined }[])[] }) => one.groups.map(group => group.map(({ name, is }) => is ? `${name[0]}:${is}` : name[0]));

describe("what an offered window layout would change", { tags: ["layout.team-sidebars"] }, () => {
  const now = {
    left: side([leaf("file-explorer", { title: "文件列表" }), leaf("bookmarks", { title: "书签" })]),
    right: side([leaf("orbit-inbox.main", { title: "Inbox" }), leaf("outline", { title: "Secret pay 的大纲", state: { file: "Secret pay.md" } })]),
  };
  const team = { schema: 2, form: "computer", left: side([leaf("file-explorer", { title: "Files" }), leaf("search", { title: "Search" })]), right: side([leaf("backlink", { title: "Backlinks" }), leaf("bookmarks", { title: "Bookmarks" })]), ribbonHidden: {} } as const;

  it("keeps the person's own panels of Orbit, whatever the team's layout holds", () => {
    const then = applyTeamToLayout(now, team as never, { ownTabs: sideTabs([inbox, board]) });
    assert.deepEqual(drawn(sketchOf(now, then as typeof now, naming).right), [["书签:new", "收件箱", "大纲"]]);
    assert.deepEqual(sideTabs([inbox, board]), ["orbit-inbox.main", "orbit-notify-inbox"]);
  });

  it("names each panel as this person's window does, never by the page it shows, and marks what comes and what goes", () => {
    const { left, right } = sketchOf(now, { left: team.left, right: now.right }, naming);
    assert.deepEqual(drawn(left), [["文件列表", "Search:new", "书签:gone"]]);
    assert.deepEqual(drawn(right), [["收件箱", "大纲"]]);
    assert.equal(changes(left), true);
    assert.equal(changes(...Object.values(sketchOf(now, now, naming))), false);
  });

  it("puts what opens with it where it opens, and leaves out what is open already", () => {
    const entries = [
      { kind: "note", target: "Notes/Weekly plan.md", place: "tab" }, { kind: "note", target: "Notes/Open.md", place: "tab" },
      { kind: "note", target: "Notes/Gone.md", place: "tab" }, { kind: "view", target: "orbit-inbox.main", place: "right" },
    ] as const;
    const all = withStartup({ left: { groups: [] }, right: { groups: [[]] } }, [{ name: ["你开着的笔记", "Your open notes"] }], entries, new Set(["Notes/Open.md"]), naming);
    assert.deepEqual([all.left, all.middle, all.right].map(drawn), [[], [["你开着的笔记", "Weekly plan:new", "Gone:missing"]], [["收件箱:new"]]]);
  });
});

describe("what waits for a person", { tags: ["layout.account-tabs", "layout.team-sidebars"] }, () => {
  const tab = (device: string, savedAt: string, extra: { private?: boolean; person?: string } = {}) => ({
    $: { private: extra.private ?? true },
    key: `${extra.person ?? "me"}--${device}`,
    person: extra.person ?? "me",
    device,
    deviceName: device,
    form: "computer",
    paths: ["Notes/A.md"],
    savedAt,
  });
  const offer = (id: string, publishedAt: string) => ({ id, publishedAt, startupViews: [], digest: id });
  const asked = (kind: "solo" | "team", desktop: boolean, own: object = {}) => {
    const found = waiting(
      { me: "me", workspace: { kind, name: "V" } },
      "here",
      desktop,
      own as never,
      [offer("old", "2026-12-01"), offer("new", "2026-12-20")] as never,
      [tab("here", "2026-12-20"), tab("studio", "2026-12-21", { person: "other-solo" }), tab("mini", "2026-12-22"), tab("shared-old", "2026-12-23", { private: false })] as never,
    );
    return [found.offers.map(one => one.id), found.tabs.map(one => one.device)];
  };

  it("are the layouts of the team on a computer, and alone the private notes of the other devices", () => {
    assert.deepEqual(asked("team", true), [["new", "old"], []]);
    assert.deepEqual(asked("team", true, { dismissedTeamTemplates: ["new"] }), [["old"], []]);
    assert.deepEqual(asked("team", false), [[], []]);
    assert.deepEqual(asked("solo", true), [[], ["mini", "studio"]]);
    assert.deepEqual(asked("solo", true, { lastAppliedTabsAt: "2026-12-21" }), [[], ["mini"]]);
    assert.deepEqual(emptyReason(false, true, false), localTabs);
  });

  it("calls a device by its name or by what it is, never by its key, and says how many notes more there are", () => {
    assert.deepEqual(deviceCalled({ device: "9f6bef61", deviceName: "9f6bef61", form: "phone" }), ["手机", "your phone"]);
    assert.deepEqual(deviceCalled({ device: "9f6bef61", deviceName: "Studio Mac", form: "computer" }), ["Studio Mac", "Studio Mac"]);
    const paths = ["A/Plan.md", "B/Plan.md", "Notes/Gone.md", ...Array.from({ length: 9 }, (_, index) => `Notes/${index}.md`)];
    const rows = notesOf(paths, new Set(["B/Plan.md"]), naming);
    assert.deepEqual(drawn({ groups: [rows.slice(0, 3)] }), [["A/Plan:new", "B/Plan", "0:new"]]);
    assert.equal(rows.some(one => one.name[0].includes("Gone")), false);
    assert.deepEqual([rows.length, rows.at(-1)!.name], [9, ["还有 3 篇", "and 3 more"]]);
    assert.deepEqual(anotherOfferLabel({ note: "Review setup" }), ["另一个布局：Review setup", "Another layout: Review setup"]);
  });
});

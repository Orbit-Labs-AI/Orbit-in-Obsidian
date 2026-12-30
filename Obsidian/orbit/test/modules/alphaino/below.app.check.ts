import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { buildWorkers, packWorker } from "../../../scripts/build.ts";
import { cite } from "../../../src/modules/alphaino/cite.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { placeOf, spotOf, type FileKey } from "../../../src/shared/markdown/place.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, walk } from "../../e2e/hand.ts";
import { hosts, routeToStandIn, sampleKeys, StandInProviders } from "../../kit/accounts.ts";
import { VIEW } from "../comment/side-walk.ts";

const { shots } = appCheckArgs();
const providers = new StandInProviders();
const server = await providers.serve();

const harbourInitial = [
  "# Harbour",
  "",
  "First paragraph about twelve wooden fishing boats.",
  "",
  "Second paragraph about autumn mooring fees.",
  "",
  "Third paragraph about winter dry dock.",
  "",
].join("\n");
const tideInitial = "# Tide\n\nHigh tide arrives at 06:40 and 19:05.\n";
const oldInitial = "# Old\n\nSuperseded ledger from last year.\n";

const session = await openOrbitApp({
  name: "chat-below",
  deadlineMs: 150_000,
  seedFiles: {
    "Notes/Harbour.md": harbourInitial,
    "Notes/Tide.md": tideInitial,
    "Notes/Old.md": oldInitial,
  },
});
const workers = Object.fromEntries(Object.entries((await buildWorkers()).sources).map(([id, source]) => [id, packWorker(source)]));
await installWith(session.pluginDir, resolve(import.meta.dirname, "below-walk.ts"), "modules", true, workers);
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "below-"));

const SURFACE = `:is(${VIEW}, .orbit-margin-card[data-open], .orbit-dialog)`;
const COMMENT_BOX = SURFACE + " .orbit-composer .cm-content";
const composerReady = (surface: string) => {
  const box = document.querySelector<HTMLElement>(surface + " .orbit-composer .cm-content");
  return !!box && box.getClientRects().length > 0;
};
const entryActionShown = (words: readonly string[]) => hand.run((all: readonly string[]) => {
  const entry = document.querySelector<HTMLElement>('[data-entry="a1"]');
  return !!entry && [...entry.querySelectorAll<HTMLElement>("button, [role=button]")].some(one => one.getClientRects().length && getComputedStyle(one).visibility !== "hidden" && one.dataset.words !== "folded" && (all.includes(one.innerText.trim()) || all.some(word => one.getAttribute("aria-label") === word)));
}, words);
const pressEntryAction = async (label: string, words: readonly string[]) => {
  if (!await entryActionShown(words)) {
    await hand.reach("open the entry actions", () => {
      const entry = document.querySelector<HTMLElement>('[data-entry="a1"]');
      return entry ? [...entry.querySelectorAll<HTMLElement>(".orbit-thread-entry-actions button")].find(one => one.getClientRects().length && getComputedStyle(one).visibility !== "hidden" && one.dataset.words !== "folded" && ["More", "更多"].some(word => one.innerText.trim() === word || one.getAttribute("aria-label") === word)) ?? null : null;
    });
    await hand.until("the entry actions menu", () => Boolean(document.querySelector(".orbit-menu")));
  }
  await hand.press(label, words[0]!).catch(() => hand.press(label, words[1]!));
};

const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
const ready = async () => {
  await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
  await hand.run(routeToStandIn, server.port, Object.values(hosts));
};

const asked = async () => Promise.race([
  providers.next(),
  wait(9_000).then(() => assert.fail("nothing came to the provider")),
]);

let harbourAfterEdit = "";
const answerRaw = "本季共有 12 艘木质渔船停靠北码头 ⟦1⟧，高潮时段为 06:40 与 19:05 ⟦2⟧。";

const steps: [string, () => Promise<void>][] = [
  ["stage a real request, edit and delete sources, and open the chat-below sidebar", async () => {
    const blocked = await hand.run(async (key: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const press = (name: string, input: object, plan?: string) =>
        orbit.me.call(orbit.named(name), input, { press: orbit.press(), ...plan && { plan } });
      const entry = await new Promise<any>(found => {
        orbit.me.items(orbit.part("auth").of.points.find((one: any) => one.id === "auth.key-entry"), (items: any[]) => {
          if (items[0]) found(items[0]);
        });
      });
      const { account } = await (await entry.load()).connect({ provider: "google", label: "Walk key", key }, { caller: orbit.me, press: orbit.press() });
      const { models } = (await orbit.me.call(orbit.named("model.list"), { find: "gemini" })).out;
      const { model, levels: [level] } = models.find((one: any) => /flash/i.test(one.model));
      await press("model.choose", { model, ...level && { level } });
      await press("model.choose-account", { account });
      const { notice } = (await orbit.me.call(orbit.named("model.status"), {})).out.terms;
      const { plan } = await orbit.me.call(orbit.named("model.create-consent"), { account, model, notice }, { dry: true });
      await press("model.create-consent", { account, model, notice }, plan.seal);
      return (await orbit.me.call(orbit.named("model.status"), {})).out.blocked;
    }, sampleKeys.google);
    assert.equal(blocked, null);

    await hand.run(async () => {
      const { app } = window as any;
      await app.workspace.openLinkText("Notes/Harbour.md", "", false);
      await new Promise(done => setTimeout(done, 300));
      app.commands.executeCommandById("orbit:comment.open-new");
    });
    await hand.until("composer opens", composerReady, SURFACE);
    await hand.until("composer focused", (selector: string) => {
      const box = document.querySelector<HTMLElement>(selector)!;
      box.scrollIntoView({ block: "nearest" });
      return document.activeElement === box || (box.focus(), false);
    }, COMMENT_BOX);
    for (const ch of "@al") await hand.type(ch);
    await hand.until("mention list", () => [...document.querySelectorAll<HTMLElement>(".suggestion-container .suggestion-item")][0]?.innerText.includes("AlphainO"));
    await hand.key("Enter", "Enter", 13);
    for (const ch of "check fees") await hand.type(ch);
    await hand.press("comment", "评论").catch(() => hand.press("comment", "Comment"));

    await asked();
    const info = await hand.run(async () => {
      const { app } = window as any;
      const { orbit } = app.plugins.plugins.orbit.running;
      const col = orbit.part("agent").of.collections.find((one: any) => one.id === "agent.requests");
      const req = [...orbit.me.all(col)].find((row: any) => row.state === "working").request as string;
      const fileH = (await orbit.me.call(orbit.named("document.ensure-key"), { path: "Notes/Harbour.md" })).out.file as string;
      const fileT = (await orbit.me.call(orbit.named("document.ensure-key"), { path: "Notes/Tide.md" })).out.file as string;
      const fileO = (await orbit.me.call(orbit.named("document.ensure-key"), { path: "Notes/Old.md" })).out.file as string;
      const verH = (await orbit.me.call(orbit.named("docmodel.get"), { file: fileH })).out.version as string;
      const verT = (await orbit.me.call(orbit.named("docmodel.get"), { file: fileT })).out.version as string;
      const verO = (await orbit.me.call(orbit.named("docmodel.get"), { file: fileO })).out.version as string;
      return { req, fileH, fileT, fileO, verH, verT, verO };
    });

    const treeH = parse(harbourInitial);
    const placeH = placeOf(treeH, info.fileH as FileKey, spotOf([treeH.roots[1]!]));
    const cited = cite(answerRaw, [
      { n: 1, title: "Harbour", address: placeH },
      { n: 2, title: "Tide", address: info.fileT },
    ]);

    await hand.run(async (args: typeof info & { placeH: string }) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("belowwalk.record"), {
        request: args.req,
        sources: [
          { n: 1, address: args.placeH, revision: args.verH, title: "Harbour", cited: true, private: false },
          { n: 2, address: args.fileT, revision: args.verT, title: "Tide", cited: true, private: false },
          { n: 3, address: args.fileO, revision: args.verO, title: "Old", cited: false, private: false },
        ],
        left: 0,
        earlier: 1,
      });
    }, { ...info, placeH });
    await hand.run(async (request: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("agent.stop-request"), { request });
    }, info.req);
    await hand.until("request stopped", (request: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const col = orbit.part("agent").of.collections.find((one: any) => one.id === "agent.requests");
      return [...orbit.me.all(col)].some((row: any) => row.request === request && row.state === "stopped");
    }, info.req);
    if (await hand.run(() => Boolean(document.querySelector(".orbit-dialog")))) {
      await hand.press("close dialog", "Close").catch(() => hand.press("close dialog", "关闭"));
      await hand.until("dialog closed", () => !document.querySelector(".orbit-dialog"));
    } else {
      await hand.clickOn('.workspace-leaf-content[data-type="markdown"] .markdown-source-view .cm-sizer .cm-content');
      await hand.until("the margin card has closed", () => !document.querySelector(".orbit-margin-card[data-open] .orbit-composer"));
    }

    harbourAfterEdit = await hand.run(async (args: { req: string; fileO: string; cited: string }) => {
      const { app } = window as any;
      const { orbit } = app.plugins.plugins.orbit.running;
      const harbourFile = app.vault.getAbstractFileByPath("Notes/Harbour.md");
      const current = await app.vault.read(harbourFile);
      const updated = current.replace("twelve wooden fishing boats", "fourteen wooden fishing boats");
      await app.vault.modify(harbourFile, updated);
      const oldFile = app.vault.getAbstractFileByPath("Notes/Old.md");
      await app.vault.delete(oldFile);
      await orbit.me.call(orbit.named("document.update-register"), { deleted: [args.fileO] });
      await orbit.me.call(orbit.named("belowwalk.open"), { request: args.req, words: args.cited, cited: args.cited });
      return updated;
    }, { req: info.req, fileO: info.fileO, cited: cited.words });

    await hand.until("folded sources summary renders", () => {
      const btn = document.querySelector<HTMLButtonElement>(".orbit-walk-below button[aria-expanded]");
      return !!btn && /读了 3 篇笔记，其中 1 处已修改、1 处已不在|Read 3 notes, 1 has changed since, 1 is no longer there/.test(btn.textContent ?? "");
    });
    const layout = await hand.run(() => {
      const below = document.querySelector<HTMLElement>(".orbit-walk-below")!;
      const toggle = below.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
      const entry = below.closest<HTMLElement>('[data-entry="a1"]')!;
      const body = entry.querySelector<HTMLElement>(".orbit-thread-entry-body")!;
      const actions = [...entry.querySelectorAll<HTMLElement>(".orbit-thread-entry-actions button")].filter(one => one.getClientRects().length && getComputedStyle(one).visibility !== "hidden" && one.dataset.words !== "folded");
      const belowRect = below.getBoundingClientRect();
      const toggleRect = toggle.getBoundingClientRect();
      const bodyRect = body.getBoundingClientRect();
      const framedInside = [...below.querySelectorAll<HTMLElement>("*")].filter(el => {
        const s = getComputedStyle(el);
        return parseFloat(s.borderTopWidth) > 0 && parseFloat(s.borderBottomWidth) > 0 && parseFloat(s.borderLeftWidth) > 0 && parseFloat(s.borderRightWidth) > 0;
      }).length;
      return {
        expanded: toggle.getAttribute("aria-expanded"),
        toggleHeight: Math.round(toggleRect.height),
        toggleWidth: Math.round(toggleRect.width),
        bodyAboveBelow: bodyRect.bottom <= belowRect.top + 4,
        inlineActions: actions.length,
        framedInside,
      };
    });
    assert.equal(layout.expanded, "false");
    assert.ok(layout.toggleWidth > 80 && layout.toggleHeight > 16 && layout.toggleHeight <= 56, JSON.stringify(layout));
    assert.equal(layout.bodyAboveBelow, true, JSON.stringify(layout));
    assert.ok(layout.inlineActions <= 2, JSON.stringify(layout));
    assert.equal(layout.framedInside, 0, JSON.stringify(layout));
    await hand.picture("1-folded");
  }],

  ["unfold sources below answer and click an intact link to open Notes/Tide.md", async () => {
    await hand.clickOn(".orbit-walk-below button[aria-expanded]");
    await hand.until("sources list expanded", () => {
      const el = document.querySelector<HTMLElement>(".orbit-walk-below");
      const txt = el?.innerText ?? "";
      return el?.querySelector('button[aria-expanded="true"]') !== null
        && txt.includes("Harbour")
        && txt.includes("Tide")
        && /读过之后改过|Changed since/.test(txt)
        && /已经不在了|No longer there/.test(txt);
    });
    const edges = await hand.run(() => {
      const link = document.querySelector<HTMLElement>(".orbit-walk-below .orbit-item-link")!;
      const title = link.querySelector(".orbit-item-link-title")!.getBoundingClientRect();
      const icon = link.querySelector(".orbit-icon")!.getBoundingClientRect();
      const status = link.closest(".orbit-sentence-pattern-place")!.nextElementSibling!;
      const words = document.createRange();
      words.selectNodeContents(status);
      const box = words.getBoundingClientRect();
      return { inset: Math.round(box.left - title.left), below: box.top >= title.bottom, offset: Math.round((icon.top + icon.bottom - title.top - title.bottom) / 2) };
    });
    assert.equal(edges.inset, 0);
    assert.ok(edges.below && Math.abs(edges.offset) <= 1, JSON.stringify(edges));
    await hand.picture("2-unfolded");

    await hand.run(() => {
      const links = [...document.querySelectorAll<HTMLElement>('.orbit-walk-below [role="link"]')];
      const tide = links.find(one => one.textContent?.includes("Tide"));
      if (!tide) throw new Error("Tide link not found");
      tide.click();
    });
    await hand.until("Notes/Tide.md opened", () => {
      const view = (window as any).app.workspace.getActiveViewOfType((window as any).app.workspace.activeLeaf?.view?.constructor);
      return view?.file?.path === "Notes/Tide.md";
    });
  }],

  ["put answer below cursor paragraph via Notes.cursor() and restore in one Undo step", async () => {
    const cursorPos = await hand.run(async () => {
      const { app } = window as any;
      await app.workspace.openLinkText("Notes/Harbour.md", "", false);
      await new Promise(done => setTimeout(done, 250));
      const leaf = app.workspace.getLeavesOfType("markdown").find((one: any) => one.view?.file?.path === "Notes/Harbour.md");
      app.workspace.setActiveLeaf(leaf, { focus: true });
      const editor = leaf.view.editor;
      const text = editor.getValue();
      const idx = text.indexOf("First paragraph") + 6;
      const pos = editor.offsetToPos(idx);
      editor.setCursor(pos);
      const { orbit } = app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("belowwalk.cursor"), {})).out;
    });
    assert.equal(cursorPos?.path, "Notes/Harbour.md");
    assert.equal(typeof cursorPos?.offset, "number");

    await pressEntryAction("put into note", ["Put into the note", "放进笔记"]);
    await hand.until("answer inserted between paragraph 1 and 2", () => {
      const leaf = (window as any).app.workspace.getLeavesOfType("markdown").find((one: any) => one.view?.file?.path === "Notes/Harbour.md");
      const text: string = leaf?.view?.editor?.getValue() ?? "";
      const p1 = text.indexOf("First paragraph");
      const ans = text.indexOf("本季共有 12 艘木质渔船");
      const p2 = text.indexOf("Second paragraph");
      return p1 >= 0 && ans > p1 && p2 > ans;
    });
    await hand.picture("3-inserted");

    await hand.run(() => {
      const leaf = (window as any).app.workspace.getLeavesOfType("markdown").find((one: any) => one.view?.file?.path === "Notes/Harbour.md");
      leaf.view.editor.undo();
    });
    await hand.until("one editor undo restores exact note text", expected => {
      const leaf = (window as any).app.workspace.getLeavesOfType("markdown").find((one: any) => one.view?.file?.path === "Notes/Harbour.md");
      return leaf?.view?.editor?.getValue() === expected;
    }, harbourAfterEdit);
  }],

  ["post answer as an anchored comment on a real selection in Notes/Harbour.md", async () => {
    await hand.run(() => {
      const { app } = window as any;
      const leaf = app.workspace.getLeavesOfType("markdown").find((one: any) => one.view?.file?.path === "Notes/Harbour.md");
      app.workspace.setActiveLeaf(leaf, { focus: true });
      const editor = leaf.view.editor;
      const text: string = editor.getValue();
      const from = text.indexOf("Second paragraph about autumn mooring fees.");
      const to = from + "Second paragraph about autumn mooring fees.".length;
      editor.setSelection(editor.offsetToPos(from), editor.offsetToPos(to));
    });
    await wait(150);

    await pressEntryAction("as a comment", ["As a comment", "发表为评论"]);
    await hand.until("anchored comment created", () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const col = orbit.part("comment").of.collections.find((one: any) => one.id === "comment.threads");
      const all = [...orbit.me.all(col)];
      return all.some((row: any) => row.anchors?.length === 1);
    });
    await hand.picture("4-commented");
  }],
];

await walk(session, hand, "chat-below", ready, steps);

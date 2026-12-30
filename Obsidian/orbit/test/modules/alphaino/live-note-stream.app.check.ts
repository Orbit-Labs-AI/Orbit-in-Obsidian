import { appCheckArgs } from "../../kit/app-parts.ts";
// An answer that grows in an open note while the agent writes, in the real Obsidian: node test/modules/alphaino/live-note-stream.app.check.ts [folder for pictures]
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";
import { hosts, routeToStandIn, sampleKeys, StandInProviders } from "../../kit/accounts.ts";

const { shots } = appCheckArgs();
const providers = new StandInProviders();
const server = await providers.serve();

const HARBOUR = "Notes/Harbour.md";
const OTHER = "Notes/Other.md";
const INITIAL = "# Harbour fees\n\nTwelve boats lie in the harbour, and nine of them pay.\n\nThe rest of the ledger stays untouched.\n";
const QUESTION = INITIAL + "\n@AlphainO how many boats pay?";
const ASK = '.orbit-note-panel .orbit-action-row-end > .orbit-button[data-tone="main"]';

const session = await openOrbitApp({
  name: "live-note-stream",
  deadlineMs: 180_000,
  seedFiles: {
    [HARBOUR]: INITIAL,
    [OTHER]: "# Other\n\nJust another note.\n",
  },
});
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "live-"));

const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
const ready = async () => {
  await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
  await hand.run(routeToStandIn, server.port, Object.values(hosts));
  await hand.run(() => { (window as any).app.plugins.plugins.orbit.shell.host.language.value = "en"; });
};

const asked = async () => Promise.race([
  providers.next(),
  wait(12_000).then(() => assert.fail("nothing reached the provider")),
]);

const growingTexts = (): Promise<string[]> => hand.run(() =>
  [...document.querySelectorAll<HTMLElement>(".orbit-growing")].map(el => el.innerText.replace(/\s+/g, " ").trim()),
);

const editorTexts = (path: string): Promise<string[]> => hand.run((path: string) =>
  (window as any).app.workspace.getLeavesOfType("markdown")
    .filter((leaf: any) => leaf.view?.file?.path === path)
    .map((leaf: any) => leaf.view.editor.getValue() as string),
path);

const diskText = (path: string): Promise<string> => readFile(join(session.vault, path), "utf8");
const savedToDisk = async (path: string, wanted: string) => {
  let actual = "";
  for (const end = Date.now() + 8_000; Date.now() < end; await wait(100)) {
    actual = await diskText(path);
    if (actual === wanted) return;
  }
  assert.equal(actual, wanted, "finished answer written once to disk");
};

const activeRequest = (): Promise<{ readonly request: string; readonly state: string; readonly why: string | null } | null> => hand.run(() => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  const col = orbit.part("agent").of.collections.find((one: any) => one.id === "agent.requests");
  const rows = [...orbit.me.all(col)].sort((a: any, b: any) => a.$.made.n - b.$.made.n);
  const last = rows.at(-1);
  return last ? { request: last.request, state: last.state, why: last.why ?? null } : null;
});

const openNote = (path: string, split?: "vertical") => hand.run(async (path: string, split?: string) => {
  const { workspace, vault } = (window as any).app;
  const file = vault.getFileByPath(path);
  const leaf = split ? workspace.getLeaf("split", split) : workspace.getLeaf(false);
  await leaf.openFile(file, { state: { mode: "source", source: false } });
  workspace.setActiveLeaf(leaf, { focus: true });
}, path, split);

const askViaBox = async (questionText: string) => {
  await hand.run(async (path: string) => {
    const { workspace } = (window as any).app;
    const leaf = workspace.getLeavesOfType("markdown").find((one: any) => one.view?.file?.path === path);
    workspace.setActiveLeaf(leaf, { focus: true });
    const editor = leaf.view.editor;
    editor.focus();
    editor.setCursor({ line: 2, ch: 4 });
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("mention.open"), { path, answer: "instead" });
  }, HARBOUR);
  await hand.until("ask box dialog opens", () => Boolean(document.querySelector(".orbit-dialog .cm-content, .orbit-dialog textarea, .orbit-dialog input")));
  await hand.until("ask box field focused", () => {
    const field = document.querySelector<HTMLElement>(".orbit-dialog .cm-content, .orbit-dialog textarea, .orbit-dialog input");
    if (!field) return false;
    field.focus();
    return document.activeElement === field || field.contains(document.activeElement);
  });
  for (const ch of questionText) await hand.type(ch);
  await hand.until("Ask button enabled", () => {
    const btn = document.querySelector<HTMLButtonElement>('.orbit-dialog .orbit-button[data-tone="main"]');
    return Boolean(btn && !btn.disabled && btn.getAttribute("aria-disabled") !== "true");
  });
  await hand.clickOn('.orbit-dialog .orbit-button[data-tone="main"]');
  await hand.until("ask box dialog closes", () => !document.querySelector(".orbit-dialog"));
  return asked();
};

const steps: [string, () => Promise<void>][] = [
  ["connect stand-in Google provider, choose Gemini model, and consent", async () => {
    const blocked = await hand.run(async (key: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const press = (name: string, input: object, plan?: string) =>
        orbit.me.call(orbit.named(name), input, { press: orbit.press(), ...plan && { plan } });
      const entry = await new Promise<any>(found => {
        orbit.me.items(orbit.part("auth").of.points.find((one: any) => one.id === "auth.key-entry"), (items: any[]) => {
          if (items[0]) found(items[0]);
        });
      });
      const { account } = await (await entry.load()).connect({ provider: "google", label: "Live stream key", key }, { caller: orbit.me, press: orbit.press() });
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
  }],

  ["live answer streams in .orbit-growing overlay across split panes without writing file, drops on finish, writes once, and undoes in one step", async () => {
    await openNote(HARBOUR);
    await wait(300);
    await hand.run(() => {
      const { editor } = (window as any).app.workspace.activeEditor;
      editor.setValue(editor.getValue() + "\n");
      editor.setCursor({ line: editor.lastLine(), ch: 0 });
      editor.focus();
    });
    for (const ch of "@al") await hand.type(ch);
    await hand.until("mention list", () => !!document.querySelector<HTMLElement>(".suggestion-container .suggestion-item")?.innerText.includes("AlphainO"));
    await hand.key("Enter", "Enter", 13);
    for (const ch of "how many boats pay?") await hand.type(ch);
    await hand.until("Ask button appears", (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].some(one => one.getClientRects().length), ASK);
    await hand.clickOn(ASK);
    const asking = await asked();

    assert.deepEqual(await growingTexts(), [], "no empty .orbit-growing box before first token");

    asking.say("Nine of ");
    await hand.until("first chunk appears in .orbit-growing", () => {
      const boxes = [...document.querySelectorAll<HTMLElement>(".orbit-growing")];
      return boxes.length === 1 && boxes[0]!.innerText.includes("Nine of");
    });
    const noDuplicateInPanel = await hand.run(() =>
      ![...document.querySelectorAll<HTMLElement>(".orbit-note-panel")].some(el => el.innerText.includes("Nine of")),
    );
    assert.equal(noDuplicateInPanel, true, "streaming text is not duplicated inside .orbit-note-panel");
    assert.deepEqual(await editorTexts(HARBOUR), [QUESTION], "editor text untouched while streaming");
    await hand.picture("1-growing-single");

    await openNote(HARBOUR, "vertical");
    await hand.until("second split pane shows .orbit-growing", () => {
      const boxes = [...document.querySelectorAll<HTMLElement>(".orbit-growing")];
      return boxes.length === 2 && boxes.every(el => el.innerText.includes("Nine of"));
    });

    asking.say("the twelve boats pay.");
    await hand.until("both panes grow with second chunk", () => {
      const boxes = [...document.querySelectorAll<HTMLElement>(".orbit-growing")];
      return boxes.length === 2 && boxes.every(el => el.innerText.includes("Nine of the twelve boats pay."));
    });
    assert.deepEqual(await editorTexts(HARBOUR), [QUESTION, QUESTION], "neither pane modified while streaming");
    await hand.picture("2-growing-split");

    asking.end();
    const expectedWritten = QUESTION + "\n\nNine of the twelve boats pay.";
    await hand.until("overlay drops and finished answer is written once", (wanted: string) => {
      const leaves = (window as any).app.workspace.getLeavesOfType("markdown").filter((l: any) => l.view?.file?.path === "Notes/Harbour.md");
      return document.querySelectorAll(".orbit-growing").length === 0
        && leaves.length === 2
        && leaves.every((l: any) => l.view.editor.getValue() === wanted);
    }, expectedWritten);
    await savedToDisk(HARBOUR, expectedWritten);

    await hand.run((path: string) => {
      const { workspace } = (window as any).app;
      const leaves = workspace.getLeavesOfType("markdown").filter((l: any) => l.view?.file?.path === path);
      const active = workspace.activeEditor?.editor;
      active?.undo();
      if (leaves.length > 1) {
        const keep = leaves.find((l: any) => l.view?.editor === active) ?? leaves[0];
        for (const other of leaves) if (other !== keep) other.detach();
      }
    }, HARBOUR);
    await hand.until("one undo restores exact pre-answer text", (wanted: string) => {
      const leaf = (window as any).app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === "Notes/Harbour.md");
      return leaf?.view?.editor?.getValue() === wanted;
    }, QUESTION);
    assert.deepEqual(await growingTexts(), []);
  }],

  ["close and reopen note while streaming restores .orbit-growing, and Stop leaves zero overlays and file untouched", async () => {
    const before = (await editorTexts(HARBOUR))[0]!;
    await hand.run(async (path: string) => {
      const leaf = (window as any).app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === path);
      await leaf?.view?.save?.();
    }, HARBOUR);
    const asking = await askViaBox("Rewrite this sentence cleanly");

    asking.say("Draft replacement ");
    await hand.until("instead overlay appears in note", () => {
      const boxes = [...document.querySelectorAll<HTMLElement>(".orbit-growing")];
      return boxes.length === 1 && boxes[0]!.innerText.includes("Draft replacement");
    });

    await openNote(OTHER);
    await hand.until("overlay leaves DOM when note closes", () => document.querySelectorAll(".orbit-growing").length === 0);

    asking.say("part two.");
    await wait(150);

    await openNote(HARBOUR);
    await hand.until("reopened note restores accumulated .orbit-growing text", () => {
      const boxes = [...document.querySelectorAll<HTMLElement>(".orbit-growing")];
      return boxes.length === 1 && boxes[0]!.innerText.includes("Draft replacement part two.");
    });

    const req = await activeRequest();
    assert.ok(req, "active request exists");
    await hand.run(async (request: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("agent.stop-request"), { request });
    }, req.request);
    await hand.until("Stop clears .orbit-growing and marks request stopped", (request: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const col = orbit.part("agent").of.collections.find((one: any) => one.id === "agent.requests");
      const row = [...orbit.me.all(col)].find((one: any) => one.request === request);
      return row?.state === "stopped" && document.querySelectorAll(".orbit-growing").length === 0;
    }, req.request);

    assert.deepEqual(await editorTexts(HARBOUR), [before], "editor untouched after Stop");
    assert.equal(await diskText(HARBOUR), before, "file still holds the exact text from before the stopped request");
  }],

  ["stream error while note is closed leaves zero leftover overlay on reopen and file untouched", async () => {
    const before = (await editorTexts(HARBOUR))[0]!;
    const asking = await askViaBox("Rewrite one more time");

    asking.say("Before cut ");
    await hand.until("overlay opens before stream cut", () => {
      const boxes = [...document.querySelectorAll<HTMLElement>(".orbit-growing")];
      return boxes.length === 1 && boxes[0]!.innerText.includes("Before cut");
    });

    const req = await activeRequest();
    assert.ok(req);
    await openNote(OTHER);
    await hand.until("overlay gone while closed", () => document.querySelectorAll(".orbit-growing").length === 0);

    asking.cut();
    await hand.until("request fails with stream-cut", (request: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const col = orbit.part("agent").of.collections.find((one: any) => one.id === "agent.requests");
      const row = [...orbit.me.all(col)].find((one: any) => one.request === request);
      return row?.state === "failed";
    }, req.request);

    await openNote(HARBOUR);
    await wait(350);
    assert.deepEqual(await growingTexts(), [], "zero leftover .orbit-growing after reopening failed stream");
    assert.deepEqual(await editorTexts(HARBOUR), [before], "editor untouched after stream error");
    assert.ok(!(await diskText(HARBOUR)).includes("Before cut"), "disk file untouched after stream error");
  }],
];

await walk(session, hand, "live-note-stream", ready, steps);

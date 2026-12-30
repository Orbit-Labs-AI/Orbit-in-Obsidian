import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, shows, walk } from "../../e2e/hand.ts";

const HARBOUR_NOTE = [
  "# Harbour study",
  "",
  "Twelve boats lie in the harbour, and nine of them pay their seasonal berthing fee before May.",
  "",
  "The fee rises with the tide.",
  "",
  "Opening hours are Monday to Friday from eight to five.",
].join("\n") + "\n";

const LONG_LINE = Array.from({ length: 32 }, (_, i) => `Berth ${i + 1} records tide height, mooring fee, and winter watch schedule.`).join(" ");
const LONG_NOTE = `# Long log\n\n${LONG_LINE}\n`;

const shotsDir = appCheckArgs().shots;
const session = await openOrbitApp({
  name: "tool-card",
  deadlineMs: 140_000,
  seedFiles: {
    "Notes/Harbour study.md": HARBOUR_NOTE,
    "Notes/Long log.md": LONG_NOTE,
  },
});

const send = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params as never);
const hand = new Hand(send, shotsDir && join(shotsDir, "tool-card-"));

const ready = () => hand.until(
  "kernel, tool and inbox commands",
  () => !!(window as any).app?.plugins?.plugins?.orbit?.running
    && !!(window as any).app.commands.commands["orbit:inbox.open"],
);

const setView = async (width: number, height: number, lang: "en" | "zh", dark: boolean) => {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width <= 420 });
  await hand.run((lang: "en" | "zh", dark: boolean) => {
    const { app } = window as any;
    app.workspace.leftSplit?.collapse();
    app.workspace.rightSplit?.collapse();
    document.body.classList.toggle("theme-dark", dark);
    document.body.classList.toggle("theme-light", !dark);
    app.plugins.plugins.orbit.shell.host.language.value = lang;
  }, lang, dark);
  await new Promise(done => setTimeout(done, 180));
};

const clearView = async () => {
  await send("Emulation.clearDeviceMetricsOverride", {});
  await hand.run(() => {
    document.body.classList.remove("theme-dark");
    document.body.classList.add("theme-light");
    (window as any).app.plugins.plugins.orbit.shell.host.language.value = "en";
  });
};

const callMe = (id: string, input: unknown, withPress = false, expect?: readonly string[]) => hand.run(
  async (id: string, input: unknown, withPress: boolean, expect: readonly string[] | undefined) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const opts = (withPress || expect) ? { ...withPress && { press: orbit.press() }, ...expect && { expect } } : undefined;
    return (await orbit.me.call(orbit.named(id), input, opts)).out;
  },
  id, input, withPress, expect,
) as Promise<any>;

const startRun = (slot: string, key: string, steps: readonly unknown[], why?: string) => hand.run(
  (slot: string, key: string, steps: readonly unknown[], why: string | undefined) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const ac = new AbortController();
    const speaker = orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent", ac.signal);
    const pending = speaker.call(orbit.named("tool.run-steps"), { steps, ...why ? { why } : {} }, { key });
    const box = ((window as any).__toolRuns ??= {});
    box[slot] = { ac, done: false, out: null, err: null };
    pending.then(
      (res: any) => { box[slot].done = true; box[slot].out = res.out; },
      (err: any) => { box[slot].done = true; box[slot].err = String(err?.message ?? err); },
    );
  },
  slot, key, steps, why,
);

const waitRun = async (slot: string) => {
  await hand.until(`run ${slot} finished`, (slot: string) => !!(window as any).__toolRuns?.[slot]?.done, slot);
  const res = await hand.run((slot: string) => {
    const entry = (window as any).__toolRuns[slot];
    return { out: entry.out, err: entry.err };
  }, slot);
  assert.equal(res.err, null, `run ${slot} failed: ${res.err}`);
  return res.out;
};

const abortRun = (slot: string) => hand.run((slot: string) => {
  (window as any).__toolRuns?.[slot]?.ac?.abort();
}, slot);

const latestPlan = () => hand.run(() => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  const col = orbit.part("tool").of.collections.find((c: any) => c.id === "tool.plans");
  const all = [...orbit.me.all(col)].sort((a: any, b: any) => b.$.made.n - a.$.made.n);
  return all[0] ?? null;
}) as Promise<any>;

/** Lets AlphainO ask for these changes and opens the window in which the person decides. */
const openQuestion = async (slot: string, steps: readonly unknown[], why?: string) => {
  await startRun(slot, "walk-" + slot, steps, why);
  await hand.until(`plan ${slot} waits`, (slot: string) => {
    const box = (window as any).__toolRuns?.[slot];
    if (box?.err) throw new Error(slot + " failed: " + box.err);
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const col = orbit.part("tool").of.collections.find((c: any) => c.id === "tool.plans");
    const [plan] = [...orbit.me.all(col)].sort((a: any, b: any) => b.$.made.n - a.$.made.n);
    return plan?.state === "waits" && plan.asked.length === plan.chosen.length;
  }, slot);
  await callMe("tool.open-plan", { plan: (await latestPlan()).plan });
  await hand.until("the window is open", () => !!document.querySelector(".orbit-dialog .orbit-tool-card .orbit-action-row"));
};
/** Keeps a reference and gives the change that deletes it, as it was read. */
const deletionOf = async (fields: Record<string, unknown>) => {
  const { reference } = await callMe("cite.create-reference", fields);
  const revision = await hand.run((key: string) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const col = orbit.part("cite").of.collections.find((c: any) => c.id === "cite.references");
    return orbit.me.get(col, key)?.$?.revision ?? "";
  }, reference);
  assert.ok(reference && revision, "kept a synthetic reference and read its revision");
  return { operation: "cite.delete-reference", input: { reference }, expect: [revision] };
};
const closeQuestion = async () => {
  await hand.key("Escape", "Escape", 27);
  await hand.until("dialog closed", () => !document.querySelector(".orbit-dialog"));
};

/** Lets AlphainO ask for these changes below an answer, as a chat shows it. */
const askBelow = (slot: string, steps: readonly unknown[], why: string) => hand.run((slot: string, steps: readonly unknown[], why: string) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, stepsPoint = orbit.part("tool").of.points.find((p: any) => p.id === "tool.steps");
  let entry: any = null;
  orbit.me.items(stepsPoint, (items: any[]) => { entry = items[0]?.code ?? null; })();
  const ac = new AbortController(), box = ((window as any).__toolRuns ??= {});
  box[slot] = { ac, done: false, out: null, err: null };
  entry.run({ run: orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent", ac.signal), key: "walk-below-" + slot, on: "request:walk-below", steps, why }, ac.signal).then(
    (out: any) => { box[slot].done = true; box[slot].out = out; },
    (err: any) => { box[slot].done = true; box[slot].err = String(err?.message ?? err); },
  );
}, slot, steps, why);

const listApprovals = () => hand.run(() => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  const col = orbit.part("tool").of.collections.find((c: any) => c.id === "tool.approvals");
  return [...orbit.me.all(col)];
}) as Promise<any[]>;

const checkDialogOverflow = async (label: string) => {
  const over = await hand.run(() => {
    const dialog = document.querySelector<HTMLElement>(".orbit-dialog-body");
    if (!dialog) return ["missing .orbit-dialog-body"];
    const bad: string[] = [];
    if (dialog.scrollWidth > dialog.clientWidth + 2) {
      bad.push(`dialog-body ${dialog.scrollWidth}/${dialog.clientWidth}`);
    }
    const card = dialog.querySelector(".orbit-tool-card")!.getBoundingClientRect(), hangs = document.querySelector(".orbit-tool-card .orbit-action-row-end > .orbit-unfolding-action"), edge = dialog.getBoundingClientRect().right;
    for (const el of dialog.querySelectorAll<HTMLElement>(".orbit-tool-card *")) {
      const { width, right } = el.getBoundingClientRect(), most = hangs && (el === hangs || el.contains(hangs) || hangs.contains(el)) ? edge : card.right + 2;
      if (width > 0 && right > most) bad.push(`${el.className || el.tagName} ${Math.round(right)}/${Math.round(most)}`);
    }
    return bad;
  });
  assert.deepEqual(over, [], `${label}: horizontal overflow`);
};

let harbourFile = "";
let harbourAt = "";
let harbourVersion = "";
let longFile = "";
let longAt = "";
let longVersion = "";
let askTaskApproval = { id: "", rev: "" };
let askPatchApproval = { id: "", rev: "" };

await walk(session, hand, "tool-card in Obsidian", ready, [
  ["inbox waiting opens planDialog, one-centre counts hold at rest across 1100/620/360, light/dark, en/zh", async () => {
    const ensured = await callMe("document.ensure-key", { path: "Notes/Harbour study.md" });
    harbourFile = ensured.file;
    const doc = await callMe("docmodel.get", { file: harbourFile });
    harbourVersion = doc.version;
    const feeBlock = doc.blocks.find((b: any) => b.text.includes("The fee rises with the tide."));
    assert.ok(feeBlock, "found Harbour study fee paragraph");
    harbourAt = feeBlock.at;

    const ensuredLong = await callMe("document.ensure-key", { path: "Notes/Long log.md" });
    longFile = ensuredLong.file;
    const longDoc = await callMe("docmodel.get", { file: longFile });
    longVersion = longDoc.version;
    longAt = longDoc.blocks.find((b: any) => b.text.includes("Berth 1 records")).at;

    await callMe("tool.create-approval", { agent: "alphaino", rule: { kind: "ask", operation: "task.create" } }, true);
    await callMe("tool.create-approval", { agent: "alphaino", rule: { kind: "ask", operation: "docmodel.patch" } }, true);
    const rules = await listApprovals();
    const taskRule = rules.find((r: any) => r.decision.rule.operation === "task.create");
    const patchRule = rules.find((r: any) => r.decision.rule.operation === "docmodel.patch");
    askTaskApproval = { id: taskRule?.approval ?? "", rev: taskRule?.$?.revision ?? "" };
    askPatchApproval = { id: patchRule?.approval ?? "", rev: patchRule?.$?.revision ?? "" };
    assert.ok(askTaskApproval.id && askPatchApproval.id, "created ask approvals");

    await startRun("r1", "walk-r1", [
      { operation: "task.create", input: { title: "Ask the harbour office about the fee" } },
      { operation: "task.create", input: { title: "Check the tide table of 2027", due: "2027-05-01" } },
      {
        operation: "docmodel.patch",
        input: {
          file: harbourFile,
          since: harbourVersion,
          edits: [{ do: "replace", at: harbourAt, text: "The fee rises with the tide; by how much is open." }],
        },
      },
    ], "Collected two open questions and updated the fee sentence.");

    await hand.until("plan r1 waits", () => {
      const box = (window as any).__toolRuns?.r1;
      if (box?.err) throw new Error("r1 failed: " + box.err);
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const col = orbit.part("tool").of.collections.find((c: any) => c.id === "tool.plans");
      const p = [...orbit.me.all(col)].sort((a: any, b: any) => b.$.made.n - a.$.made.n)[0];
      return p?.state === "waits" && p.chosen.length === 3 && p.asked.length === 3;
    });

    await setView(1100, 800, "en", false);
    await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:inbox.open"); });
    await hand.until(
      "waiting entry in inbox",
      () => {
        const view = document.querySelector<HTMLElement>(".workspace-leaf-content[data-type='orbit-inbox.main']");
        return !!view?.innerText.includes("AlphainO");
      },
    );
    await hand.run(() => {
      const row = [...document.querySelectorAll<HTMLElement>(".workspace-leaf-content[data-type='orbit-inbox.main'] [role=row][data-id*='/']")]
        .find(el => el.innerText.includes("AlphainO"));
      row?.focus();
    });
    await hand.key("Enter", "Enter", 13);
    await hand.until("planDialog opens", () => document.querySelectorAll('.orbit-dialog .orbit-tool-card input[type="checkbox"]').length === 3);
    await hand.until("english headline rendered", () => document.querySelector(".orbit-dialog-title")?.textContent === "AlphainO wants to make 3 changes");

    const counts = await hand.run(() => {
      const card = document.querySelector<HTMLElement>(".orbit-dialog .orbit-tool-card")!;
      const visibleButtons = [...card.querySelectorAll<HTMLElement>("button")].filter(el => el.getClientRects().length > 0);
      const accentButtons = visibleButtons.filter(el => el.getAttribute("data-tone") === "main" || el.getAttribute("data-tone") === "danger");
      const quietButtons = visibleButtons.filter(el => el.classList.contains("orbit-button") && el.getAttribute("data-tone") === "quiet");
      const headlineColor = getComputedStyle(document.querySelector(".orbit-dialog-title")!).color;
      const quietDetails = quietButtons.map(el => ({ text: el.innerText.trim(), color: getComputedStyle(el).color }));
      const quietSameInk = quietButtons.length > 0 && quietDetails.every(item => item.color === headlineColor);
      const framedInside = [...card.querySelectorAll<HTMLElement>("*")].filter(el => {
        if (el.tagName === "BUTTON" || el.closest(".orbit-checkbox")) return false;
        const cs = getComputedStyle(el);
        const hasBorder = parseFloat(cs.borderTopWidth) > 0 && cs.borderTopColor !== "rgba(0, 0, 0, 0)";
        const hasShadow = cs.boxShadow !== "none";
        return el.getClientRects().length > 0 && (hasBorder || hasShadow);
      }).length;
      const expanded = card.querySelector<HTMLButtonElement>(".orbit-disclosure-word[aria-expanded]")?.getAttribute("aria-expanded");
      return {
        visibleButtons: visibleButtons.length,
        accentButtons: accentButtons.length,
        quietSameInk,
        headlineColor,
        quietDetails,
        framedInside,
        expanded,
      };
    });
    assert.ok(counts.visibleButtons <= 4, `visible buttons at rest <= 4, got ${counts.visibleButtons}`);
    assert.equal(counts.accentButtons, 1, "exactly one accent button (Allow)");
    assert.equal(counts.quietSameInk, true, `quiet buttons use text ink color (headline=${counts.headlineColor}, quiet=${JSON.stringify(counts.quietDetails)})`);
    assert.equal(counts.framedInside, 0, "no nested framed boxes inside dialog");
    assert.equal(counts.expanded, "false", "among several changes the comparison of a text opens at its line");
    await checkDialogOverflow("rest-1100-en-light");
    await hand.picture("1-rest-1100-en-light");

    await setView(1100, 800, "zh", true);
    await hand.until("zh headline", () => document.querySelector(".orbit-dialog-title")?.textContent === "AlphainO 想做 3 项修改");
    await checkDialogOverflow("rest-1100-zh-dark");

    await setView(620, 800, "en", false);
    await checkDialogOverflow("rest-620-en-light");

    await setView(360, 780, "zh", true);
    await checkDialogOverflow("rest-360-zh-dark");
    const touchHeights = await hand.run(() => {
      const card = document.querySelector<HTMLElement>(".orbit-dialog .orbit-tool-card")!;
      return [...card.querySelectorAll<HTMLElement>(".orbit-button, .orbit-disclosure-word")].map(el => ({
        text: el.innerText.trim(),
        h: Math.round(el.getBoundingClientRect().height),
      }));
    });
    assert.ok(touchHeights.length >= 3 && touchHeights.every(item => item.h >= 44), `360px touch targets >= 44px: ${JSON.stringify(touchHeights)}`);
    await hand.picture("2-rest-360-zh-dark");

    await setView(360, 780, "en", false);
    await checkDialogOverflow("rest-360-en-light");
  }],

  ["every change stands open with what its sentence doesn't say, and its comparison; unticking skips step 2 and Allow executes the rest after 500ms guard", async () => {
    await setView(1100, 800, "en", false);
    await hand.press("open the comparison", "See note changes");
    await hand.until("diff rendered", () => !!document.querySelector(".orbit-dialog .orbit-diff"));

    const details = await hand.run(() => {
      const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!;
      const boxes = [...dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
      const labels = boxes.map(b => b.closest("label")?.innerText.trim() ?? "");
      const diffText = dialog.querySelector<HTMLElement>(".orbit-diff")?.innerText ?? "";
      return {
        labels,
        diffText,
        repeatsTitle: dialog.innerText.includes("What is to be done"),
        hasDueField: /Due date\s+1 May/.test(dialog.innerText) && !dialog.innerText.includes("omitted uses the default"),
        indents: [...dialog.querySelectorAll<HTMLElement>(".orbit-checkbox-label, .orbit-property-list, .orbit-disclosure")].map(el => Math.round(el.getBoundingClientRect().left)),
        heads: dialog.querySelectorAll(".orbit-diff-head").length,
      };
    });
    assert.equal(details.labels.length, 3);
    assert.ok(details.labels.every(l => l.length > 0), `every checkbox has a screen-reader label: ${JSON.stringify(details.labels)}`);
    assert.equal(details.repeatsTitle, false, "verbatim title from task.create is not repeated below its sentence");
    assert.equal(details.hasDueField, true, "what the sentence doesn't say stands below it with its name, a day as a day");
    assert.ok(Math.max(...details.indents) - Math.min(...details.indents) <= 1, `all of it begins under the first letter of the sentence: ${details.indents}`);
    assert.ok(details.diffText.includes("by how much is open"), `diff shows incoming words: ${details.diffText}`);
    await checkDialogOverflow("unfolded-1100-en-light");
    await hand.picture("3-unfolded-1100-en-light");
    await setView(1100, 800, "zh", false);
    await hand.until("zh unfolded", () => document.querySelector(".orbit-dialog-title")?.textContent === "AlphainO 想做 3 项修改");
    const zhUnfolded = await hand.run(() => {
      const text = document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? "";
      return { repeatsTitle: text.includes("要做什么"), hasDue: /截止日期\s+5月1日/.test(text) };
    });
    assert.equal(zhUnfolded.repeatsTitle, false, "Chinese dialog does not repeat verbatim title");
    assert.equal(zhUnfolded.hasDue, true, "Chinese dialog keeps other declared fields");
    await checkDialogOverflow("unfolded-1100-zh-light");
    await hand.picture("unfolded-1100x800-zh-light");
    await setView(390, 844, "zh", true);
    await checkDialogOverflow("unfolded-390-zh-dark");
    await hand.picture("unfolded-390x844-zh-dark");
    await setView(1100, 800, "en", false);

    await hand.reach("untick step 2", () => document.querySelectorAll<HTMLElement>('.orbit-dialog .orbit-checkbox-row')[1]);
    await hand.until("chosen synced to [1,3]", () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const col = orbit.part("tool").of.collections.find((c: any) => c.id === "tool.plans");
      const p = [...orbit.me.all(col)].sort((a: any, b: any) => b.$.made.n - a.$.made.n)[0];
      return p?.chosen?.join(",") === "1,3" && p?.asked?.join(",") === "1,3";
    });

    await new Promise(done => setTimeout(done, 600));
    await hand.press("allow changes", "Allow 2 changes");
    const became = await waitRun("r1");
    assert.equal(became.state, "done");
    assert.deepEqual(became.steps.map((s: any) => s.state), ["done", "left-out", "done"]);

    const noteAfter = await hand.run(() => {
      const { vault } = (window as any).app;
      return vault.read(vault.getFileByPath("Notes/Harbour study.md"));
    });
    assert.ok(noteAfter.includes("The fee rises with the tide; by how much is open."), "note was patched in vault");

    await hand.key("Escape", "Escape", 27);
    await hand.until("dialog closed", () => !document.querySelector(".orbit-dialog"));
  }],

  ["one change is the title of the window, without a box, a repetition or an id, and Don’t allow declines immediately", async () => {
    await openQuestion("r2", [await deletionOf({ kind: "book", title: "Winter Moorings Atlas", authors: [{ family: "Chen", given: "Lin" }], issued: "2026" })]);
    const openState = await hand.run(() => ({
      title: document.querySelector<HTMLElement>(".orbit-dialog-title")?.innerText.trim(),
      boxes: document.querySelectorAll('.orbit-dialog input[type="checkbox"]').length,
      text: document.querySelector<HTMLElement>(".orbit-dialog .orbit-tool-card")?.innerText ?? "",
    }));
    assert.equal(openState.title, 'AlphainO wants to delete the reference "Winter Moorings Atlas"');
    assert.equal(openState.boxes, 0, "one change has no box");
    assert.doesNotMatch(openState.text, /reference:|Winter Moorings/, "nothing is said twice, and nobody reads an id");
    assert.match(openState.text, /needs your permission/, "reason line explains why it asks");
    await hand.picture("4-always-ask-open");

    await hand.press("decline immediately", "Don’t allow");
    const became = await waitRun("r2");
    assert.equal(became.state, "declined");
    await closeQuestion();
  }],

  ["one changed text stands open below the title, what nobody can take back is in the colour of a warning, and a no can say what to do instead", async () => {
    const doc = await callMe("docmodel.get", { file: harbourFile }), opening = doc.blocks.find((b: any) => b.text.includes("Opening hours are Monday"));
    await openQuestion("r3", [{ operation: "docmodel.patch", input: { file: harbourFile, since: doc.version, edits: [{ do: "replace", at: opening.at, text: "Opening hours are Monday to Saturday from eight to six." }] } }], "The office now opens on Saturdays.");
    const one = await hand.run(() => {
      const card = document.querySelector<HTMLElement>(".orbit-dialog .orbit-tool-card")!;
      return { title: document.querySelector<HTMLElement>(".orbit-dialog-title")!.innerText.trim(), boxes: card.querySelectorAll('input[type="checkbox"]').length, folds: card.querySelectorAll(".orbit-disclosure-word").length, heads: card.querySelectorAll(".orbit-diff-head").length, diff: card.querySelector<HTMLElement>(".orbit-diff")?.innerText ?? "" };
    });
    assert.deepEqual([one.title, one.boxes, one.folds, one.heads], ['AlphainO wants to change "Notes/Harbour study.md" (1 edit)', 0, 0, 1]);
    assert.match(one.diff, /Monday to Saturday/);
    await hand.picture("7-one-text-1100-en-light");
    await setView(390, 844, "zh", true);
    await hand.until("zh title", () => /^AlphainO 想修改/.test(document.querySelector(".orbit-dialog-title")?.textContent ?? ""));
    await checkDialogOverflow("one-text-390-zh-dark");
    await hand.picture("7-one-text-390-zh-dark");
    await setView(1100, 800, "en", false);
    await hand.press("decline the text", "Don’t allow");
    await waitRun("r3");
    await closeQuestion();

    const deletion = await deletionOf({ kind: "book", title: "Summer Moorings Atlas", authors: [{ family: "Chen", given: "Lin" }], issued: "2027" });
    await openQuestion("r4", [{ operation: "cite.export-references", input: { path: "Summer.bib" } }, deletion, { operation: "document.create", input: { title: "Autumn fees" } }, { operation: "card.fetch", input: { url: "https://harbour.example/atlas" } }], "The atlas has a new edition.");
    const grave = await hand.run(() => {
      const card = document.querySelector<HTMLElement>(".orbit-dialog .orbit-tool-card")!, line = card.querySelector<HTMLElement>(".orbit-tool-reason")!, allow = card.querySelector<HTMLElement>("button[data-tone=danger]");
      const quiet = card.querySelector<HTMLElement>(".orbit-sentence-pattern")!, focused = document.activeElement as HTMLElement;
      return { words: [...card.querySelectorAll<HTMLElement>(".orbit-tool-reason")].map(one => one.innerText), colour: getComputedStyle(line).color, quiet: getComputedStyle(quiet).color, ink: getComputedStyle(document.querySelector(".orbit-dialog-title")!).color, allow: allow?.innerText.trim(), focus: focused.getAttribute("type") ?? focused.innerText };
    });
    assert.deepEqual([grave.words, grave.allow, grave.focus], [["It writes a file into this vault, which Orbit can’t take back.", "It happens in this vault or on this device, and Orbit may not be able to take it back.", "It leaves Orbit and can’t be taken back."], "Allow", "checkbox"]);
    assert.equal(new Set([grave.colour, grave.quiet, grave.ink]).size, 3, `only what can't be taken back has the colour of a warning: ${JSON.stringify(grave)}`);
    await hand.picture("8-for-good-1100-en-light");
    await setView(1100, 800, "zh", true);
    await hand.until("zh title", () => document.querySelector(".orbit-dialog-title")?.textContent === "AlphainO 想做 4 项修改");
    await hand.picture("8-for-good-1100-zh-dark");
    await setView(1100, 800, "en", false);

    await hand.reach("the other ways", () => document.querySelector(".orbit-dialog .orbit-action-row-end button"));
    await hand.press("say what to do instead", "Don’t allow, and say what to do instead…");
    await hand.until("the field takes what one writes", () => !!document.activeElement?.closest(".orbit-dialog .orbit-writing-field"));
    await hand.type("Keep the old edition too");
    await hand.until("the words stand there", () => document.querySelector<HTMLElement>(".orbit-dialog .orbit-writing-field")?.innerText.includes("Keep the old edition too") || document.querySelector<HTMLTextAreaElement>(".orbit-dialog .orbit-writing-field textarea")?.value === "Keep the old edition too");
    await checkDialogOverflow("instead-1100-en-light");
    await hand.picture("9-what-instead-1100-en-light");
    await hand.press("send the no", "Don’t allow, and send");
    const told = await waitRun("r4");
    assert.deepEqual([told.state, told.said], ["declined", "Keep the old edition too"]);
    await closeQuestion();
  }],

  ["reversible changes run at once, below-answer folds and unfolds cleanly, and a waiting question never steals typing focus", async () => {
    await callMe("tool.delete-approval", { approval: askTaskApproval.id }, true, askTaskApproval.rev ? [askTaskApproval.rev] : undefined);
    await callMe("tool.delete-approval", { approval: askPatchApproval.id }, true, askPatchApproval.rev ? [askPatchApproval.rev] : undefined);

    const doc = await callMe("docmodel.get", { file: harbourFile });
    const openingBlock = doc.blocks.find((b: any) => b.text.includes("Opening hours are Monday"));
    assert.ok(openingBlock, "found opening hours block");

    const ran = await hand.run(async (file: string, since: string, at: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const stepsPoint = orbit.part("tool").of.points.find((p: any) => p.id === "tool.steps");
      let entry: any = null;
      const stop = orbit.me.items(stepsPoint, (items: any[]) => { entry = items[0]?.code ?? null; });
      stop();
      const speaker = orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent");
      const out = await entry.run({
        run: speaker,
        key: "walk-below-done",
        on: "request:walk-below",
        steps: [
          { operation: "task.create", input: { title: "Publish summer timetable" } },
          {
            operation: "docmodel.patch",
            input: {
              file,
              since,
              edits: [{ do: "replace", at, text: "Opening hours are Monday to Saturday from eight to six." }],
            },
          },
        ],
      }, new AbortController().signal);
      return out;
    }, harbourFile, doc.version, openingBlock.at);
    assert.equal(ran.state, "done", "reversible changes ran immediately without asking");

    await hand.run(() => {
      const plugin = (window as any).app.plugins.plugins.orbit;
      const { orbit } = plugin.running;
      const { shell } = plugin;
      const point = orbit.part("agent").of.points.find((p: any) => p.id === "agent.below-answer");
      let draw: any = null;
      const stop = orbit.me.items(point, (items: any[]) => { draw = items.find((i: any) => i.id === "tool.changes")?.code?.draw ?? null; });
      stop();
      const hostWrap = document.createElement("div");
      hostWrap.id = "walk-below-host";
      hostWrap.style.cssText = "position:fixed;inset:48px 24px auto auto;width:540px;max-height:70vh;overflow:auto;z-index:9999;padding:18px;background:var(--background-primary);border:1px solid var(--background-modifier-border);border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,0.2);container:orbit / inline-size;";
      const typing = document.createElement("input");
      typing.id = "walk-typing-input";
      typing.value = "Drafting harbour notes";
      typing.style.cssText = "display:block;width:100%;margin-bottom:12px;";
      const mountEl = document.createElement("div");
      hostWrap.append(typing, mountEl);
      document.body.append(hostWrap);
      const ac = new AbortController();
      const stay = orbit.stay(orbit.me, ac.signal);
      draw({ el: mountEl, signal: ac.signal, host: shell.host, input: { request: "request:walk-below" }, title: () => {}, pressed: shell.pressed, close: () => ac.abort() }, stay);
      (window as any).__walkBelowCleanup = () => { ac.abort(); hostWrap.remove(); };
    });

    await hand.until("below-answer folded line", () => {
      const btn = document.querySelector<HTMLButtonElement>("#walk-below-host button[aria-expanded]");
      return btn?.getAttribute("aria-expanded") === "false" && btn.innerText.includes("2 changes");
    });

    await hand.press("unfold below-answer", "2 changes");
    await hand.until("item links shown", () => document.querySelectorAll("#walk-below-host .orbit-item-link").length >= 2);
    await hand.press("open note diff", "See note changes");
    await hand.until("below-answer diff visible", () => !!document.querySelector("#walk-below-host .orbit-diff"));
    await hand.picture("5-below-answer-open");

    await callMe("tool.create-approval", { agent: "alphaino", rule: { kind: "ask", operation: "task.create" } }, true);
    await hand.run(() => { document.getElementById("walk-typing-input")!.focus(); });
    await askBelow("focus", [
      { operation: "task.create", input: { title: "Check storm buoys" } },
      { operation: "task.create", input: { title: "Order two spare lamps", due: "2027-03-01", priority: "high" } },
      { operation: "task.create", input: { title: "Charge the old lamps", parent: { $step: 2, get: "task" } } },
    ], "Three things are left before the winter.");

    await hand.until("inline question appears without stealing focus", () => !!document.querySelector("#walk-below-host .orbit-tool-headline"));
    const activeId = await hand.run(() => document.activeElement?.id ?? "");
    assert.equal(activeId, "walk-typing-input", "question never interrupts typing beside it");
    const inline = await hand.run(() => {
      const card = document.getElementById("walk-below-host")!;
      return { headline: card.querySelector<HTMLElement>(".orbit-tool-headline")!.innerText, boxes: card.querySelectorAll('input[type="checkbox"]').length, text: card.innerText };
    });
    assert.deepEqual([inline.headline, inline.boxes], ["AlphainO wants to make 3 changes", 3], "the card in a chat has the order of the window");
    assert.match(inline.text, /Parent task\s+From “Make a task: Order two spare lamps”/);
    await hand.run(() => { document.querySelector("#walk-below-host .orbit-tool-headline")!.scrollIntoView({ block: "start" }); });
    await hand.picture("10-in-a-chat-1100-en-light");
    await setView(390, 844, "zh", true);
    await hand.run(() => { const host = document.getElementById("walk-below-host")!; host.style.width = "390px"; host.style.inset = "0"; host.style.maxHeight = "none"; host.querySelector(".orbit-tool-headline")!.scrollIntoView({ block: "start" }); });
    await hand.until("zh card", () => document.querySelector<HTMLElement>("#walk-below-host .orbit-tool-headline")?.innerText === "AlphainO 想做 3 项修改");
    const beside = await hand.run(() => [...document.querySelectorAll("#walk-below-host .orbit-property-list-line")].map(line => {
      const [name, value] = [...line.children].map(part => { const range = document.createRange(); range.selectNodeContents(part); return [...range.getClientRects()]; });
      return { off: Math.round(Math.abs(name![0]!.top + name![0]!.height / 2 - value![0]!.top - value![0]!.height / 2)), lines: new Set(value!.map(rect => Math.round(rect.top))).size };
    }));
    assert.ok(beside.some(({ lines }) => lines > 1) && beside.every(({ off }) => off <= 4), `a name stands beside the first line of its value: ${JSON.stringify(beside)}`);
    await hand.picture("10-in-a-chat-390-zh-dark");
    await setView(1100, 800, "en", false);
    await hand.press("decline inline question", "Don’t allow");
    await waitRun("focus");

    await askBelow("export", [{ operation: "cite.export-references", input: { path: "Harbour.bib" } }], "For the printers.");
    await hand.until("the export is asked for", () => document.querySelector<HTMLElement>("#walk-below-host .orbit-tool-headline")?.innerText.includes("Harbour.bib"));
    await new Promise(done => setTimeout(done, 600));
    await hand.press("allow the export", "Allow");
    assert.equal((await waitRun("export")).state, "done");
    await hand.reach("take the answer back", () => [...document.querySelectorAll<HTMLElement>("#walk-below-host button")].find(one => one.innerText.trim() === "Take back all 3"));
    await hand.until("the reason stands there", () => document.getElementById("walk-below-host")!.innerText.includes("Stayed as it is: The file is in this vault; delete it yourself if you don’t need it"));
    assert.equal(await hand.run(() => document.getElementById("walk-below-host")!.innerText.includes("changed again since")), false, "nobody has changed the file since");
    await hand.picture("11-taken-back-1100-en-light");
    await hand.run(() => { (window as any).__walkBelowCleanup?.(); });
  }],

  ["50 changes and a long note diff can be read to the end and closing with Escape decides nothing", async () => {
    await callMe("tool.create-approval", { agent: "alphaino", rule: { kind: "ask", operation: "docmodel.patch" } }, true);
    const fifty = [
      ...Array.from({ length: 49 }, (_, i) => ({ operation: "task.create", input: { title: `Harbour item ${i + 1}` } })),
      {
        operation: "docmodel.patch",
        input: {
          file: longFile,
          since: longVersion,
          edits: [{ do: "replace", at: longAt, text: LONG_LINE.replace("Berth 32 records", "Berth 32 confirms FINAL-MARKER") }],
        },
      },
    ];
    await startRun("r50", "walk-r50", fifty);
    await hand.until("plan r50 waits", () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const col = orbit.part("tool").of.collections.find((c: any) => c.id === "tool.plans");
      const p = [...orbit.me.all(col)].sort((a: any, b: any) => b.$.made.n - a.$.made.n)[0];
      return p?.state === "waits" && p?.steps?.length === 50;
    });
    const planKey = (await latestPlan()).plan;
    await callMe("tool.open-plan", { plan: planKey });
    await hand.until("50 changes dialog open", () => document.querySelectorAll('.orbit-dialog input[type="checkbox"]').length === 8 && document.querySelector(".orbit-dialog-title")?.textContent === "AlphainO wants to make 50 changes");
    await hand.picture("6-fifty-changes-at-rest");
    await hand.press("show the other changes", "Show 42 more");
    await hand.until("50 checkboxes rendered", () => document.querySelectorAll('.orbit-dialog input[type="checkbox"]').length === 50);

    const footAt = () => hand.run(() => {
      const foot = [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-tool-card button")].find(el => el.innerText.trim() === "Allow")!.getBoundingClientRect(), frame = document.querySelector(".orbit-dialog")!.getBoundingClientRect();
      return { top: Math.round(foot.top - frame.top), inside: foot.bottom <= frame.bottom && foot.top >= frame.top };
    });
    const footFirst = await footAt();
    await hand.reach("open the last comparison", () => document.querySelector<HTMLElement>(".orbit-dialog .orbit-disclosure-word"));
    await hand.until("the long comparison is drawn", () => !!document.querySelector(".orbit-dialog .orbit-diff"));

    const fiftyCheck = await hand.run(() => {
      const body = document.querySelector<HTMLElement>(".orbit-dialog-body")!;
      body.scrollTop = body.scrollHeight;
      const boxes = [...body.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
      const allLabeled = boxes.every(b => (b.closest("label")?.innerText.trim().length ?? 0) > 0);
      const hasEndMarker = body.innerText.includes("FINAL-MARKER");
      const lastRect = body.querySelector(".orbit-diff")?.getBoundingClientRect();
      const bodyRect = body.getBoundingClientRect();
      return {
        count: boxes.length,
        allLabeled,
        hasEndMarker,
        scrolled: body.scrollTop > 0,
        lastVisible: !!lastRect && lastRect.bottom <= bodyRect.bottom + 4,
      };
    });
    assert.equal(fiftyCheck.count, 50);
    assert.equal(fiftyCheck.allLabeled, true, "all 50 ticks have accessible labels");
    assert.equal(fiftyCheck.hasEndMarker, true, "long note diff is readable to its end");
    assert.equal(fiftyCheck.scrolled, true, "dialog body scrolls");
    const footLast = await footAt();
    assert.deepEqual([footFirst.inside, footLast.inside, footLast.top], [true, true, footFirst.top], "Allow stays at the foot of the window however far one reads");
    await checkDialogOverflow("fifty-changes");
    await hand.picture("6-fifty-changes");

    await hand.key("Escape", "Escape", 27);
    await hand.until("dialog closed", () => !document.querySelector(".orbit-dialog"));
    const stillWaiting = await latestPlan();
    assert.equal(stillWaiting?.state, "waits", "Escape closes dialog and decides nothing");
    await abortRun("r50");
    await clearView();
  }],
]);

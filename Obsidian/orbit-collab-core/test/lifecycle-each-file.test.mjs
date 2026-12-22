import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { createDevice, cutAt, decisionAbout, openInEditor, pageWithId, startDevice, taskAbout, threadOn, uuid, whileWaitingForSync } from "./helpers/lifecycle-devices.mjs";

const DECISION = uuid(1), THREAD = uuid(2), TASK = uuid(3);
const PLAN = "Notes/plan.md", OTHER = "Notes/other.md", PICTURE = "Attachments/plan.png";
const FOREIGN = pageWithId(9, "另一位成员的正文\r\n");
const locked = (...folders) => ({ schema: 1, enforce: true, rules: Object.fromEntries(folders.map(folder => [folder, { owners: ["maint"], editors: ["maint"] }])) });
const paths = operation => operation.documents.map(entry => entry.path);
const remove = (device, targets, options = {}) => device.service.apply({ action: "delete", paths: targets, ...options });

describe("each file is looked at again right before it goes", () => {
  it("a page that changes while an earlier one goes to the trash stays, and the member reads which one", async t => {
    const device = await startDevice(t, { [PLAN]: "first\n", [OTHER]: "other\n" });
    device.gate.faults.after("trash", { path: OTHER }, () => device.put(PLAN, FOREIGN));
    const { operation } = await remove(device, [OTHER, PLAN]);
    assert.deepEqual([operation.state, paths(operation), device.textOf(PLAN)], ["applied", [OTHER], FOREIGN]);
    assert.match(device.notices.join(), /Notes\/plan\.md changed after you confirmed the delete, so Orbit left it as it is/);
  });

  it("a file that appears in a folder keeps the folder, and its name is told", async t => {
    const device = await startDevice(t, { [OTHER]: "other\n", "Old/a.md": "a\n" });
    device.gate.faults.after("trash", { path: OTHER }, () => device.put("Old/new.md", "written meanwhile\n"));
    await remove(device, [OTHER, "Old"]);
    assert.deepEqual(device.paths("Old/"), ["Old/a.md", "Old/new.md"]);
    assert.match(device.notices.join(), /Old\/new\.md changed/);
  });

  it("a single page that changes in the last moment stays, and the deletion is refused instead of reported as done", async t => {
    const device = await startDevice(t, { [PLAN]: "first\n" });
    device.gate.faults.after("write", { path: /log\/lifecycle\// }, () => device.put(PLAN, FOREIGN));
    await assert.rejects(remove(device, [PLAN]), error => error.code === "CONFLICT" && /plan\.md changed in the meantime, so nothing was done/.test(error.message));
    assert.deepEqual([device.textOf(PLAN), device.operations()], [FOREIGN, ["delete:rolled-back"]]);
  });

  it("a picture that is replaced after its page has gone stays", async t => {
    const device = await startDevice(t, { [PLAN]: "![[Attachments/plan.png]]\n", [PICTURE]: "old" });
    device.gate.faults.after("trash", { path: PLAN }, () => device.put(PICTURE, "new"));
    const { operation } = await remove(device, [PLAN], { choices: { ["attachment:" + PICTURE]: "delete" } });
    assert.deepEqual([device.has(PLAN), device.textOf(PICTURE), operation.attachments[0].choice, operation.errors[0]?.target], [false, "new", "keep", PICTURE]);
  });

  it("a picture stays when another page shows it by now, or when a page that may show it was replaced", async t => {
    const files = { [PLAN]: "![[Attachments/plan.png]] ![[Attachments/two.png]]\n", [OTHER]: "other\n", [PICTURE]: "one", "Attachments/two.png": "two" };
    const choices = { ["attachment:" + PICTURE]: "delete", "attachment:Attachments/two.png": "delete" };
    const used = await startDevice(t, files);
    used.gate.faults.after("trash", { path: PICTURE }, () => used.put(OTHER, "![[Attachments/two.png]]\n"));
    await remove(used, [PLAN], { choices });
    assert.deepEqual([used.has(PICTURE), used.has("Attachments/two.png")], [false, true]);
    const replaced = await startDevice(t, files);
    replaced.gate.faults.after("trash", { path: OTHER }, () => { replaced.drop(PLAN); replaced.put(PLAN, "![[Attachments/plan.png]] changed\n", { indexed: false }); });
    await remove(replaced, [OTHER, PLAN], { choices });
    assert.deepEqual([replaced.has(OTHER), replaced.has(PLAN), replaced.has(PICTURE)], [false, true, true]);
  });

  it("a folder whose PDF was replaced by another of the same length is not the confirmed folder", async t => {
    const pdf = "Notes/报价单.pdf", device = await startDevice(t, { [pdf]: "100.00 USD", [PLAN]: "text\n" });
    whileWaitingForSync(device, () => device.put(pdf, "900.00 USD"));
    await assert.rejects(remove(device, ["Notes"]), /报价单\.pdf changed in the meantime/);
    assert.equal(device.textOf(pdf), "900.00 USD");
  });

  it("a page renamed while others go keeps its decision, and nobody is told that it was deleted", async t => {
    const device = await startDevice(t, { [PLAN]: "first\n", [OTHER]: "other\n" });
    await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
    device.gate.faults.after("trash", { path: OTHER }, () => device.vault.rename(device.file(PLAN), "Notes/better name.md"));
    const { operation } = await remove(device, [OTHER, PLAN], { choices: { ["decision:" + DECISION]: "delete" } });
    assert.deepEqual([paths(operation), device.paths("Notes/"), device.shows("decision", DECISION)], [[OTHER], ["Notes/better name.md"], true]);
  });

  it("rights that are taken away while a batch runs hold for the pages that are still there", async t => {
    const device = await startDevice(t, { [OTHER]: "other\n", "Legal/a.md": "a\n" }, { admins: ["maint"] });
    device.gate.faults.after("trash", { path: OTHER }, async () => { device.put("Tools/obsidian/access.json", JSON.stringify(locked("Legal/"))); await device.plugin.access.load(); });
    const { operation } = await remove(device, [OTHER, "Legal/a.md"]);
    assert.deepEqual([paths(operation), device.has("Legal/a.md")], [[OTHER], true]);
    assert.match(device.notices.join(), /You may not delete Legal\/a\.md \(@maint\)/);
  });

  it("code that deletes a page deletes the page it asked for, not the one that took its place", async t => {
    const device = await startDevice(t, { [PLAN]: "first\n" });
    await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
    device.gate.faults.after("read", { path: PLAN }, () => device.put(PLAN, FOREIGN));
    const answer = await device.service.intercept("delete", [device.file(PLAN)], { quiet: true });
    assert.match(answer?.failed?.message || "", /changed in the meantime/);
    assert.equal(device.textOf(PLAN), FOREIGN);
  });
});

describe("what counts as a change", () => {
  it("the date and the author that Orbit still owes an edited page are written before the member is asked, and any later change of a property keeps the page", async t => {
    const before = "---\nupdated: 2026-12-01\nAuthor:\n  - bob\norder: approved\n---\n# Order\n", stamped = before.replace("2026-12-01", "2026-12-22").replace("  - bob\n", "  - bob\n  - alice\n");
    for (const [change, goes] of [[text => text, true], [text => text.replace("approved", "cancelled by the customer"), false], [text => text.replace("  - alice\n", "  - alice\n  - carol\n"), false]]) {
      const device = await startDevice(t, { [PLAN]: before }), editor = openInEditor(device, PLAN, before);
      device.plugin.extension.settleContribution = async file => { if (file.path === PLAN) editor.text = stamped; };
      const shown = await device.service.impact({ action: "delete", paths: [PLAN] });
      assert.equal(device.textOf(PLAN), stamped);
      if (!goes) { device.leaves.length = 0; device.put(PLAN, change(stamped)); }
      const result = await remove(device, [PLAN], { shown }).then(() => true, () => false);
      assert.deepEqual([result, device.textOf(PLAN)], goes ? [true, null] : [false, change(stamped)]);
    }
  });

  it("words typed into the open page before the dialog belong to it, and words typed after the confirmation keep it", async t => {
    const early = await startDevice(t, { [PLAN]: "first\n" }), editor = openInEditor(early, PLAN, "first\ntyped, not saved yet\n");
    const shown = await early.service.impact({ action: "delete", paths: [PLAN] });
    early.put(PLAN, editor.text);
    assert.equal((await remove(early, [PLAN], { shown })).operation.state, "applied");
    const late = await startDevice(t, { [PLAN]: "first\n" }), typing = openInEditor(late, PLAN, "first\n");
    whileWaitingForSync(late, () => { typing.text = "first\nwords typed while Orbit waited\n"; });
    await assert.rejects(remove(late, [PLAN]), /changed in the meantime/);
    assert.ok(late.has(PLAN));
  });

  it("pages that link each other are archived together although Obsidian rewrites their links in between", async t => {
    const board = JSON.stringify({ nodes: [{ id: "1", type: "file", file: "Notes/a.md" }], edges: [] });
    const device = await startDevice(t, { "Notes/a.md": "[[Notes/b]]\n", "Notes/b.md": "[[Notes/a#Plan|the plan]] and [a](Notes/a.md)\n", "Notes/board.canvas": board });
    device.gate.faults.after("move", { path: "Notes/a.md" }, ({ to }) => {
      device.put("Notes/b.md", "[[" + to.replace(/\.md$/, "") + "#Plan|the plan]] and [a](" + to + ")\n");
      device.put("Notes/board.canvas", JSON.stringify({ nodes: [{ id: "1", type: "file", file: to }], edges: [] }, null, "\t"));
    });
    const { operation } = await device.service.apply({ action: "archive", paths: ["Notes/a.md", "Notes/b.md", "Notes/board.canvas"] });
    assert.deepEqual([operation.state, operation.errors, device.paths("Notes/")], ["applied", [], []]);
    assert.equal(new Set(operation.documents.map(entry => entry.documentId)).size, 3, "the three archived pages stay distinguishable after their links change");
  });

  it("a page whose link was rewritten and whose text was edited too stays where it is", async t => {
    const device = await startDevice(t, { "Notes/a.md": "a\n", "Notes/b.md": "[[Notes/a]]\n" });
    device.gate.faults.after("move", { path: "Notes/a.md" }, ({ to }) => device.put("Notes/b.md", "[[" + to.replace(/\.md$/, "") + "]] and new words\n"));
    const { operation } = await device.service.apply({ action: "archive", paths: ["Notes/a.md", "Notes/b.md"] });
    assert.deepEqual([paths(operation), device.paths("Notes/")], [["Notes/a.md"], ["Notes/b.md"]]);
  });
});

describe("trying again", () => {
  it("never takes the page that replaced the one that failed", async t => {
    const device = await startDevice(t, { [PLAN]: pageWithId(8, "first\n"), [OTHER]: "other\n" });
    device.gate.faults.fail("trash", { path: PLAN, code: "EBUSY" });
    device.gate.faults.after("trash", { path: OTHER }, () => device.put(PLAN, FOREIGN));
    const { operation } = await remove(device, [PLAN, OTHER]);
    assert.equal(operation.state, "partial");
    await device.service.retry(operation.id);
    assert.equal(device.textOf(PLAN), FOREIGN);
  });

  it("never takes words that were typed and saved after the first attempt", async t => {
    const before = pageWithId(8, "first\n"), typed = before + "刚输入、即将自动保存的正文\r\n", device = await startDevice(t, { [PLAN]: before });
    device.gate.faults.fail("trash", { path: PLAN, code: "EBUSY" });
    const { operation } = await remove(device, [PLAN]), editor = openInEditor(device, PLAN, before);
    whileWaitingForSync(device, () => { editor.text = typed; });
    device.gate.faults.after("read", { path: PLAN }, () => device.put(PLAN, typed));
    assert.equal((await device.service.retry(operation.id)).state, "rolled-back");
    assert.equal(device.textOf(PLAN), typed);
  });

  it("leaves a deletion that was already done as it was recorded, whatever page has its place now", async t => {
    const device = await startDevice(t, { [PLAN]: pageWithId(8, "first\n"), [OTHER]: "other\n" });
    await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
    device.gate.faults.fail("trash", { path: OTHER, code: "EBUSY" });
    const { operation } = await remove(device, [PLAN, OTHER], { choices: { ["decision:" + DECISION]: "delete" } });
    device.put(PLAN, FOREIGN);
    const again = await device.service.retry(operation.id);
    await device.restart();
    assert.deepEqual([again.documents[0].documentId, device.textOf(PLAN), device.has(OTHER), device.shows("decision", DECISION)], [uuid(8), FOREIGN, false, false]);
  });

  it("archives the page whose link was rewritten but leaves another failed page that was replaced", async t => {
    const device = await startDevice(t, { "Notes/a.md": "[[Notes/b]]\n", "Notes/b.md": "b\n", [OTHER]: "other\n" });
    device.gate.faults.fail("move", { path: "Notes/a.md", code: "EBUSY" });
    device.gate.faults.fail("move", { path: OTHER, code: "EBUSY" });
    device.gate.faults.after("move", { path: "Notes/b.md" }, ({ to }) => device.put("Notes/a.md", "[[" + to.replace(/\.md$/, "") + "]]\n"));
    const { operation } = await device.service.apply({ action: "archive", paths: ["Notes/a.md", "Notes/b.md", OTHER] });
    assert.equal(operation.state, "partial");
    device.put(OTHER, FOREIGN);
    assert.deepEqual([(await device.service.retry(operation.id)).state, device.paths("Notes/")], ["applied", [OTHER]]);
    assert.equal(device.textOf(OTHER), FOREIGN);
  });

  it("finishes more failures than the record lists without touching an already completed path", async t => {
    const pages = Array.from({ length: 201 }, (_, number) => "Notes/a" + number + ".md");
    const device = await startDevice(t, { [PLAN]: "plan\n", ...Object.fromEntries(pages.map(page => [page, page])) });
    device.gate.faults.fail("trash", { path: /^Notes\/a/, times: 201, code: "EBUSY" });
    const { operation } = await remove(device, [PLAN, ...pages]);
    assert.deepEqual([operation.state, operation.errors.length, device.has(PLAN)], ["partial", 200, false]);
    device.put(PLAN, FOREIGN);
    assert.deepEqual([(await device.service.retry(operation.id)).state, device.paths("Notes/")], ["applied", [PLAN]]);
    assert.equal(device.textOf(PLAN), FOREIGN);
  });

  it("a page stays while a mention in it that the member keeps cannot become a task", async t => {
    const members = [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }], device = await startDevice(t, { [PLAN]: "- @bob please check\n", [OTHER]: "other\n" }, { members });
    const mention = (await device.service.impact({ action: "delete", paths: [PLAN] })).items.find(item => item.kind === "mention"), { promote } = device.workspace;
    device.workspace.promote = async () => { throw new Error("The task file is locked."); };
    const { operation } = await remove(device, [PLAN, OTHER], { choices: { [mention.key]: "keep" } });
    assert.deepEqual([operation.state, device.paths("Notes/")], ["partial", [PLAN]]);
    device.workspace.promote = promote;
    const again = await device.service.retry(operation.id);
    assert.deepEqual([again.state, again.items.find(item => item.kind === "mention").step, device.paths("Notes/")], ["applied", "promote", []]);
  });
});

describe("a batch that is interrupted", () => {
  const files = { [PLAN]: "![[Attachments/plan.png]]\n", [OTHER]: "other\n", [PICTURE]: "picture" };

  it("stops when another account signs in, before anything is written or in the middle, and the first account finishes it", async t => {
    const waiting = await startDevice(t, files, { admins: ["carol"] });
    whileWaitingForSync(waiting, () => waiting.as("carol"));
    await assert.rejects(remove(waiting, [PLAN]), /@alice is no longer signed in/);
    assert.deepEqual([waiting.has(PLAN), waiting.operations()], [true, []]);
    const device = await startDevice(t, files, { admins: ["carol"] });
    device.gate.faults.after("trash", { path: OTHER }, () => device.as(null));
    await assert.rejects(remove(device, [OTHER, PLAN]), /@alice is no longer signed in/);
    assert.deepEqual([device.paths("Notes/"), device.operations()], [[PLAN], ["delete:planned"]]);
    device.as("alice");
    await device.settle();
    assert.deepEqual([device.paths("Notes/"), device.operations()], [[], ["delete:applied"]]);
  });

  it("an instance that is unloaded touches no further file, and the next start finishes the batch", async t => {
    const device = await startDevice(t, files);
    device.gate.faults.after("trash", { path: OTHER }, () => device.service.dispose());
    await assert.rejects(remove(device, [OTHER, PLAN]), error => error.code === "NOT_READY" && /goes on at its next start/.test(error.message));
    assert.deepEqual(device.paths("Notes/"), [PLAN]);
    await device.restart();
    assert.deepEqual([device.paths("Notes/"), device.operations()], [[], ["delete:applied"]]);
  });

  it("whatever somebody put back after a crash is not taken a second time", async t => {
    for (const [targets, at, back] of [[[PLAN, OTHER], PLAN, [PLAN]], [["Notes"], "Notes", [PLAN, OTHER]], [["Notes"], PICTURE, [PICTURE]]]) {
      const device = await startDevice(t, files);
      await cutAt(device, { op: "trash", path: at, stage: "after" }, () => remove(device, targets, { choices: { ["attachment:" + PICTURE]: "delete" } }));
      for (const file of back) device.put(file, files[file]);
      await device.restart();
      assert.deepEqual(back.map(file => device.textOf(file)), back.map(file => files[file]), at);
    }
  });

  it("keeps the decision of a page that was only renamed outside Obsidian before the next start", async t => {
    const page = pageWithId(8, "first\n"), device = await startDevice(t, { [PLAN]: page });
    await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
    await cutAt(device, { op: "trash", path: PLAN, stage: "before" }, () => remove(device, [PLAN], { choices: { ["decision:" + DECISION]: "delete" } }));
    device.stop();
    device.drop(PLAN);
    device.put(OTHER, page);
    await device.restart();
    assert.deepEqual([device.textOf(OTHER), device.shows("decision", DECISION)], [page, true]);
  });

  it("is not finished over a file that the member may no longer touch, neither by the next start nor by trying again", async t => {
    const contract = "Notes/Legal/a.md", device = await startDevice(t, { [PLAN]: "first\n", [contract]: "contract\n" }, { admins: ["maint"] });
    await cutAt(device, { op: "trash", path: "Notes", stage: "before" }, () => remove(device, ["Notes"]));
    device.drop(contract);
    device.put(contract, "contract\n", { indexed: false });
    device.put("Tools/obsidian/access.json", JSON.stringify(locked("Notes/Legal/")));
    await device.restart();
    assert.deepEqual([device.textOf(contract), device.operations()], ["contract\n", ["delete:partial"]]);
    device.indexFile(contract);
    assert.equal((await device.service.retry(device.service.operations()[0].id)).state, "rolled-back");
    assert.equal(device.textOf(contract), "contract\n");
    assert.match(device.notices.at(-1), /You may not delete Notes\/Legal\/a\.md \(@maint\)/);
  });

  for (const action of ["delete", "archive"]) for (const targets of [[PLAN, OTHER], ["Notes"]]) {
    it("a crash at any write of " + action + " " + targets.join(" and ") + " ends as confirmed, after the member settled what nobody can know, and all of it can come back", async () => {
      const choices = { ["decision:" + DECISION]: action, ["comment:" + THREAD]: action, ["attachment:" + PICTURE]: action };
      const seen = device => [PLAN, OTHER, PICTURE].map(device.has).concat(device.shows("decision", DECISION), device.shows("comment", THREAD) && device.has(OTHER), device.journal.get("task", TASK).values.archived !== true);
      await everyCrash({
        stages: ["before", "after"],
        start: async () => {
          const device = createDevice({ files });
          await device.start();
          await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
          await device.journal.mutate("comment", THREAD, threadOn(THREAD, OTHER));
          await device.journal.mutate("task", TASK, taskAbout(PLAN));
          return device;
        },
        run: device => device.service.apply({ action, paths: targets, choices }),
        check: async device => {
          await device.settle();
          if (!device.operations().length) { assert.deepEqual(new Set(seen(device)), new Set([true]), "nothing was planned, so nothing happened"); return; }
          if (device.operations()[0] === action + ":partial") {
            const { isTaken } = device.load("orbit-collab-core/lifecycle-steps.js"), [open] = device.service.operations();
            assert.equal(action, "delete", "where an archived file went can always be seen");
            assert.match(device.notices.join(), /interrupted during the delete of .* and cannot tell what became of it/);
            assert.equal(device.shows("decision", DECISION), !isTaken(open, PLAN), "what belongs to a page with an unknown fate is untouched");
            await device.service.retry(open.id);
          }
          assert.deepEqual([new Set(seen(device)), device.operations()], [new Set([false]), [action + ":applied"]]);
          const [operation] = device.service.operations();
          if (action === "archive") {
            const from = device.paths("Archive/").find(path => path.endsWith("/" + PLAN));
            device.put(from, FOREIGN);
            const plan = await device.service.restore({ operation: operation.id, dryRun: true });
            assert.deepEqual([plan.unsure.map(row => [row.path, row.why]), plan.moves.some(move => move.from === from)], [[[from, "changed"]], false]);
            device.put(from, files[PLAN]);
            await device.service.restore({ operation: operation.id });
          } else {
            device.put(PLAN, FOREIGN);
            device.put(OTHER, pageWithId(10, "another page\n"));
            await device.settle();
            assert.equal(device.shows("decision", DECISION), false);
            for (const file of [PLAN, OTHER, PICTURE]) device.put(file, files[file]);
          }
          await device.settle();
          assert.deepEqual(new Set(seen(device)), new Set([true]));
        },
      });
    });
  }
});

describe("a page the member may not touch", () => {
  it("never falls through to Obsidian's own trash: with a locked picture as its only dependent, while another batch runs, without an account, or while the rules load", async t => {
    const files = { [PLAN]: "![[Attachments/plan.png]]\n", [PICTURE]: "picture", "Mine/a.md": "a\n" };
    const device = await startDevice(t, files, { admins: ["maint"], access: locked("Notes/", "Attachments/") });
    const { installIntercept } = device.load("orbit-collab-core/lifecycle-intercept.js"), trash = () => device.app.fileManager.trashFile(device.file(PLAN));
    t.after(device.plugin.lifecycleIntercept = installIntercept(device.app, { intercept: (...args) => device.service.intercept(...args) }));
    await assert.rejects(trash(), /You may not delete Notes\/plan\.md \(@maint\)/);
    device.gate.faults.before("trash", { path: "Mine/a.md" }, () => assert.rejects(trash(), /You may not delete/));
    await remove(device, ["Mine/a.md"]);
    device.as(null);
    await assert.rejects(trash(), /Configure a GitHub noreply Git email/);
    assert.equal(device.has(PLAN), true);
    device.as("alice");
    device.plugin.access.loaded = false;
    await assert.rejects(trash(), /rules are still loading/);
    assert.deepEqual([device.has(PLAN), device.has("Mine/a.md")], [true, false]);
  });
});

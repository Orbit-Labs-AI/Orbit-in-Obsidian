import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createSandbox } = require("./load.cjs");

const TASK = "11111111-1111-4111-8111-111111111111";
const class_ = () => class {};
const OBSIDIAN = Object.fromEntries(["Plugin", "PluginSettingTab", "Modal", "Notice", "Setting", "TFile", "TFolder", "MarkdownView", "EditorSuggest", "FuzzySuggestModal", "AbstractInputSuggest", "Component", "MarkdownRenderChild"].map(name => [name, class_()]));

function identity() {
  const box = createSandbox(OBSIDIAN);
  const Identity = box.source("orbit-identity/src/plugin.js"), { WorkspaceService } = box.source("orbit-collab-core/workspace.js");
  const plugin = Object.assign(Object.create(Identity.prototype), {
    actor: "alice", work: new Set(), journal: {}, journalQueue: Promise.resolve(), app: { vault: { adapter: {}, getAbstractFileByPath: () => null } },
  });
  plugin.workspaceService = new WorkspaceService(plugin);
  return plugin;
}

function gate() {
  let open;
  const promise = new Promise(resolve => { open = resolve; });
  return { promise, open };
}

describe("an update of Orbit Identity waits for work that is not saved yet", () => {
  it("while a task that Board or an agent changes directly is waiting or being written, and not after it failed", async () => {
    const plugin = identity(), first = gate();
    assert.equal(plugin.hasUnsavedWork(), false);
    const writing = plugin.workspaceService.enqueue(() => first.promise), waiting = plugin.workspaceService.toggleTask(TASK, []);
    assert.equal(plugin.hasUnsavedWork(), true);
    first.open();
    await writing;
    assert.equal(plugin.hasUnsavedWork(), true);
    await assert.rejects(waiting);
    assert.equal(plugin.hasUnsavedWork(), false);
  });

  it("while a note is being changed for a task or a comment", async () => {
    const plugin = identity(), change = gate(), writing = plugin.workspaceService.queueEdit("Notes/a.md", () => change.promise);
    assert.equal(plugin.hasUnsavedWork(), true);
    change.open();
    await writing;
    assert.equal(plugin.hasUnsavedWork(), false);
  });

  it("while the comment service writes a comment, which does not pass through Identity's own functions", async () => {
    const plugin = identity(), change = gate(), writing = plugin.withJournal(() => change.promise);
    assert.equal(plugin.hasUnsavedWork(), true);
    change.open();
    await writing;
    assert.equal(plugin.hasUnsavedWork(), false);
  });

  it("but not for good when a write never ends", () => {
    mock.timers.enable({ apis: ["Date"] });
    try {
      const plugin = identity();
      void plugin.workspaceService.enqueue(() => new Promise(() => {}));
      void plugin.withJournal(() => new Promise(() => {}));
      assert.equal(plugin.hasUnsavedWork(), true);
      mock.timers.tick(11 * 60_000);
      assert.equal(plugin.hasUnsavedWork(), false);
    } finally { mock.timers.reset(); }
  });
});

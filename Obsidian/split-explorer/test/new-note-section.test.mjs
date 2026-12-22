import assert from "node:assert/strict";
import test from "node:test";
import { loadPlugin, vault } from "./load-plugin.mjs";

const { watchFileManagerCreation } = loadPlugin(["watchFileManagerCreation"]);

function setup() {
  const claims = [];
  const agentView = { name: "agent pane" };
  const tree = vault(["产品与研发/示例项目/", "Memory/", "产品与研发/示例项目/未命名.md", "Memory/未命名.md"]);
  const human = tree.get("产品与研发/示例项目"), agentFolder = tree.get("Memory");
  const manager = {
    async createNewFile(parent, name) { return tree.get(`${parent.path}/${name}.md`); },
  };
  const plugin = {
    app: { fileManager: manager },
    disposers: [],
    register(dispose) { this.disposers.push(dispose); },
    activePane: () => "agent",
    paneView: () => agentView,
    viewSection: () => "agent",
    targetFolder: () => agentFolder,
    allowedParent: (folder) => folder,
    whenReady: () => undefined,
    createRefusal: () => null,
    claimCreated: (item, view, section) => claims.push({ path: item.path, view, section }),
  };
  watchFileManagerCreation(plugin, { refusalIn: () => null, creating: (run) => run() });
  return { manager, claims, human, agentView };
}

test("a note created in a folder its caller chose keeps that folder's section, also while the Agent pane is the active explorer", async () => {
  const { manager, claims, human } = setup();
  await manager.createNewFile(human, "未命名");
  assert.deepEqual(claims, [{ path: "产品与研发/示例项目/未命名.md", view: null, section: null }]);
});

test("a note whose folder the active pane chose is that pane's", async () => {
  const { manager, claims, agentView } = setup();
  await manager.createNewFile(undefined, "未命名");
  assert.deepEqual(claims, [{ path: "Memory/未命名.md", view: agentView, section: "agent" }]);
});

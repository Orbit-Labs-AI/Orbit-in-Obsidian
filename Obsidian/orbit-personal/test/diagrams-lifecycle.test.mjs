import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const ID = "orbit-diagrams";
const MANIFEST = { id: ID, name: "Orbit Diagrams", version: "0.0.11", dir: `.obsidian/plugins/${ID}` };
const DATA = `${MANIFEST.dir}/data.json`;
const HEATMAP = "columns [A]\nrow R [1]";

function mermaidStandIn({ render = async (_id, text) => ({ svg: `<svg><text>${text}</text></svg>`, diagramType: "flowchart", bindFunctions: () => {} }) } = {}) {
  const engine = { renders: [], configs: [], initialize: config => engine.configs.push(config), registerExternalDiagrams: list => { engine.external = list; } };
  engine.render = async (id, text) => { engine.renders.push(text); return render(id, text); };
  return engine;
}

async function startDiagrams(t, { files, engine = mermaidStandIn(), language = "en", loadMermaid = async () => engine, ...options } = {}) {
  const host = createObsidian({ ...options, files, obsidian: { loadMermaid } });
  const record = { settings: { language } };
  host.app.plugins.plugins["orbit-personal"] = record;
  await host.vault.load();
  await host.workspace.loadLayout();
  const Plugin = host.sandbox().source(`orbit-personal/plugins/${ID}/src/plugin.js`);
  const plugin = await host.clock.until(host.load({ ...MANIFEST, Plugin }));
  await host.clock.advance(0);
  t.after(async () => {
    if (host.app.plugins.plugins[ID]) await host.unload(ID);
    delete host.app.plugins.plugins["orbit-personal"];
    await host.dispose();
    host.clock.assertIdle();
  });
  let redraws = 0;
  host.app.workspace.on("post-processor-change", () => { redraws += 1; });
  const read = root => {
    const children = [];
    for (const process of host.postProcessors) process(root, { addChild: child => { children.push(child); child.load(); } });
    return children;
  };
  const toggle = name => {
    const { containerEl } = host.app.setting.openTabById(ID);
    [...containerEl.querySelectorAll(".setting-item")].find(row => row.querySelector(".setting-item-name").textContent === name).querySelector("input").click();
  };
  return Object.assign(host, { plugin, engine, record, read, toggle, redraws: () => redraws, said: () => host.notices.map(notice => notice.messageEl.textContent) });
}
const diagram = (kit, parent = kit.dom.document.body) => {
  const box = parent.createDiv("mermaid"), svg = kit.dom.document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 100 50");
  box.appendChild(svg);
  return box;
};

describe("the settings of Orbit Diagrams", () => {
  it("take effect in open notes at once, and two quick changes are both saved", async t => {
    const kit = await startDiagrams(t), before = kit.redraws();
    kit.toggle("Full-size button");
    kit.toggle("Fit to space");
    await kit.clock.advance(1000);
    assert.ok(kit.redraws() >= before + 2, "open notes are drawn again");
    assert.deepEqual(JSON.parse(kit.disk.text(DATA)), { theme: true, fit: false, fullView: false });
    assert.equal(kit.dom.document.body.classList.contains("orbit-diagrams-fit"), false);
  });

  it("follow a settings file that arrives from another device", async t => {
    const kit = await startDiagrams(t), before = kit.redraws();
    kit.disk.outside.write(DATA, JSON.stringify({ theme: false, fit: true, fullView: true }));
    await kit.plugin.onExternalSettingsChange?.();
    assert.equal(kit.plugin.settings.theme, false);
    assert.equal(kit.dom.document.body.classList.contains("orbit-diagrams-theme"), false);
    assert.ok(kit.redraws() > before);
  });

  it("stay as they are, with one sentence, when the file cannot be written", async t => {
    const kit = await startDiagrams(t);
    kit.disk.faults.fail("writes", { path: DATA, code: "ENOSPC", times: Infinity });
    kit.toggle("Orbit theme");
    assert.equal(kit.plugin.settings.theme, false);
    await kit.clock.advance(1000);
    assert.equal(kit.plugin.settings.theme, true);
    assert.match(kit.said().at(-1), /settings were not saved/);
  });

  it("are the defaults when the file is damaged, and the damaged file is kept beside it", async t => {
    const kit = await startDiagrams(t, { files: { [DATA]: '{"theme": fal' } });
    await kit.clock.advance(1000);
    assert.equal(kit.plugin.settings?.theme, true);
    assert.ok(kit.codeBlockProcessors.has("heatmap"));
    assert.ok(kit.disk.fs.readdirSync(kit.disk.at(MANIFEST.dir)).some(name => /^data\.unreadable-/.test(name)));
  });
});

describe("turning Orbit Diagrams off", () => {
  it("closes the full-size view", async t => {
    const kit = await startDiagrams(t), box = diagram(kit);
    kit.read(kit.dom.document.body);
    box.querySelector('[data-action="full"]').click();
    assert.equal(kit.modals.size, 1);
    await kit.unload(ID);
    assert.equal(kit.modals.size, 0);
  });

  it("ends a check of a note that has not finished", async t => {
    const gate = Promise.withResolvers();
    const engine = mermaidStandIn({ render: async () => { await gate.promise; return { svg: "<svg></svg>" }; } });
    const kit = await startDiagrams(t, { engine, files: { "Two.md": "```mermaid\ngraph TD; A-->B\n```\n\n```mermaid\ngraph TD; C-->D\n```\n" } });
    await kit.plugin.ensureMermaid();
    const check = kit.plugin.api.check("Two.md").then(() => "finished", error => error.message);
    await kit.clock.advance(0);
    assert.equal(engine.renders.length, 1);
    await kit.unload(ID);
    gate.resolve();
    assert.match(await check, /turned off/);
    assert.equal(engine.renders.length, 1);
    assert.equal(kit.dom.window.orbitDiagramsCheck, undefined);
  });
});

describe("the buttons of a diagram", () => {
  it("appear on a diagram that Obsidian draws after the page, and the page is no longer watched once they are there", async t => {
    const kit = await startDiagrams(t), root = kit.dom.document.body.createDiv();
    const code = root.createEl("pre").createEl("code", { cls: "language-mermaid", text: "graph TD; A-->B" });
    kit.read(root);
    assert.equal(root.querySelectorAll(".orbit-diagrams-tools").length, 0);
    const box = diagram(kit, root);
    code.parentElement.remove();
    await kit.clock.advance(0);
    assert.equal(box.querySelectorAll(".orbit-diagrams-tools").length, 1);
    assert.equal(kit.plugin.watching.size, 0);
  });

  it("are no longer waited for when the page goes away", async t => {
    const kit = await startDiagrams(t), root = kit.dom.document.body.createDiv();
    root.createEl("pre").createEl("code", { cls: "language-mermaid", text: "graph TD; A-->B" });
    const [child] = kit.read(root);
    assert.equal(kit.plugin.watching.size, 1);
    child.unload();
    assert.equal(kit.plugin.watching.size, 0);
  });

  it("and the command change with the language, also when Orbit Diagrams started first", async t => {
    const kit = await startDiagrams(t, { language: "zh-CN" }), box = diagram(kit);
    kit.read(kit.dom.document.body);
    const command = () => kit.app.commands.findCommand(`${ID}:redraw`).name;
    assert.equal(command(), "Orbit Diagrams: \u91cd\u65b0\u7ed8\u5236\u56fe\u8868");
    kit.record.settings.language = "en";
    kit.app.workspace.trigger("orbit-language:changed", "en");
    assert.equal(command(), "Orbit Diagrams: Redraw diagrams");
    assert.equal(box.querySelector('[data-action="full"]').getAttribute("aria-label"), "Open full size");
  });
});

describe("the full-size view", () => {
  it("keeps the colours that a drawing carries in its own style, and drops only the size", async t => {
    const kit = await startDiagrams(t), box = diagram(kit), svg = box.querySelector("svg");
    svg.setAttribute("style", "--_s: var(--pele-surface, #f3f3f3); color: red; max-width: 100%; height: auto");
    kit.read(kit.dom.document.body);
    box.querySelector('[data-action="full"]').click();
    const [view] = kit.modals, shown = view.view.style;
    assert.equal(shown.getPropertyValue("--_s"), "var(--pele-surface, #f3f3f3)");
    assert.equal(shown.color, "red");
    assert.equal(shown.getPropertyValue("max-width"), "");
    assert.equal(shown.height, "");
    view.close();
  });
});

describe("drawing", () => {
  it("draws a diagram with links to click anew each time, and gives a kept one everything that Obsidian asks for", async t => {
    const kit = await startDiagrams(t), engine = await kit.plugin.ensureMermaid(), before = kit.engine.renders.length;
    const click = "graph TD; A-->B\n  click A call open()";
    await engine.render("diagram-1", click);
    await engine.render("diagram-2", click);
    assert.equal(kit.engine.renders.length, before + 2);
    await engine.render("diagram-3", "graph TD; A-->B");
    const kept = await engine.render("diagram-4", "graph TD; A-->B");
    assert.equal(kit.engine.renders.length, before + 3);
    assert.equal(kept.diagramType, "flowchart");
    assert.equal(typeof kept.bindFunctions, "function");
  });

  it("gives each of two heatmaps with the same data its own title", async t => {
    const kit = await startDiagrams(t);
    const { diagram: { db, parser, renderer } } = await kit.plugin.constructor.heatmapDefinition().loader();
    const titles = [];
    for (const [id, name] of [["heatmap-one", "Costs"], ["heatmap-two", "Hours"]]) {
      const svg = kit.dom.document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.id = id;
      kit.dom.document.body.appendChild(svg);
      db.clear();
      db.setDiagramTitle(name);
      await parser.parse(`heatmap\n${HEATMAP}`);
      renderer.draw(`heatmap\n${HEATMAP}`, id);
      titles.push(svg.textContent.includes(name), db.getDiagramTitle());
    }
    assert.deepEqual(titles, [true, "Costs", true, "Hours"]);
  });

  it("reads %% inside quotes as text and outside as a comment", async t => {
    const kit = await startDiagrams(t), { parseHeatmap } = kit.sandbox().source(`orbit-personal/plugins/${ID}/src/heatmap.js`);
    const model = parseHeatmap('heatmap\ntitle "Growth 100%%" %% note\ncolumns ["a%%b", c]\nrow "50%%" [1, 2] %% row "x" [3]');
    assert.deepEqual([model.title, ...model.columns, model.rows[0].label], ["Growth 100%%", "a%%b", "c", "50%%"]);
  });

  it("follows a theme whose colours are mixed", async t => {
    const kit = await startDiagrams(t), { parseColor } = kit.sandbox().source(`orbit-personal/plugins/${ID}/src/heatmap.js`);
    assert.deepEqual(parseColor("color(srgb 1 0.5 0 / 0.5)"), { r: 255, g: 127.5, b: 0, a: 0.5 });
  });
});

describe("a folder map in an open note", () => {
  it("follows new, renamed and deleted folders and notes, until the note is closed", async t => {
    const kit = await startDiagrams(t, { files: { "Notes/a.md": "", "Projects/p.md": "" } }), el = kit.dom.document.body.createDiv(), children = [];
    kit.codeBlockProcessors.get("orbit-folders")("", el, { addChild: child => { children.push(child); child.load(); } });
    const rows = () => [...el.querySelectorAll(".orbit-folder-map__item")].map(row => row.textContent);
    assert.deepEqual(rows(), ["Notes1", "Projects1"]);
    await kit.vault.createFolder("Reading");
    await kit.vault.create("Reading/b.md", "");
    await kit.vault.rename(kit.vault.getFolderByPath("Projects"), "Work");
    await kit.clock.advance(1000);
    assert.deepEqual(rows(), ["Notes1", "Reading1", "Work1"]);
    kit.app.plugins.plugins["orbit-split-explorer"] = { api: { paneFolders: () => ({ upper: ["Work"], middle: ["Notes"], agent: [] }) } };
    kit.app.workspace.trigger("orbit-split-view:changed");
    await kit.clock.advance(1000);
    assert.deepEqual(rows(), ["Work1", "Notes1"]);
    children[0].unload();
    await kit.vault.createFolder("Later");
    delete kit.app.plugins.plugins["orbit-split-explorer"];
    await kit.clock.advance(1000);
    assert.deepEqual(rows(), ["Work1", "Notes1"]);
  });
});

describe("checking the diagrams of a note", () => {
  it("reads code blocks as Obsidian does, in quotes and lists too, and no example inside another block", async t => {
    const note = ["---", "x: 1", "---", "> [!note]", "> ~~~heatmap", "> columns [A]", "> row R [1]", "> ~~~", "- item", "  ```mermaid", "  graph TD; A-->B", "  ```", "````md", "```heatmap", "broken", "```", "````", "", "    ```heatmap", "    broken", "    ```"].join("\n");
    const kit = await startDiagrams(t, { files: { "Note.md": note } });
    const { blocks, failed, results } = await kit.plugin.api.check("Note.md");
    assert.deepEqual({ blocks, failed, lines: results.map(result => result.line) }, { blocks: 2, failed: 0, lines: [5, 10] });
    assert.deepEqual(kit.engine.renders, ["graph TD; A-->B"]);
  });

  it("reports a heatmap in a mermaid block where Obsidian cannot draw it", async t => {
    const files = { "Note.md": `\`\`\`mermaid\nheatmap\n${HEATMAP}\n\`\`\`\n` };
    assert.equal((await (await startDiagrams(t, { files })).plugin.api.check("Note.md")).failed, 0);
    const { registerExternalDiagrams, ...pele } = mermaidStandIn();
    const { failed, results } = await (await startDiagrams(t, { files, engine: pele })).plugin.api.check("Note.md");
    assert.equal(failed, 1);
    assert.match(results[0].error, /heatmap code block/);
  });
});

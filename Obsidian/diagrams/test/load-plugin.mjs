import assert from "node:assert/strict";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

export const settingsPath = ".obsidian/plugins/orbit-diagrams/data.json";

export async function createDiagrams(t, {
  files, plugins, globals, pele, mermaid, loadMermaid, markdownRenderer, trustMermaid = true, apiVersion = "1.14.5",
} = {}) {
  const host = createObsidian({
    files, globals,
    obsidian: {
      moment: { locale: () => "en" },
      requireApiVersion: version => version.localeCompare(apiVersion, "en", { numeric: true }) <= 0,
      MarkdownRenderer: markdownRenderer,
      loadMermaid: loadMermaid ?? (async () => mermaid ?? {
        detectType: () => "flowchart-v2",
        initialize() {},
        registerExternalDiagrams() {},
        async render(id) { return { svg: `<svg id="${id}"></svg>`, diagramType: "flowchart-v2" }; },
      }),
    },
  });
  const { app, clock, dom, workspace } = host;
  const { window: win, document: doc } = dom;
  const { source } = host.sandbox();
  const manifest = source("diagrams/manifest.json");
  const unload = () => host.unload(manifest.id);
  t.after(async () => {
    try {
      await unload();
      assert.deepEqual(dom.observers().map(entry => entry.kind), [], "unload stops all diagram observers");
    } finally {
      try {
        await host.dispose();
        clock.assertIdle();
      } finally {
        clock.dispose();
      }
    }
  });
  app.saveLocalStorage("mermaid-vault-trust", trustMermaid);
  Object.assign(app.plugins.plugins, plugins);
  if (pele) win.pele = pele;
  if (files) await host.vault.load();
  const DiagramsPlugin = source("diagrams/src/plugin.js");
  return {
    ...host, source, doc, win, DiagramsPlugin, unload,
    load: () => host.load({ ...manifest, Plugin: DiagramsPlugin }),
    async layout() {
      await workspace.loadLayout();
      await clock.advance(0);
    },
  };
}

export async function startDiagrams(t, options) {
  const env = await createDiagrams(t, options);
  const plugin = await env.load();
  return { ...env, plugin };
}

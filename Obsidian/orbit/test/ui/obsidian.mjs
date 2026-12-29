// Runs the proofs in the real Obsidian, in an isolated profile and vault, with its own popout windows.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Cdp, Host } from "../../../orbit-collab-core/e2e/host.mjs";
import { prepareProfile } from "../../../orbit-collab-core/e2e/env.mjs";
import { prove } from "./kit/prove.ts";
import { Screen } from "./kit/screen.ts";
import { serve, styles } from "./kit/serve.ts";
import { actions } from "./proofs/actions.ts";
import { nativeBack } from "./proofs/back.ts";
import { columns } from "./proofs/columns.ts";
import { dialog } from "./proofs/dialog.ts";
import { diff } from "./proofs/diff.ts";
import { facts } from "./proofs/facts.ts";
import { fields } from "./proofs/fields.ts";
import { inside } from "./proofs/inside.ts";
import { layers } from "./proofs/layers.ts";
import { list } from "./proofs/list.ts";
import { nativeNotes, notes } from "./proofs/notes.ts";
import { parts } from "./proofs/parts.ts";
import { patterns } from "./proofs/patterns.ts";
import { schedule } from "./proofs/schedule.ts";
import { people } from "./proofs/people.ts";
import { table } from "./proofs/table.ts";
import { treeTable } from "./proofs/tree-table.ts";
import { words } from "./proofs/words.ts";

const ID = "orbit-ui-proof";
/** A free one, so that several runs go side by side. */
const PORT = await new Promise((done, fail) => { const server = createServer().once("error", fail).listen(0, "127.0.0.1", () => { const { port } = server.address(); server.close(() => done(port)); }); });
/** Proofs that change the size of the window itself or need a touch screen run only on the page. */
const PAGE_ONLY = /above a keyboard|by a finger|moved and stretched|for a finger|a finger opens|on a phone|hard workspace|at any width|first shown/;
const MAIN = `const obsidian = require("obsidian");
class ProofView extends obsidian.ItemView { getViewType() { return "${ID}"; } getDisplayText() { return "Proof"; } }
module.exports = class extends obsidian.Plugin {
  onload() { window.orbitProof = { app: this.app, obsidian, plugin: this }; this.registerView("${ID}", leaf => new ProofView(leaf)); }
  onunload() { delete window.orbitProof; }
};`;

const root = await mkdtemp(join(process.env.ORBIT_E2E_TMP ?? tmpdir(), "orbit-ui-")), vault = join(root, "vault-ui"), userdata = join(root, "userdata"), home = join(root, "home");
const plugin = `.obsidian/plugins/${ID}`;
const seed = {
  [`${plugin}/main.js`]: MAIN, [`${plugin}/styles.css`]: styles(),
  [`${plugin}/manifest.json`]: JSON.stringify({ id: ID, name: "Orbit UI proof", version: "0.0.1", minAppVersion: "1.15.0", description: "Proofs of the interface", author: "Orbit Labs" }),
  ".obsidian/community-plugins.json": JSON.stringify([ID]), ".obsidian/app.json": "{}",
  ".obsidian/appearance.json": JSON.stringify({ enabledCssSnippets: ["mine"], nativeMenus: false }),
  ".obsidian/snippets/mine.css": "@layer orbit.user { .orbit-text-field-label { letter-spacing: 3px } }\n.orbit-text-field-label { word-spacing: 9px }\n",
  "Alpha note.md": "# Alpha\n\nA line with a [[Beta note]].\n", "Beta note.md": "# Beta\n",
};
const files = await serve(), host = new Host({ name: "ui", home, userdata, vault, port: PORT, log: join(root, "obsidian.log") }, { log: () => {} });
let failed = 0, ran = 0;
try {
  for (const [name, text] of Object.entries(seed)) { const file = join(vault, name); await mkdir(join(file, ".."), { recursive: true }); await writeFile(file, text); }
  await mkdir(home, { recursive: true });
  await prepareProfile(userdata);
  await host.launch();
  await host.openVault();
  await host.enablePlugins([ID]);
  const screen = new Screen((method, params) => host.cdp.send(method, params));
  await screen.run(async url => { const { start } = await import(`${url}/test/ui/gallery/inside.ts`); start(); }, files.url);
  console.log(await screen.run(() => navigator.userAgent.match(/obsidian\/\S+ Chrome\/\S+/)[0]));
  const popout = async (open = () => { window.orbitProof.app.workspace.openPopoutLeaf({ size: { width: 760, height: 700 } }); }) => {
    const known = new Set((await host.targets()).map(target => target.id));
    const heard = screen.run(() => new Promise(done => {
      const { workspace } = window.orbitProof.app, opened = workspace.on("window-open", (_, win) => { workspace.offref(opened); window.other = win; done(); });
    }));
    await screen.run(open);
    await heard;
    for (let turn = 0; turn < 60; turn += 1) {
      const target = (await host.targets()).find(item => item.type === "page" && !known.has(item.id));
      if (target) { const cdp = await Cdp.connect(target.webSocketDebuggerUrl), other = new Screen((method, params) => cdp.send(method, params)); await other.send("Runtime.enable"); await other.send("Page.enable"); await other.send("Page.bringToFront"); await other.rest(150); return other; }
      await new Promise(done => setTimeout(done, 100));
    }
    throw new Error("Obsidian opened no window");
  };
  const wanted = process.argv[2] ? new RegExp(process.argv[2]) : null;
  for (const proof of [...inside, ...nativeBack, ...dialog, ...diff, ...layers, ...fields, ...nativeNotes, ...notes, ...parts, ...patterns, ...people, ...facts, ...list, ...columns, ...table, ...treeTable, ...schedule, ...actions, ...words]) {
    if (PAGE_ONLY.test(proof.name) || wanted && !wanted.test(proof.name)) continue;
    const began = Date.now();
    ran += 1;
    try { await prove(proof, { screen, popout }); console.log(`✔ ${proof.name} (${Date.now() - began} ms)`); }
    catch (error) { failed += 1; console.log(`✖ ${proof.name}\n    ${String(error?.message ?? error).split("\n").slice(0, 14).join("\n    ")}`); }
    await screen.run(() => { window.orbit.clear(); window.orbit.errors.length = 0; window.orbit.speak("zh"); if (window.other) { window.other.close(); delete window.other; } document.querySelector(".orbit-proof-stage")?.remove(); document.activeElement?.blur?.(); });
    await screen.rest(60);
  }
  if (!ran) throw new Error(`no proof fits ${wanted}: a pattern is compared with the names alone, without the group that page-*.test.ts puts before them`);
  console.log(failed ? `${failed} failed` : "all proofs hold in Obsidian");
} finally {
  const report = await host.quit().catch(error => ({ gone: false, how: error.message }));
  files.close();
  if (report.gone) await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  else { failed += 1; console.log(`Obsidian did not end (${report.how}); its folder stays: ${root}`); }
}
process.exit(failed ? 1 : 0);

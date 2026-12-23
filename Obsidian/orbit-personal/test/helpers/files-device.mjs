import { createClock } from "../../../orbit-testkit/clock.mjs";
import { createMemoryDisk } from "../../../orbit-testkit/disk.mjs";
import { createDom, createStorage } from "../../../orbit-testkit/dom.mjs";
import { createObsidian } from "../../../orbit-testkit/obsidian.mjs";
import { FILE_EXPLORER, sidebarWith } from "../../../orbit-testkit/obsidian/file-explorer.mjs";
import { parseNote } from "../../../orbit-testkit/obsidian/notes.mjs";
import { printsAs } from "../../../orbit-testkit/print.mjs";

export const RECORDS = "orbit-personal";
export const SPLIT_VIEW = "orbit-split-explorer";
export const PANES = Object.freeze({ upper: FILE_EXPLORER, middle: "split-explorer-middle", agent: "split-explorer-agent" });
const APP_ID = "test";
const START_MS = 5000;
const STORE = JSON.stringify({ schema: 2, store: "orbit-personal", layout: 1 });

export async function createDevice(t, { files = {}, clock = createClock(), disk = null, plugins = [RECORDS], language = "en", storage = {}, config = {}, settings = null, indexDelay = 5, open = true } = {}) {
  const own = disk ?? createMemoryDisk({
    ".obsidian/app.json": JSON.stringify({ alwaysUpdateLinks: true, trashOption: "local", ...config }),
    ".obsidian/workspace.json": JSON.stringify(sidebarWith(PANES.upper, PANES.agent)),
    ".obsidian/plugins/orbit-personal/data.json": JSON.stringify({ language, guide: "existing" }),
    ...(settings ? { ".obsidian/plugins/orbit-split-explorer/data.json": JSON.stringify(settings) } : {}),
    "Orbit/store.json": STORE,
    ...files,
  }, { clock });
  const kept = createStorage(Object.fromEntries(Object.entries({
    "orbit-personal-device": "11111111-1111-4111-8111-111111111111", "orbit-personal-started": true,
    "split-explorer-device": "aaaaaaaa", "split-explorer-set-up": "1", ...storage,
  }).filter(([, value]) => value !== null).map(([key, value]) => [`${APP_ID}-${key}`, JSON.stringify(value)])));
  const logged = [];
  let time, host;

  const start = () => {
    time = clock.device({});
    host = createObsidian({
      clock: time, disk: own, appId: APP_ID, fileExplorer: true, metadataDelay: indexDelay,
      dom: createDom({ clock: time, localStorage: kept }),
      obsidian: { moment: Object.assign(() => ({ format: () => "2026-12-01" }), { locale: () => (language === "en" ? "en" : "zh-cn") }) },
      globals: { console: { ...console, ...Object.fromEntries(["error", "warn"].map(name => [name, (...args) => logged.push(args.map(part => part?.stack ?? String(part)).join(" "))])) } },
    });
  };
  const entry = id => {
    const sandbox = host.sandbox();
    const folder = `orbit-personal/plugins/${id}`;
    return { ...sandbox.source(`${folder}/manifest.json`), Plugin: sandbox.source(`${folder}/src/plugin.js`) };
  };
  const device = {
    clock, disk: own, logged, faults: own.faults,
    get host() { return host; },
    get app() { return host.app; },
    get dom() { return host.dom; },
    get records() { return host.app.plugins.plugins[RECORDS]; },
    get splitView() { return host.app.plugins.plugins[SPLIT_VIEW]; },
    on: work => clock.until(work),
    item: path => host.app.vault.getAbstractFileByPath(path),
    text: path => own.text(path),
    json: path => JSON.parse(own.text(path)),
    paths: () => own.paths().filter(path => !path.startsWith(".obsidian/") && !path.startsWith("Orbit/")),
    storePaths: () => own.paths().filter(path => path.startsWith("Orbit/")),
    properties: path => parseNote(own.text(path)).frontmatter ?? null,
    notices: () => [...host.messages],
    view: pane => host.app.workspace.getLeavesOfType(PANES[pane])[0]?.view ?? null,
    request: request => clock.until(device.records.request(request)),
    settle: (ms = 3000) => clock.advance(ms),
    async open() {
      await clock.until(host.start(plugins.map(entry)));
      await clock.advance(START_MS);
      return device;
    },
    end() {
      own.end();
      time.stop();
      host.dom.dispose();
    },
    restart() {
      device.end();
      own.restart();
      start();
      return device.open();
    },
  };
  start();
  t.after(async () => {
    await clock.until(host.dispose());
    device.end();
  });
  printsAs(device, () => "device");
  return open ? device.open() : device;
}

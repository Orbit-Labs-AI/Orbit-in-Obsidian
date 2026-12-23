import { createObsidian } from "../../../orbit-testkit/obsidian.mjs";

const PLUGIN = "orbit-personal/plugins/orbit-pdf";
const A4 = Object.freeze({ width: 595, height: 842 });
const DATA = ".obsidian/plugins/orbit-pdf/data.json";

function pdfReader(pages) {
  const page = { getViewport: ({ scale }) => ({ width: A4.width * scale, height: A4.height * scale }), render: () => ({ promise: Promise.resolve() }) };
  return async () => ({ getDocument: ({ data }) => ({ promise: Promise.resolve({ numPages: pages(new TextDecoder().decode(data)), getPage: async () => page, destroy() {} }) }) });
}

export async function pdfApp({ files = {}, settings, storedSettings, pages = () => 3, electron = {}, load = true } = {}) {
  const stored = storedSettings ?? (settings ? JSON.stringify(settings) : undefined);
  const host = createObsidian({
    files: { ...files, ...(stored === undefined ? {} : { [DATA]: stored }) },
    obsidian: { loadPdfJs: pdfReader(text => pages(JSON.parse(text))) },
    builtins: { electron },
  });
  host.app.vault.getConfig = () => null;
  Object.assign(host.dom.window, { IntersectionObserver: class { observe() {} disconnect() {} } });
  host.dom.window.HTMLCanvasElement.prototype.getContext = () => ({ measureText: () => ({ width: 1 }) });
  class MarkdownView { constructor(file) { this.file = file; } printToPdf() { host.builtinExports = (host.builtinExports || 0) + 1; } }
  host.obsidian.MarkdownView = MarkdownView;
  await host.start();
  const jobs = [], prints = [];
  const start = async () => {
    const plugin = await host.clock.until(host.load(PLUGIN)), { PrintDocument } = plugin.internals, { fs } = host.disk;
    Object.assign(PrintDocument.prototype, {
      async build(options) { jobs.push(this); this.builtFor = options.theme; await host.onBuild?.(this); if (!this.destroyed) this.ready = true; },
      async apply(options) { this.applied = { ...options }; await host.onApply?.(this); },
      async print(target, options) {
        const record = { target, notes: this.files.map(file => file.path), options: { ...options } };
        prints.push(record);
        await host.onPrint?.(this, record);
        const text = JSON.stringify({ notes: record.notes, pageSize: options.pageSize, theme: options.theme, customWidth: options.customWidth, pageRange: options.pageRange || "" });
        await fs.promises.writeFile(target, text);
        return text.length;
      },
      destroy() { this.destroyed = true; this.ready = false; },
    });
    return plugin;
  };
  const plugin = load ? await start() : null;
  const file = path => host.app.vault.getAbstractFileByPath(path);
  const settle = async (ms = 0) => { await host.clock.advance(ms); };
  const read = async target => JSON.parse(await host.disk.fs.promises.readFile(target, "utf8"));
  return { host, plugin, start, jobs, prints, file, settle, read, MarkdownView, dataPath: DATA, at: path => host.disk.at(path), names: async folder => (await host.disk.fs.promises.readdir(folder)).sort() };
}

export async function openedDialog(world, paths, title) {
  world.plugin.openDialog(paths.map(world.file), title);
  const dialog = [...world.plugin.dialogs].at(-1);
  await world.settle(1000);
  return dialog;
}

const NOTES = { "Set/One.md": "# One\n", "Set/Two.md": "# Two\n", "Out/keep.txt": "" };
const PAGES = Object.freeze({ A4: 3, A5: 6 });

export function gate() {
  let open;
  const opened = new Promise(resolve => { open = resolve; });
  return { opened, open };
}

export async function dialogApp(paths = ["Set/One.md"], options = {}) {
  const asked = { save: [], folder: [], opened: [] };
  const electron = {
    shell: { openPath: async target => { asked.opened.push(target); return ""; } },
    remote: {
      getCurrentWindow: () => "main window",
      dialog: {
        showSaveDialog: async over => { asked.save.push(over); return await options.save?.() ?? { canceled: false, filePath: world.at("Out/Result.pdf") }; },
        showOpenDialog: async over => { asked.folder.push(over); return { canceled: false, filePaths: [world.at("Out")] }; },
      },
    },
  };
  const world = await pdfApp({ files: NOTES, electron, pages: ({ pageSize }) => PAGES[pageSize] ?? 3, ...options });
  const dialog = await openedDialog(world, paths);
  const { document } = world.host.dom.window;
  const root = document.querySelector(".orbit-pdf-dialog");
  const button = text => [...root.querySelectorAll("button")].find(node => node.textContent.trim() === text);
  const select = (option, value) => {
    const node = [...root.querySelectorAll("select")].find(item => [...item.options ?? item.querySelectorAll("option")].some(entry => entry.value === option));
    node.value = value;
    node.dispatchEvent(new world.host.dom.window.Event("change", { bubbles: true }));
  };
  const type = (node, text) => { node.focus(); node.value = text; node.dispatchEvent(new world.host.dom.window.Event("input", { bubbles: true })); };
  return { ...world, asked, dialog, root, button, select, type };
}

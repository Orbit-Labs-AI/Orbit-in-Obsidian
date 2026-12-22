import loader from "../../../orbit-testkit/loader.cjs";
import { createClock } from "../../../orbit-testkit/clock.mjs";
import { createMemoryDisk } from "../../../orbit-testkit/disk.mjs";
import { parseYaml, stringifyYaml } from "../../../orbit-testkit/obsidian/yaml.mjs";
import { createVault } from "../../../orbit-testkit/vault.mjs";

export const TASK_PAGE = "Team/Alice A (@alice)/任务与待办.md";
export const taskId = n => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
export const periodPage = period => TASK_PAGE.replace("任务与待办", `已完成任务 ${period}`);
const FRONT = "---\nOwner: alice\norbit_kind: personal-tasks\n---\n";

export async function taskPages(t, { now, pages }) {
  const clock = createClock({ now }), disk = createMemoryDisk(), vault = createVault(disk, { clock }), { adapter } = vault;
  t.after(() => adapter.unwatch());
  const { source } = loader.createSandbox({ ...vault.classes, parseYaml, stringifyYaml }, { globals: clock.globals() });
  const store = source("orbit-collab-core/store-layout.js");
  store.setStoreRoot("Collaboration");
  store.setLayout(2);
  const { digest, documentOwner, scanMarkdown, splitFrontmatter } = { ...source("orbit-core/collab/markdown.js"), ...source("orbit-core/collab/document-metadata.js") };
  const { appendTask, parsePersonalTasks } = source("orbit-core/collab/personal-tasks.js");
  const task = ({ id, title = `Task ${id}`, status = "todo", at, ...more }) => ({ version: 1, id: taskId(id), owner: "alice", title, status, assignees: ["alice"], permission: "team", editors: [], priority: "none", createdAt: at, updatedAt: at, ...more });
  for (const [path, tasks] of Object.entries(pages)) disk.outside.write(path, tasks.reduce((text, values) => appendTask(text, task(values), ""), FRONT));
  await vault.load();
  const told = { audits: [], explained: [], warnings: [] };
  const workspace = {
    app: { vault, metadataCache: { resolvedLinks: {}, getCache: () => null }, plugins: { plugins: {} }, workspace: { getLeavesOfType: () => [] } }, plugin: { validateNotePath: path => path },
    vault, adapter, actor: "alice", disposed: false, diagnostics: [], quarantine: new Map(), scope: { maxFileBytes: 1048576 }, records: new Map(), documents: new Map(), files: new Map(), recordsRevision: 0,
    historyStore: { touched: async () => new Map() }, members: () => [], fileAt: path => vault.getAbstractFileByPath(path), get: id => workspace.records.get(id) || null,
    readyAccess: async () => {}, indexReady: async () => {}, movesRead: async () => true, enqueue: async work => work(), queueEdit: async (path, work) => work(), queueEdits: async (paths, work) => work(),
    assertActor(actor) { if (workspace.actor !== actor) throw new Error("Identity changed before the workspace write."); },
    assertSourceEditor(record, file, actor) { workspace.assertActor(actor); if (file?.path !== record.source.path) throw new Error("Source moved."); },
    assertEditorClean() {}, assertEditDoc() {}, assertAccess() {}, accessDoc: () => undefined, allowedSource: () => true, admitTaskPage: path => path,
    staleRelations: () => null, metaHints: () => [], taskContext: path => ({ path, parent: null }), parentLink: () => undefined,
    localFile: name => `.obsidian/plugins/orbit-identity/${name}`, localHiddenRoots: () => [".obsidian"], warn: event => told.warnings.push(event),
    audit: async data => { told.audits.push(data.action); }, explain: ids => told.explained.push(...ids),
    documentSnapshot(path, raw) {
      const hash = digest(raw);
      return { values: { owner: documentOwner(splitFrontmatter(raw, parseYaml).properties), permission: "team", editors: [] }, assignees: [], source: { path, documentHash: hash, editorHash: hash } };
    },
    parsedRecords: (path, raw) => scanMarkdown(path, raw, parseYaml),
    prepareWritten(path, text) { workspace.parsedRecords(path, text); return text; },
    async scan() {
      for (const list of [workspace.records, workspace.documents, workspace.files]) list.clear();
      for (const file of vault.getMarkdownFiles()) {
        const raw = await vault.read(file);
        workspace.files.set(file.path, digest(raw));
        workspace.documents.set(file.path, { ...workspace.documentSnapshot(file.path, raw), file });
        for (const record of workspace.parsedRecords(file.path, raw)) workspace.records.set(record.id, record);
      }
      workspace.recordsRevision++;
    },
  };
  await workspace.scan();
  const titles = path => (disk.exists(path) ? parsePersonalTasks(disk.text(path)).tasks.map(({ data }) => data.title).sort() : null);
  return { workspace, vault, disk, clock, source, told, titles };
}

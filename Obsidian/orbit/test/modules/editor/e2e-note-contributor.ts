import {
  noteMarks,
  notePanels,
  triggers,
  type NoteMarkClick,
  type NoteMarkHost,
  type NotePanelHost,
  type NotePickRun,
  type PicksUpdate,
} from "../../../src/contracts/editor.ts";
import { boardModule } from "../../../src/contracts/board.ts";
import { commentModule } from "../../../src/contracts/comment.ts";
import { config } from "../../../src/contracts/config.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { exportModule } from "../../../src/contracts/export.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { docmodelModule } from "../../../src/contracts/docmodel.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import { contract, give, implement, type Module } from "../../../src/kernel/index.ts";

interface ProbeState {
  readonly picks: PicksUpdate[];
  readonly runs: NotePickRun[];
  readonly clicks: NoteMarkClick[];
  readonly asked: Set<string>;
  readonly markHosts: Map<string, NoteMarkHost>;
  readonly panelHosts: Map<string, NotePanelHost>;
  readonly openPanels: Set<string>;
  releaseMore: ((rows: readonly { readonly id: string; readonly label: string }[]) => void) | null;
  lastMorePromise: Promise<readonly { readonly id: string; readonly label: string }[]> | null;
  language: "zh" | "en";
}

function getProbe(): ProbeState {
  const g = globalThis as unknown as { __orbitEditorNotesProbe?: ProbeState };
  if (!g.__orbitEditorNotesProbe) {
    g.__orbitEditorNotesProbe = {
      picks: [],
      runs: [],
      clicks: [],
      asked: new Set(),
      markHosts: new Map(),
      panelHosts: new Map(),
      openPanels: new Set(),
      releaseMore: null,
      lastMorePromise: null,
      language: "en",
    };
  }
  return g.__orbitEditorNotesProbe;
}

const atGive = give(triggers, {
  id: "e2e.mention-at",
  feature: "editor.insert-menu",
  data: { opens: "@", blanks: true, order: 1 },
});

const marksGive = give(noteMarks, {
  id: "e2e.comment-marks",
  feature: "editor.live-field",
  data: { order: 1 },
});

const panelsGive = give(notePanels, {
  id: "e2e.ask-panels",
  feature: "editor.live-field",
  data: { order: 1 },
});

const probeContract = contract({
  id: "e2e-talk-probe",
  name: { zh: "笔记测试探针", en: "Note test probe" },
  what: { zh: "在真实 Obsidian 中验证笔记触发器、标记与段落浮层。", en: "Exercises note triggers, marks and panels in real Obsidian." },
  needs: [editorModule],
  gives: [panelsGive, marksGive, atGive],
});

interface Entry {
  readonly id: string;
  readonly label: string;
}

const SYNC_ENTRIES: readonly Entry[] = [
  { id: "alphaino", label: "AlphainO" },
  { id: "linche", label: "林澈" },
];

const probeModule: Module = {
  of: probeContract,
  load: async () => ({
    default: implement(probeContract, () => {
      const probe = getProbe();
      return {
        gives: {
          "e2e.mention-at": {
            notAfter: /[A-Za-z0-9_@/\\.+-]/,
            find({ query }) {
              const q = query.toLowerCase();
              const items = SYNC_ENTRIES.filter(e => e.label.toLowerCase().includes(q));
              if (!q) {
                const more = new Promise<readonly Entry[]>(resolve => {
                  probe.releaseMore = resolve;
                });
                probe.lastMorePromise = more;
                return { items, more };
              }
              return items;
            },
            show(raw, row) {
              const item = raw as Entry;
              const div = row.ownerDocument.createElement("div");
              div.textContent = item.label;
              row.appendChild(div);
            },
            text(raw) {
              const item = raw as Entry;
              return "@" + item.label + " ";
            },
            value(raw) {
              const item = raw as Entry;
              return "agent:" + item.id;
            },
            onPicks(update) {
              probe.picks.push(update);
            },
            waiting({ pick }) {
              if (probe.asked.has(pick.id) || probe.openPanels.has(pick.id)) return null;
              return {
                label: probe.language === "zh" ? "提问" : "Ask",
                ariaLabel: probe.language === "zh" ? "向 AlphainO 提问" : "Ask AlphainO",
              };
            },
            act(run) {
              probe.runs.push(run);
              const targetPick = run.pick ?? run.picks[0];
              if (!targetPick) return;
              probe.openPanels.add(targetPick.id);
              const panelHost = probe.panelHosts.get(run.pane);
              if (panelHost) {
                const zh = probe.language === "zh";
                panelHost.set([
                  {
                    id: "panel-" + targetPick.id,
                    at: run.paragraph.to,
                    pickId: targetPick.id,
                    key: "box-" + targetPick.id + "-" + probe.language,
                    label: zh ? "模型与思考档位" : "Model and thinking",
                    render(el, ctx) {
                      const doc = el.ownerDocument;
                      const row = doc.createElement("div");
                      row.style.display = "flex";
                      row.style.alignItems = "center";
                      row.style.gap = "8px";
                      row.style.flexWrap = "wrap";
                      const title = doc.createElement("span");
                      title.textContent = zh
                        ? "AlphainO · 默认模型 · 标准思考"
                        : "AlphainO · Default model · Standard thinking";
                      const closeBtn = doc.createElement("button");
                      closeBtn.type = "button";
                      closeBtn.className = "orbit-e2e-panel-close";
                      closeBtn.textContent = zh ? "关闭" : "Close";
                      closeBtn.onclick = () => {
                        probe.openPanels.delete(targetPick.id);
                        ctx.close();
                        run.refresh();
                      };
                      row.appendChild(title);
                      row.appendChild(closeBtn);
                      el.appendChild(row);
                      ctx.life.own(() => {
                        probe.openPanels.delete(targetPick.id);
                      });
                    },
                  },
                ]);
              }
              run.refresh();
            },
          },
          "e2e.comment-marks": {
            watch(host) {
              probe.markHosts.set(host.pane, host);
              let seeded = false;
              const apply = () => {
                if (host.note !== "Note.md") return;
                const sample = host.slice(0, Math.min(host.length, 400));
                const idx = sample.indexOf("commented passage");
                const marks = [];
                if (idx >= 0) {
                  marks.push({
                    id: "thread:comment-1",
                    from: idx,
                    to: idx + "commented passage".length,
                    tone: "accent" as const,
                    title: "Comment thread 1",
                    badge: { text: "2", label: "2 comments" },
                    data: { thread: "thread:comment-1" },
                  });
                }
                const uncertain = sample.indexOf("uncertain line");
                if (uncertain >= 0) {
                  marks.push({
                    id: "thread:comment-2",
                    from: uncertain,
                    to: uncertain + "uncertain line".length,
                    kind: "line" as const,
                    tone: "warn" as const,
                    data: { thread: "thread:comment-2" },
                  });
                }
                if (marks.length) {
                  seeded = true;
                  host.set(marks, host.version);
                }
              };
              apply();
              const stopChange = host.onChange(() => {
                if (!seeded) apply();
              });
              return () => {
                stopChange();
                probe.markHosts.delete(host.pane);
              };
            },
            onClick(click) {
              probe.clicks.push(click);
            },
          },
          "e2e.ask-panels": {
            watch(host) {
              probe.panelHosts.set(host.pane, host);
              return () => {
                probe.panelHosts.delete(host.pane);
              };
            },
          },
        },
      };
    }),
  }),
};

export const modules: readonly Module[] = [
  { of: boardModule, load: () => import("../../../src/modules/board/index.ts") },
  { of: commentModule, load: () => import("../../../src/modules/comment/wire.ts") },
  { of: config, load: () => import("../../../src/modules/config/main.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: exportModule, load: () => import("../../../src/modules/export/settings.ts") },
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
  { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
  probeModule,
];

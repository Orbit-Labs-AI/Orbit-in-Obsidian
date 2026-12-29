import { patchNote } from "../../contracts/docmodel.ts";
import { putAside, type NoteRepair } from "../../contracts/lint.ts";
import { Refusal, type Context, type Draw, type Eye, type Stop } from "../../kernel/index.ts";
import {
  asWritten,
  EmptyState,
  fill,
  h,
  list,
  menu,
  mount,
  Page,
  screens,
  state,
  toast,
  type Child,
  type Fact,
  type Group,
  type Line,
  type Option,
  type Tool,
  type ToolbarAction,
  type Words,
} from "../../ui/index.ts";
import { rulesPopover } from "./choose.ts";
import type { LintDesk } from "./desk.ts";
import type { Checked, Found, Progress } from "./parts.ts";

type ScopeMode = "note" | "folder" | "vault";

const W = {
  title: ["笔记检查", "Note checks"],
  scope: ["检查范围", "Check scope"],
  thisNote: ["当前笔记", "This note"],
  folder: ["所在文件夹", "Folder"],
  vault: ["整个仓库", "Vault"],
  rules: ["规则", "Rules"],
  refresh: ["重新检查", "Check again"],
  stop: ["停止", "Stop"],
  broken: ["需要处理", "Broken"],
  hints: ["建议改进", "Suggestions"],
  line: ["行号", "Line"],
  lineNum: ["第 {n} 行", "Line {n}"],
  problems: ["问题", "Problems"],
  countBroken: ["{n} 处错误", "{n} errors"],
  countHints: ["{n} 条建议", "{n} suggestions"],
  more: ["更多操作", "More actions"],
  fixAll: ["全部修复同类 {n} 处", "Fix all {n} of this kind"],
  setAside: ["不再提示", "Stop showing"],
  repaired: ["已修复。", "Repaired."],
  repairedAll: ["已修复同类 {n} 处问题。", "Repaired {n} findings."],
  undo: ["撤销", "Undo"],
  undone: ["已撤销修复。", "Repair undone."],
  asideDone: ["已在这台设备上设为不再提示。", "Set aside on this device."],
  stale: ["笔记刚有修改，已重新检查。", "The note just changed; checked again."],
  noNote: ["没有打开的笔记。", "No note is open."],
  checkVault: ["检查整个仓库", "Check the whole vault"],
  none: ["没有发现问题。", "No problems found."],
  checkedDetail: ["已检查链接、嵌入、结构、合并冲突与启用的扩展规则。", "Checked links, embeds, structure, merge conflicts and active rules."],
  vaultNone: ["没有发现需要处理的笔记。", "No notes with problems were found."],
  scanning: ["正在检查… 已查看 {looked} / {all} 篇笔记", "Checking… {looked} of {all} notes"],
  doneScan: ["已检查 {all} 篇笔记，{hit} 篇有问题", "Checked {all} notes, {hit} with findings"],
  listLabel: ["检查结果", "Findings"],
  notesLabel: ["有问题的笔记", "Notes with findings"],
  rowStale: ["笔记内容刚变化，正在重新检查", "The note changed; checking again"],
} as const satisfies Record<string, Words>;

const pair = (w: { readonly zh: string; readonly en: string }): Words => [w.zh, w.en];

const parentFolder = (path: string): string => {
  const idx = path.lastIndexOf("/");
  return idx < 0 ? "" : path.slice(0, idx);
};

interface FindingRow {
  readonly id: string;
  readonly finding: Found;
  readonly checked: Checked;
  readonly sameKindRepairs: readonly NoteRepair[];
}

export const findingsPage = (context: Context, desk: LintDesk): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    const { life, ground } = surface;
    surface.title(W.title);

    const ui = context.has(screens) ? context.use(screens) : undefined;
    const initialInput = screen.input as { readonly path?: string } | undefined;
    const initialScope: ScopeMode = initialInput?.path === ""
      ? "vault"
      : initialInput?.path && !/.md$/i.test(initialInput.path)
        ? "folder"
        : "note";

    const kept = (screen.look ?? {}) as { readonly mode?: unknown; readonly path?: unknown };
    const mode = state<string>(initialInput?.path === undefined && (kept.mode === "folder" || kept.mode === "vault") ? kept.mode : initialScope);
    const targetPath = state<string | null>(initialInput?.path ?? (typeof kept.path === "string" ? kept.path : null));
    life.effect(() => { screen.keep?.({ mode: mode.value, path: targetPath.value }); });
    const currentChecked = state<Checked | null>(null);
    const progress = state<Progress | null>(null);
    const scanning = state(false);
    const staleRowId = state<string | null>(null);

    let followStop: Stop | null = null;
    let scanAbort: AbortController | null = null;

    const stopScan = () => {
      if (scanAbort) {
        scanAbort.abort();
        scanAbort = null;
      }
      scanning.value = false;
    };

    const stopFollow = () => {
      if (followStop) {
        followStop();
        followStop = null;
      }
    };

    const activeNotePath = (): string | null => {
      if (mode.value === "note" && targetPath.value && /.md$/i.test(targetPath.value)) return targetPath.value;
      return ui?.note.value?.path ?? null;
    };

    const startScan = (folder: string) => {
      stopFollow();
      stopScan();
      const ctrl = new AbortController();
      scanAbort = ctrl;
      scanning.value = true;
      const eye: Eye = Object.create(stay, { signal: { value: ctrl.signal } });
      void desk.through(folder, eye, next => {
        if (!ctrl.signal.aborted) progress.value = next;
      }).finally(() => {
        if (scanAbort === ctrl) {
          scanAbort = null;
          scanning.value = false;
        }
      });
    };

    life.effect(() => {
      const m = mode.value;
      const note = ui?.note.value?.path ?? null;
      const explicit = targetPath.value;
      if (m === "note") {
        stopScan();
        const path = explicit && /.md$/i.test(explicit) ? explicit : note;
        stopFollow();
        currentChecked.value = null;
        if (path) {
          followStop = desk.follow(path, next => {
            staleRowId.value = null;
            currentChecked.value = next;
          });
        }
      } else if (m === "folder") {
        const folder = explicit && !/.md$/i.test(explicit) ? explicit : note ? parentFolder(note) : "";
        startScan(folder);
      } else {
        startScan("");
      }
    });

    life.own(() => {
      stopFollow();
      stopScan();
    });

    const runRepair = async (checked: Checked, repairs: readonly NoteRepair[], rowId: string) => {
      staleRowId.value = null;
      try {
        const written = await desk.repair(checked, repairs, stay);
        toast(ground, {
          key: `lint.repair:${checked.path}`,
          text: repairs.length > 1 ? fill(W.repairedAll, { n: repairs.length }) : W.repaired,
          ...(written.back.length && {
            action: {
              label: W.undo,
              onPress: async () => {
                await stay.call(patchNote, { file: written.path, since: written.version, edits: [...written.back] });
                desk.refresh(written.path);
                toast(ground, { key: `lint.undo:${written.path}`, text: W.undone });
              },
            },
          }),
        });
      } catch (error) {
        if (error instanceof Refusal && (error.code === "changed" || error.code === "gone" || error.code === "words" || error.code === "unsure")) {
          staleRowId.value = rowId;
          desk.refresh(checked.path);
          toast(ground, { key: `lint.stale:${checked.path}`, text: W.stale });
        } else {
          ground.host.report(error, ground);
        }
      }
    };

    const setFindingAside = async (finding: Found, path: string, event?: unknown) => {
      const press = ui?.pressed(event);
      await stay.call(putAside, { rule: finding.rule, words: finding.words, aside: true }, press ? { press } : undefined);
      desk.refresh(path);
      toast(ground, { key: `lint.aside:${finding.rule}`, text: W.asideDone });
    };

    const openFinding = (row: FindingRow) => {
      void ui?.notes.show(row.checked.path, { span: { from: row.finding.from, to: row.finding.to } });
    };

    const findingFacts: readonly Fact<FindingRow>[] = [
      {
        id: "line",
        name: W.line,
        width: 72,
        end: true,
        draw: row => fill(W.lineNum, { n: row.finding.line }),
      },
    ];

    const findingGroups: readonly Group[] = [
      { id: "wrong", name: W.broken },
      { id: "hint", name: W.hints },
    ];

    const noteFacts: readonly Fact<Checked>[] = [
      {
        id: "problems",
        name: W.problems,
        width: 120,
        end: true,
        draw: row => {
          const broken = row.findings.filter(f => f.level === "wrong" && !f.aside).length;
          const hints = row.findings.filter(f => f.level === "hint" && !f.aside).length;
          return broken > 0 ? fill(W.countBroken, { n: broken }) : fill(W.countHints, { n: hints });
        },
      },
    ];

    const actionsFor = (row: FindingRow): readonly ToolbarAction[] => {
      const { finding, checked, sameKindRepairs } = row;
      const first = finding.repairs[0];
      const out: ToolbarAction[] = [];
      if (first) {
        out.push({
          id: `lint.fix:${row.id}`,
          icon: "wrench",
          label: pair(first.says),
          onPress: () => runRepair(checked, [first], row.id),
        });
      }
      const moreLines = (): readonly Line[] => {
        const lines: Line[] = [];
        for (let i = 1; i < finding.repairs.length; i++) {
          const alt = finding.repairs[i]!;
          lines.push({
            id: `lint.alt:${i}`,
            label: pair(alt.says),
            icon: "wrench",
            section: "change",
            onPress: () => runRepair(checked, [alt], row.id),
          });
        }
        if (sameKindRepairs.length > 1) {
          lines.push({
            id: "lint.fix-all",
            label: fill(W.fixAll, { n: sameKindRepairs.length }),
            icon: "check-check",
            section: "change",
            onPress: () => runRepair(checked, sameKindRepairs, row.id),
          });
        }
        lines.push({
          id: "lint.aside",
          label: W.setAside,
          icon: "eye-off",
          section: "other",
          onPress: from => setFindingAside(finding, checked.path, from.event),
        });
        return lines;
      };
      out.push({
        id: `lint.more:${row.id}`,
        icon: "ellipsis",
        label: W.more,
        onPress: menu(moreLines),
      });
      return out;
    };

    const scopeOptions: readonly Option[] = [
      { id: "note", label: W.thisNote },
      { id: "folder", label: W.folder },
      { id: "vault", label: W.vault },
    ];

    return (): Child => {
      const m = mode.value;
      const notePath = activeNotePath();
      const checked = currentChecked.value;
      const prog = progress.value;

      const visibleFindings = (checked?.findings ?? []).filter(f => !f.aside);
      const repairsByRule = new Map<string, NoteRepair[]>();
      for (const f of visibleFindings) {
        const first = f.repairs[0];
        if (first && "changes" in first) {
          const bucket = repairsByRule.get(f.rule) ?? [];
          bucket.push(first);
          repairsByRule.set(f.rule, bucket);
        }
      }

      const rows: FindingRow[] = checked
        ? visibleFindings.map((finding, idx) => ({
            id: `${finding.rule}:${finding.from}:${finding.to}:${idx}`,
            finding,
            checked,
            sameKindRepairs: repairsByRule.get(finding.rule) ?? [],
          }))
        : [];

      const saysWords = m === "note"
        ? (notePath ? asWritten(notePath) : undefined)
        : prog
          ? scanning.value
            ? fill(W.scanning, { looked: prog.looked, all: prog.all })
            : fill(W.doneScan, { all: prog.all, hit: prog.notes.length })
          : undefined;

      const tools: Tool[] = [];
      if (scanning.value) {
        tools.push({ id: "lint.stop", label: W.stop, icon: "square", onPress: () => stopScan() });
      } else {
        tools.push({
          id: "lint.refresh",
          icon: "refresh-cw",
          label: W.refresh,
          onPress: () => {
            if (m === "note") {
              if (notePath) desk.refresh(notePath);
            } else if (m === "folder") {
              startScan(notePath ? parentFolder(notePath) : "");
            } else {
              startScan("");
            }
          },
        });
      }
      tools.push({
        id: "lint.rules",
        icon: "sliders-horizontal",
        label: W.rules,
        onPress: rulesPopover(context, desk, stay),
      });

      let body: Child;
      if (m === "note") {
        if (!notePath) {
          body = h(EmptyState, {
            reason: W.noNote,
            primary: {
              label: W.checkVault,
              onPress: () => {
                targetPath.value = "";
                mode.value = "vault";
              },
            },
          });
        } else {
          body = list<FindingRow>({
            label: W.listLabel,
            place: "lint.note",
            rows,
            id: row => row.id,
            name: row => row.finding.says,
            more: row => (staleRowId.value === row.id ? W.rowStale : row.finding.words ? asWritten(row.finding.words) : null),
            facts: findingFacts,
            group: row => row.finding.level,
            groups: findingGroups,
            onOpen: row => openFinding(row),
            actions: actionsFor,
            empty: h(EmptyState, { reason: W.none, detail: W.checkedDetail }),
          });
        }
      } else {
        const hitNotes = prog?.notes ?? [];
        body = list<Checked>({
          label: W.notesLabel,
          place: "lint.folder",
          rows: hitNotes,
          id: row => row.path,
          name: row => row.path,
          facts: noteFacts,
          onOpen: row => {
            targetPath.value = row.path;
            mode.value = "note";
            void ui?.notes.show(row.path);
          },
          empty: h(EmptyState, { reason: W.vaultNone, detail: W.checkedDetail }),
        });
      }

      return h(Page, {
        title: W.title,
        ...(saysWords && { beside: saysWords }),
        tools,
        views: { label: W.scope, value: mode, options: scopeOptions },
      }, body);
    };
  });
};

import { archiveDialog, archiveFolder, archiveOf, inArchive, lifecycleModule, openPreview } from "../../contracts/lifecycle.ts";
import { copyFiles, moveFiles, refusals, undoLast, undoMove, type LeftBecause, type MoveOutcome } from "../../contracts/split-moves.ts";
import { switchSection, type Dragged, type DropAnswer, type FileSection, type ListHears, type ListPlace, type PaneId } from "../../contracts/split.ts";
import { Refusal, type Of, type Stay, type Words } from "../../kernel/index.ts";
import { parentOf } from "../../shared/paths.ts";
import { toast, type Screens, type Words as UiWords } from "../../ui/index.ts";
import type { SplitEngine } from "./engine.ts";
import { chosen, folded, inside, join, leaf } from "./moves/plan.ts";

const LEFT_WHY: Readonly<Record<LeftBecause, UiWords>> = {
  exists: ["那里已有同名文件夹。", "A folder of that name is already there."],
  inside: ["文件夹不能移进自己。", "A folder can't go into itself."],
  missing: ["它已不在原处。", "It is no longer where it was."],
  replaced: ["原处现在是另一个文件，没有动它。", "Another file stands there now; it was left alone."],
  changed: ["它之后又被移动过，所以留在现在的位置。", "It has been moved again since, so it stays where it is."],
  busy: ["其他程序正在使用它。", "Another program is using it."],
  refused: ["你没有移动它的权限。", "You may not move it."],
  stopped: ["移到它之前就停止了。", "The move stopped before it."],
};

function badPath(engine: SplitEngine, item: string): boolean {
  if (!item) return false;
  return item.length > 1000
    || engine.isStoreRoot(item)
    || engine.isProtected(item)
    || /[\\:\x00-\x1f]/.test(item)
    || item.split("/").some(part => !part || part.startsWith(".") || /[. ]$/.test(part));
}

export function archiveDestination(engine: SplitEngine): string | null {
  if (!engine.context.isOn(lifecycleModule)) return null;
  try {
    return archiveOf(engine.context.setting(archiveFolder));
  } catch {
    return null;
  }
}

export function isArchiveDrop(engine: SplitEngine, paths: readonly string[], target: string): boolean {
  const archive = archiveDestination(engine);
  if (!archive || !target || !inArchive(target, archive)) return false;
  return paths.some(path => !inArchive(path, archive));
}

export async function openArchive(engine: SplitEngine, ui: Screens | undefined, actor: Stay, paths: readonly string[]): Promise<void> {
  const list = chosen(paths);
  if (!list.length) return;
  try {
    await actor.call(openPreview, { action: "archive", paths: list });
    return;
  } catch (error) {
    if (error instanceof Refusal && (error.code === "off" || error.code === "missing" || error.code === "unknown") && ui) {
      await ui.open(archiveDialog, list.length === 1 ? { path: list[0]! } : { paths: list });
      return;
    }
    if (error instanceof Refusal && ui) {
      toast(ui.here, { key: "split-move", tone: "warn", text: [error.says.zh, error.says.en] });
      return;
    }
    throw error;
  }
}

export function movedToast(moved: number, left: number): { readonly text: UiWords; readonly detail?: UiWords } {
  const text: UiWords = moved === 1
    ? ["已移动 1 个文件", "1 file moved"]
    : [`已移动 ${moved} 个文件`, `${moved} files moved`];
  if (left <= 0) return { text };
  return {
    text,
    detail: [
      `另有 ${left} 项留在原处。`,
      `${left} ${left === 1 ? "item" : "items"} stayed where they were.`,
    ],
  };
}

export async function performMove(ui: Screens, actor: Stay, input: Of<typeof moveFiles.input>): Promise<MoveOutcome | null> {
  try {
    const { out } = await actor.call(moveFiles, input);
    if (out.moved.length > 0) {
      const { text, detail } = movedToast(out.moved.length, out.left.length);
      toast(ui.here, {
        key: "split-move",
        text,
        detail,
        action: out.move
          ? { label: ["撤销", "Undo"], onPress: () => actor.call(undoMove, { move: out.move! }) }
          : undefined,
      });
    } else if (out.left.length > 0) {
      const first = out.left[0]!;
      const why = LEFT_WHY[first.why];
      toast(ui.here, {
        key: "split-move",
        tone: "warn",
        text: [`未移动“${first.path}”：${why[0]}`, `Did not move "${first.path}": ${why[1]}`],
      });
    }
    return out;
  } catch (error) {
    if (error instanceof Refusal) {
      toast(ui.here, { key: "split-move", tone: "warn", text: [error.says.zh, error.says.en] });
      return null;
    }
    ui.host.report(error, ui.here);
    return null;
  }
}

interface DropDecision {
  readonly kind: "refuse" | "archive" | "section" | "move" | "outside";
  readonly answer: DropAnswer;
  readonly paths?: readonly string[];
  readonly target?: string;
  readonly section?: FileSection;
  readonly same?: boolean;
}

const refuse = (says: Words, same = false): DropDecision => ({
  kind: "refuse",
  answer: { takes: false, says },
  same,
});

function targetOf(engine: SplitEngine, paneId: PaneId, place: ListPlace) {
  const resolved = engine.resolve(engine.context);
  const pane = resolved.all.find(item => item.id === paneId);
  if (!pane) return null;
  if (place.folder !== null) return { pane, target: place.folder };
  if (pane.folders.length === 1 && engine.files?.get(pane.folders[0]!.path)?.folder) {
    return { pane, target: pane.folders[0]!.path };
  }
  if (pane.id === resolved.catchAllId) return { pane, target: "" };
  return { pane, target: null };
}

function decideDrop(engine: SplitEngine, actor: Stay, paneId: PaneId, place: ListPlace, what: Dragged): DropDecision | null {
  const hit = targetOf(engine, paneId, place);
  if (!hit) return null;
  const { pane, target } = hit;

  if (what.from === "outside") {
    if (target === null) return refuse({ zh: "请放到文件夹上。", en: "Drop onto a folder." });
    if (engine.gate.waitingForRights) return refuse(refusals["rights-unknown"]);
    if (badPath(engine, target)) return refuse(refusals["not-allowed-here"]);
    for (const name of what.names) {
      if (!name || name.includes("/") || name.includes("\\") || badPath(engine, join(target, name))) {
        return refuse(refusals["not-allowed-here"]);
      }
    }
    const probe = what.names.length ? what.names.map(name => join(target, name)) : [target ? join(target, "file") : "file"];
    const may = actor.may(copyFiles, { paths: probe, into: target });
    if (!may.yes) return refuse(may.says);
    return {
      kind: "outside",
      target,
      answer: {
        takes: true,
        says: target
          ? { zh: `导入到“${leaf(target)}”`, en: `Import into ${leaf(target)}` }
          : { zh: "导入到仓库根目录", en: "Import to the top of the vault" },
      },
    };
  }

  const paths = chosen(what.paths);
  if (!paths.length) return null;
  engine.syncClassifier(engine.context);
  const section = pane.section;
  const cross = paths.some(path => engine.classifier.sectionOf(path, engine.files?.get(path)?.folder) !== section);

  if (target === null) {
    if (!cross) return refuse({ zh: "请放到文件夹上。", en: "Drop onto a folder." });
    const may = actor.may(switchSection, { paths, section });
    if (!may.yes && may.code !== "unchanged") return refuse(may.says);
    return {
      kind: "section",
      paths,
      section,
      answer: {
        takes: true,
        says: section === "agent"
          ? { zh: "移到 Agent 分区", en: "Move to Agent section" }
          : { zh: "移到人工分区", en: "Move to Human section" },
      },
    };
  }

  if (paths.some(path => engine.files?.get(path)?.folder && inside(folded(target), folded(path)))) {
    return refuse({ zh: "文件夹不能移进自己。", en: "A folder can't go into itself." });
  }

  if (isArchiveDrop(engine, paths, target)) {
    return {
      kind: "archive",
      paths,
      target,
      answer: { takes: true, says: { zh: "归档…", en: "Archive…" } },
    };
  }

  const toMove = paths.filter(path => folded(parentOf(path)) !== folded(target));
  if (!toMove.length && !cross) {
    return refuse({ zh: "已经在这个文件夹中。", en: "Already in this folder." }, true);
  }

  if (toMove.length) {
    if (engine.gate.waitingForRights) return refuse(refusals["rights-unknown"]);
    if (badPath(engine, target) || toMove.some(path => badPath(engine, path))) {
      return refuse(refusals["not-allowed-here"]);
    }
    const may = actor.may(moveFiles, { paths: toMove, into: target });
    if (!may.yes) return refuse(may.says);
  }

  if (cross) {
    const may = actor.may(switchSection, { paths, section });
    if (!may.yes && may.code !== "unchanged") return refuse(may.says);
  }

  if (!toMove.length && cross) {
    return {
      kind: "section",
      paths,
      section,
      answer: {
        takes: true,
        says: section === "agent"
          ? { zh: "移到 Agent 分区", en: "Move to Agent section" }
          : { zh: "移到人工分区", en: "Move to Human section" },
      },
    };
  }

  return {
    kind: "move",
    paths,
    target,
    ...(cross && { section }),
    answer: {
      takes: true,
      says: target
        ? { zh: `移入“${leaf(target)}”`, en: `Move into ${leaf(target)}` }
        : { zh: "移入仓库根目录", en: "Move to the top of the vault" },
    },
  };
}

function dragKey(pane: PaneId, place: ListPlace, what: Dragged): string {
  const items = what.from === "here" ? what.paths : what.names;
  return `${pane}|${place.at}|${place.folder ?? "\u0000"}|${what.from}|${items.join("\u0001")}`;
}

export function dragHandlers(engine: SplitEngine, ui: Screens, person: () => Stay): Pick<ListHears, "over" | "drop"> {
  let cachedKey = "";
  let cached: DropDecision | null = null;

  return {
    over(pane, place, what) {
      const key = dragKey(pane, place, what);
      if (key === cachedKey) return cached?.answer ?? null;
      cachedKey = key;
      cached = decideDrop(engine, person(), pane, place, what);
      return cached?.answer ?? null;
    },
    drop(pane, place, what) {
      cachedKey = "";
      cached = null;
      const actor = person();
      const decision = decideDrop(engine, actor, pane, place, what);
      if (!decision || decision.kind === "outside") return;
      if (decision.kind === "refuse") {
        if (!decision.same) {
          toast(ui.here, { key: "split-move", tone: "warn", text: [decision.answer.says.zh, decision.answer.says.en] });
        }
        return;
      }
      if (decision.kind === "archive") {
        void openArchive(engine, ui, actor, decision.paths!).catch(error => ui.host.report(error, ui.here));
        return;
      }
      if (decision.kind === "section") {
        const count = decision.paths!.length;
        const label = decision.section === "agent" ? ["Agent 分区", "Agent section"] : ["人工分区", "Human section"];
        void actor.call(switchSection, { paths: decision.paths!, section: decision.section! }).then(() => {
          toast(ui.here, {
            key: "split-move",
            text: [
              `已将 ${count} 项切换到${label[0]}`,
              `Moved ${count} ${count === 1 ? "item" : "items"} to ${label[1]}`,
            ],
            action: { label: ["撤销", "Undo"], onPress: () => actor.call(undoLast, {}) },
          });
        }).catch(error => {
          if (error instanceof Refusal) {
            toast(ui.here, { key: "split-move", tone: "warn", text: [error.says.zh, error.says.en] });
          } else {
            ui.host.report(error, ui.here);
          }
        });
        return;
      }
      void performMove(ui, actor, {
        paths: decision.paths!,
        into: decision.target!,
        ...(decision.section && { section: decision.section }),
      });
    },
  };
}

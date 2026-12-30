import { inArchive } from "../../contracts/lifecycle.ts";
import { moveFiles, refusals, undoMove } from "../../contracts/split-moves.ts";
import { Refusal, type Screen, type Stay } from "../../kernel/index.ts";
import { parentOf } from "../../shared/paths.ts";
import {
  AlertBar, asWritten, component, h, mount, PickerList, state, toast,
  type Child, type PickerOption, type Screens, type Surface, type Words,
} from "../../ui/index.ts";
import { archiveDestination, isArchiveDrop, movedToast, openArchive } from "./drag.ts";
import type { SplitEngine } from "./engine.ts";
import { chosen, folded, inside, leaf } from "./moves/plan.ts";

const W = {
  title: ["移动到文件夹", "Move to a folder"],
  label: ["目标文件夹", "Destination folder"],
  root: ["仓库根目录", "Top of vault"],
  empty: ["没有匹配的文件夹", "No matching folders"],
  self: ["文件夹不能移进自己。", "A folder can't go into itself."],
  here: ["已经在这个文件夹中。", "Already in this folder."],
  protected: ["受保护的文件夹，不能移入。", "Protected folder; can't move here."],
  undo: ["撤销", "Undo"],
} as const satisfies Record<string, Words>;

export function folderChoices(engine: SplitEngine, stay: Stay, paths: readonly string[]): readonly PickerOption[] {
  const roots = chosen(paths);
  const archive = archiveDestination(engine);
  const collator = new Intl.Collator(undefined, { numeric: true });
  const dirs = [...engine.files?.all() ?? []]
    .filter(info => info.folder)
    .map(info => info.path)
    .sort(collator.compare);

  const build = (folder: string): PickerOption => {
    const isArchive = Boolean(archive && folder && inArchive(folder, archive));
    let refused: Words | undefined;
    if (roots.some(path => engine.files?.get(path)?.folder && inside(folded(folder), folded(path)))) {
      refused = W.self;
    } else if (roots.length > 0 && roots.every(path => folded(parentOf(path)) === folded(folder))) {
      refused = W.here;
    } else if (folder && (engine.isStoreRoot(folder) || engine.isProtected(folder))) {
      refused = W.protected;
    } else if (engine.gate.waitingForRights) {
      refused = [refusals["rights-unknown"].zh, refusals["rights-unknown"].en];
    } else if (!(isArchive && roots.some(path => !inArchive(path, archive!)))) {
      const may = stay.may(moveFiles, { paths: roots, into: folder });
      if (!may.yes) refused = [may.says.zh, may.says.en];
    }
    if (!folder) {
      return {
        id: "",
        label: W.root,
        icon: "home",
        keywords: ["/", "root", "top", "根目录"],
        ...(refused && { refused }),
      };
    }
    const name = leaf(folder);
    const parent = parentOf(folder);
    return {
      id: folder,
      label: asWritten(name),
      ...(parent && { note: asWritten(parent) }),
      icon: isArchive ? "archive" : "folder",
      keywords: [folder],
      ...(refused && { refused }),
    };
  };

  return [build(""), ...dirs.map(build)];
}

export function drawMoveToDialog(surface: Surface<Screen, Stay>, engine: SplitEngine, ui?: Screens): Child {
  surface.title(W.title);
  const raw = (surface.screen.input as { readonly paths?: readonly string[] } | undefined)?.paths ?? [];
  const paths = chosen(raw);
  const query = state("");
  const busy = state(false);
  const trouble = state<Words | null>(null);
  const workspace = engine.context.workspace.kind === "team" ? "team" : "personal";

  const Body = component({
    id: "split-move-to-dialog",
    name: W.title,
    purpose: W.title,
    props: {},
    words: W,
    role: "none",
    keys: [],
    states: { rest: ["文件夹列表", "Folder list"] },
  }, () => {
    const choose = async (option: PickerOption) => {
      if (busy.peek() || !paths.length) return;
      busy.value = true;
      trouble.value = null;
      try {
        if (isArchiveDrop(engine, paths, option.id)) {
          if (ui) {
            surface.screen.close();
            await openArchive(engine, ui, ui.stay(engine.context.signal), paths);
          } else {
            await openArchive(engine, ui, surface.stay, paths);
            surface.screen.close();
          }
          return;
        }
        const { out } = await surface.stay.call(moveFiles, { paths, into: option.id });
        surface.screen.close();
        if (ui && out.moved.length > 0) {
          const { text, detail } = movedToast(out.moved.length, out.left.length);
          toast(ui.here, {
            key: "split-move",
            text,
            detail,
            action: out.move
              ? { label: W.undo, onPress: () => ui.stay(engine.context.signal).call(undoMove, { move: out.move! }) }
              : undefined,
          });
        }
      } catch (error) {
        if (error instanceof Refusal) {
          trouble.value = [error.says.zh, error.says.en];
        } else {
          ui?.host.report(error, ui.here);
          trouble.value = ["移动失败，请稍后重试。", "Could not move files. Try again."];
        }
      } finally {
        busy.value = false;
      }
    };

    return () => [
      trouble.value && h(AlertBar, { key: "trouble", tone: "crit", text: trouble.value }),
      h(PickerList, {
        key: "folders",
        spec: {
          label: W.label,
          options: () => folderChoices(engine, surface.stay, paths),
          kind: "generic",
          workspace,
          wakeableOnly: false,
          multiple: false,
          selectedIds: () => [],
          query,
          showSearch: true,
          inline: false,
          recentKey: "split.move-to",
          empty: W.empty,
          onSelect: option => { void choose(option); },
          onClose: () => surface.screen.close(),
        },
      }),
    ];
  });

  return h(Body, {});
}

export function mountMoveToDialog(screen: Screen, stay: Stay, engine: SplitEngine, ui?: Screens): void {
  mount(screen, stay, surface => drawMoveToDialog(surface, engine, ui));
}

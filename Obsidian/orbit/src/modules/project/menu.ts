import { localRights } from "../../contracts/access.ts";
import { openItem, openNew } from "../../contracts/detail.ts";
import { createProject, makeProject, openProject, projectLimits, type FolderOffer, type projectModule } from "../../contracts/project.ts";
import { Refusal, type Context, type Implementation, type Look } from "../../kernel/index.ts";
import { cleaned, folderKey } from "../../shared/home.ts";
import { screens, toast } from "../../ui/index.ts";
import type { bindings } from "./folders.ts";
import { maintainerRequired } from "./rights.ts";

type Menu = Pick<Implementation<typeof projectModule>["operations"], "openProject" | "makeProject"> & { fits: FolderOffer };

export function folderMenu(context: Context, folders: ReturnType<typeof bindings>): Menu {
  function offer(path: string, make: boolean) {
    const ui = context.use(screens), operation = make ? makeProject : openProject;
    toast(ui.here, {
      key: operation.id, arrives: true, text: make ? ["Agent 建议将此文件夹设为项目", "An agent suggests making this folder a project"] : ["Agent 建议查看此项目", "An agent suggests opening this project"],
      action: { label: [operation.name.zh, operation.name.en], onPress: ({ event }) =>
        ui.stay(context.signal).call(operation, { path }, { press: ui.pressed(event) }) },
    });
    return { shown: "offered" as const };
  }
  function blocked(path: string, eye: Look, fresh = false) {
    if (!localRights(context, { person: eye.by.person }).maintains) return "not-allowed";
    const why = folders.forbidden(path, eye);
    if (why) return why;
    if (!folders.exists(path)) return "no-folder";
    const { folder } = folders.home(path, eye, fresh);
    return folder !== null && folderKey(folder) === folderKey(path) ? "folder-taken" : null;
  }
  return {
    fits(raw, action, look) {
      const path = cleaned(raw);
      return action === "open" ? !!folders.home(path, look).home : !blocked(path, look);
    },
    openProject: {
      async run({ path }, turn) {
        const { home } = folders.home(path, turn, true);
        if (!home) throw new Refusal("no-project", openProject.refuses!["no-project"]!);
        if (turn.by.agent) return offer(path, false);
        const { out } = await turn.call(openItem, { item: home });
        return { shown: out.shown === "offered" ? "offered" : "here" };
      },
    },
    makeProject: {
      async run({ path: raw }, turn) {
        const path = cleaned(raw), reason = blocked(path, turn, true);
        if (reason) throw new Refusal(reason, reason === "not-allowed" ? maintainerRequired : makeProject.refuses![reason]!);
        if (turn.by.agent) return offer(path, true);
        const name = (path.split("/").at(-1) || context.workspace.name).slice(0, projectLimits.name);
        const { out } = await turn.call(openNew, { by: createProject.id, with: { name, folders: [path] } });
        return { shown: out.shown === "offered" ? "offered" : "here" };
      },
    },
  };
}

import { destination } from "../display.ts";
import { listPublished, openPublish } from "../../../contracts/forge-publish.ts";
import type { ProjectKey } from "../../../contracts/project.ts";
import type { Context, Of, Stay } from "../../../kernel/index.ts";
import {
  EmptyState, LoadingState, StateMark, Time, h, list, screens, state, type Child, type Words,
} from "../../../ui/index.ts";
import { urlOf } from "../display.ts";
import type { Session } from "../session.ts";

type Row = Of<typeof listPublished.output>["published"][number];

const words = {
  title: ["已发布", "Published"],
  empty: ["还没有发布过笔记。", "No published notes yet."],
  inStep: ["一致", "In step"],
  changed: ["发布后有修改", "Changed since publishing"],
  unknown: ["无法比对", "Cannot compare"],
  republish: ["再次发布", "Publish again"],
  openNote: ["打开笔记", "Open note"],
  openGitHub: ["在 GitHub 中打开", "Open on GitHub"],
  target: ["发布目标", "Target"],
  status: ["状态", "Status"],
  when: ["发布时间", "Published"],
} as const satisfies Record<string, Words>;

export function createPublishedTab(ctx: Context, stay: Stay, signal: AbortSignal, session?: Session) {
  const rows = state<readonly Row[]>([]);
  const loading = state<boolean>(false);
  let lastProject: ProjectKey | undefined;
  let visible = false;

  const refresh = async (project?: ProjectKey) => {
    lastProject = project;
    if (!visible || signal.aborted) return;
    loading.value = true;
    try {
      const res = await stay.call(listPublished, project ? { project } : {}, { signal });
      if (!signal.aborted) rows.value = res.out.published;
    } catch {
      if (!signal.aborted) rows.value = [];
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  };

  return {
    setVisible(next: boolean, project?: ProjectKey) {
      visible = next;
      if (next) void refresh(project ?? lastProject);
    },
    refresh,
    draw(): Child {
      if (loading.value && rows.value.length === 0) return h(LoadingState, {});
      if (rows.value.length === 0) return h(EmptyState, { reason: words.empty });
      const ui = ctx.use(screens);
      return list<Row>({
        label: words.title,
        place: "forge:published",
        rows: [...rows.value],
        id: row => row.publication,
        name: row => row.path ?? row.title,
        empty: words.empty,
        sign: row => h(StateMark, {
          state: row.changed === "no" ? "synced" : row.changed === "yes" ? "waiting" : "todo",
          label: row.changed === "no" ? words.inStep : row.changed === "yes" ? words.changed : words.unknown,
          words: "hidden",
        }),
        after: row => `${destination(row.host, row.repository)}#${row.number}`,
        facts: [
          { id: "target", name: words.target, width: 180, draw: row => row.to ?? "" },
          { id: "status", name: words.status, width: 112, draw: row => row.changed === "no" ? words.inStep : row.changed === "yes" ? words.changed : words.unknown },
          { id: "when", name: words.when, width: 96, end: true, draw: row => h(Time, { at: row.at }) },
        ],
        actions: row => {
          const sameHost = !session || (!!session.host && row.host.toLowerCase() === session.host.toLowerCase());
          const republishInput = () => ({
            path: row.path!, repository: row.repository, as: row.as,
            ...(sameHost ? { into: row.number } : {}),
            ...(row.to ? { to: row.to } : {}),
          });
          return [
            ...(row.path ? [{
              id: "republish",
              icon: "upload",
              label: words.republish,
              onPress: () => stay.call(openPublish, republishInput()),
            }, {
              id: "note",
              icon: "file-text",
              label: words.openNote,
              onPress: () => ui.notes.show(row.path!),
            }] : []),
            {
              id: "github",
              icon: "external-link",
              label: words.openGitHub,
              onPress: () => { ui.here.win.peek().open(urlOf(row.repository, { kind: row.as, number: row.number }, undefined, row.host), "_blank", "noopener,noreferrer"); },
            },
          ];
        },
        onOpen: row => {
          if (!row.path) return undefined;
          const sameHost = !session || (!!session.host && row.host.toLowerCase() === session.host.toLowerCase());
          return stay.call(openPublish, {
            path: row.path, repository: row.repository, as: row.as,
            ...(sameHost ? { into: row.number } : {}),
            ...(row.to ? { to: row.to } : {}),
          });
        },
      });
    },
  };
}

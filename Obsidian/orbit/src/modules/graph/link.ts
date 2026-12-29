import { tieKinds, type TieKind } from "../../contracts/graph.ts";
import type { TaskKey } from "../../contracts/task.ts";
import type { Name, Stay } from "../../kernel/index.ts";
import type { Tie } from "../../shared/graph/map.ts";
import {
  asWritten, h, pair, PickerList, popover, state,
  type PickerOption, type Ties, type Words,
} from "../../ui/index.ts";
import type { Seat } from "./seat.ts";
import { holds, tied, untied, whyNot } from "./ties.ts";

const WORDS = {
  waitFor: ["等待…", "Wait for…"],
  already: ["已有这条关联", "This relation already exists"],
  missing: ["这条关联已不存在", "This relation is no longer there"],
  empty: ["没有可选的任务", "No tasks available"],
} as const satisfies Record<string, Words>;

const KINDS: Ties["kinds"] = (Object.keys(tieKinds) as TieKind[]).map(kind => ({
  kind,
  label: pair(tieKinds[kind].draw),
  icon: tieKinds[kind].icon,
}));

function drawSays(tie: Tie, fromTitle: string, toTitle: string): Name {
  if (tie.kind === "blocks") return { zh: "让“" + toTitle + "”等待“" + fromTitle + "”", en: "Make “" + toTitle + "” wait for “" + fromTitle + "”" };
  if (tie.kind === "parent") return { zh: "把“" + toTitle + "”设为“" + fromTitle + "”的子任务", en: "Make “" + toTitle + "” a subtask of “" + fromTitle + "”" };
  return { zh: "关联“" + fromTitle + "”和“" + toTitle + "”", en: "Relate “" + fromTitle + "” and “" + toTitle + "”" };
}

function removeSays(tie: Tie, fromTitle: string, toTitle: string): Name {
  if (tie.kind === "blocks") return { zh: "去掉“" + toTitle + "”对“" + fromTitle + "”的前置等待", en: "Remove “" + fromTitle + "” as prerequisite of “" + toTitle + "”" };
  if (tie.kind === "parent") return { zh: "把“" + toTitle + "”移出“" + fromTitle + "”", en: "Move “" + toTitle + "” out of “" + fromTitle + "”" };
  return { zh: "取消“" + fromTitle + "”和“" + toTitle + "”的关联", en: "Unlink “" + fromTitle + "” and “" + toTitle + "”" };
}

export function makeTies(seat: Seat, stay: Stay): Ties {
  const mayAct = (action: ReturnType<typeof tied>) => stay.may(action.by, action.input).yes;

  const check = (tie: Tie, removing: boolean): true | Words => {
    const read = seat.read.peek();
    if (holds(tie, read) !== removing) return removing ? WORDS.missing : WORDS.already;
    if (!removing) {
      const reason = whyNot(tie, read);
      if (reason) return pair(reason);
    }
    if (!read.rows.get(tie.to as TaskKey)) return WORDS.missing;
    const action = (removing ? untied : tied)(tie, read, mayAct);
    const verdict = stay.may(action.by, action.input);
    return verdict.yes ? true : pair(verdict.says);
  };

  const may = (tie: Tie) => check(tie, false);
  const mayRemove = (tie: Tie) => check(tie, true);

  const apply = (removing: boolean) => async (tie: Tie, event: Event): Promise<boolean> => {
    const read = seat.read.peek();
    if (check(tie, removing) !== true) return false;
    const action = (removing ? untied : tied)(tie, read, mayAct);
    const fromTitle = read.title(tie.from) ?? tie.from;
    const toTitle = read.title(tie.to) ?? tie.to;
    const says = (removing ? removeSays : drawSays)(tie, fromTitle, toTitle);
    return seat.does({ key: tie.to, title: toTitle }, action, says, event);
  };
  const draw = apply(false);
  const remove = apply(true);

  const choose = (to: string) => popover({
    title: WORDS.waitFor,
    draw: close => {
      const query = state("");
      const options = (): readonly PickerOption[] => {
        const read = seat.read.value;
        const list: PickerOption[] = [];
        for (const row of read.rows.values()) {
          if (row.key === to) continue;
          const tie: Tie = { kind: "blocks", from: row.key, to };
          const verdict = may(tie);
          list.push({
            id: row.key,
            label: asWritten(row.title),
            state: row.status,
            ...(verdict !== true ? { refused: verdict } : {}),
          });
        }
        return list;
      };
      return h(PickerList, {
        spec: {
          label: WORDS.waitFor,
          options,
          kind: "tasks",
          workspace: stay.workspace.kind === "team" ? "team" : "personal",
          wakeableOnly: false,
          multiple: false,
          empty: WORDS.empty,
          query,
          showSearch: true,
          inline: true,
          selectedIds: () => [],
          onClose: () => close(),
          onSelect: (option, event) => {
            if (option.refused) return;
            close();
            void draw({ kind: "blocks", from: option.id, to }, event);
          },
        },
      });
    },
  });

  return { kinds: KINDS, may, mayRemove, choose, draw, remove };
}

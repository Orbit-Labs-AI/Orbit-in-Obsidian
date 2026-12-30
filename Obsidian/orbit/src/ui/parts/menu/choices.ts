import { createElement } from "preact";
import { state } from "../../component.ts";
import type { From, Opens } from "../../press.ts";
import type { Words } from "../../words.ts";
import { PickerList } from "../picker/picker.ts";
import { popover } from "../popover/popover.ts";
import { arrange, narrow, type Line } from "./lines.ts";
import { menu } from "./menu.ts";

export const MAX_MENU_CHOICES = 60;

export function choiceMenu<T>(label: Words, rows: readonly T[], describe: (row: T, index: number) => Line): Opens {
  const lines = () => rows.map(describe);
  if (rows.length <= MAX_MENU_CHOICES) return menu(lines, { label });
  const open = (from: From) => {
    const query = state("");
    return popover({
      title: label, head: "heard",
      draw: close => {
        const choices = arrange(lines()).flat();
        const selected = choices.filter(line => line.current || line.checked).map(line => line.id);
        const pinned = (line: Line) => line.current || line.checked || line.level;
        const shown = selected.length ? [...choices.filter(pinned), ...choices.filter(line => !pinned(line))] : choices;
        const options = shown.map(line => line.blocked ? { ...line, refused: line.blocked } : line);
        return createElement(PickerList, { spec: {
          label, kind: "generic", workspace: "personal", multiple: false, wakeableOnly: false,
          query, inline: false, showSearch: true, selectedIds: () => selected, onClose: close,
          options,
          results: () => {
            const rows = query.value ? narrow([options], query.value).flat() : options;
            return { rows, total: rows.length, capped: false };
          },
          onSelect: ({ id }, event) => {
            const line = choices.find(one => one.id === id);
            if (!line || line.blocked) return;
            close();
            try { void Promise.resolve(line.onPress({ ...from, event })).catch(error => from.ground.report(error)); }
            catch (error) { from.ground.report(error); }
          },
        } });
      },
    })(from);
  };
  return Object.assign(open, { opens: "dialog" } as const);
}

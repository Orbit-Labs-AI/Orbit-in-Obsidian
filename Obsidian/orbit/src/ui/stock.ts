import type { Declaration, Example } from "./component.ts";
import { examples as barChart } from "./parts/bar-chart/examples.ts";
import { examples as heatmap } from "./parts/heatmap/examples.ts";
import { Heatmap } from "./parts/heatmap/heatmap.ts";
import { BarChart } from "./parts/bar-chart/bar-chart.ts";
import { examples as button } from "./parts/button/examples.ts";
import { Button } from "./parts/button/button.ts";
import { examples as chartGrid } from "./parts/chart-grid/examples.ts";
import { ChartGrid } from "./parts/chart-grid/chart-grid.ts";
import { examples as chip } from "./parts/chip/examples.ts";
import { Chip } from "./parts/chip/chip.ts";
import { examples as diagram } from "./parts/diagram/examples.ts";
import { Diagram } from "./parts/diagram/diagram.ts";
import { examples as dialog } from "./parts/dialog/examples.ts";
import { Dialog } from "./parts/dialog/dialog.ts";
import { examples as editableWord } from "./parts/editable-word/examples.ts";
import { EditableWord } from "./parts/editable-word/editable-word.ts";
import { examples as filterChip } from "./parts/filter-chip/examples.ts";
import { FilterChip } from "./parts/filter-chip/filter-chip.ts";
import { examples as itemLink } from "./parts/item-link/examples.ts";
import { ItemLink } from "./parts/item-link/item-link.ts";
import { examples as keyHint } from "./parts/key-hint/examples.ts";
import { KeyHint } from "./parts/key-hint/key-hint.ts";
import { examples as metric } from "./parts/metric/examples.ts";
import { Metric } from "./parts/metric/metric.ts";
import { examples as personMark } from "./parts/person-mark/examples.ts";
import { PersonMark } from "./parts/person-mark/person-mark.ts";
import { examples as segmented } from "./parts/segmented/examples.ts";
import { Segmented } from "./parts/segmented/segmented.ts";
import { examples as sentencePattern } from "./parts/sentence-pattern/examples.ts";
import { SentencePattern } from "./parts/sentence-pattern/sentence-pattern.ts";
import { examples as stateMark } from "./parts/state-mark/examples.ts";
import { StateMark } from "./parts/state-mark/state-mark.ts";
import { examples as textField } from "./parts/text-field/examples.ts";
import { TextField } from "./parts/text-field/text-field.ts";
import { examples as time } from "./parts/time/examples.ts";
import { Time } from "./parts/time/time.ts";
import { examples as toolbar } from "./parts/toolbar/examples.ts";
import { Toolbar } from "./parts/toolbar/toolbar.ts";
import { examples as trendChart } from "./parts/trend-chart/examples.ts";
import { TrendChart } from "./parts/trend-chart/trend-chart.ts";
import { examples as treeTable } from "./parts/tree-table/examples.ts";
import { TreeTable } from "./parts/tree-table/tree-table.ts";
import { examples as unfoldingAction } from "./parts/unfolding-action/examples.ts";
import { UnfoldingAction } from "./parts/unfolding-action/unfolding-action.ts";
import type { Words } from "./words.ts";

/** The seven groups of the stock, in the order in which one looks for something. */
export const groups = {
  words: ["文字与标记", "Words and marks"], actions: ["操作", "Actions"], fields: ["输入与字段", "Fields"], layers: ["浮层", "Layers above the page"],
  lists: ["列表与数据", "Lists and data"], charts: ["统计图", "Charts"], patterns: ["整块模式", "Whole patterns"],
} as const satisfies Record<string, Words>;

/** Every component with its examples, for the gallery, the checks, the wiki and agents. The product itself does not load it. */
export const stock: readonly { readonly group: keyof typeof groups; readonly declaration: Declaration; readonly examples: readonly Example[] }[] = [
  { group: "words", declaration: EditableWord.declaration, examples: editableWord },
  { group: "words", declaration: SentencePattern.declaration, examples: sentencePattern },
  { group: "words", declaration: ItemLink.declaration, examples: itemLink },
  { group: "words", declaration: StateMark.declaration, examples: stateMark },
  { group: "words", declaration: PersonMark.declaration, examples: personMark },
  { group: "words", declaration: Time.declaration, examples: time },
  { group: "words", declaration: Chip.declaration, examples: chip },
  { group: "words", declaration: Metric.declaration, examples: metric },
  { group: "words", declaration: KeyHint.declaration, examples: keyHint },
  { group: "actions", declaration: UnfoldingAction.declaration, examples: unfoldingAction },
  { group: "actions", declaration: Toolbar.declaration, examples: toolbar },
  { group: "actions", declaration: Button.declaration, examples: button },
  { group: "actions", declaration: Segmented.declaration, examples: segmented },
  { group: "actions", declaration: FilterChip.declaration, examples: filterChip },
  { group: "fields", declaration: TextField.declaration, examples: textField },
  { group: "layers", declaration: Dialog.declaration, examples: dialog },
  { group: "lists", declaration: TreeTable.declaration, examples: treeTable },
  { group: "charts", declaration: TrendChart.declaration, examples: trendChart },
  { group: "charts", declaration: BarChart.declaration, examples: barChart },
  { group: "charts", declaration: Heatmap.declaration, examples: heatmap },
  { group: "charts", declaration: Diagram.declaration, examples: diagram },
  { group: "charts", declaration: ChartGrid.declaration, examples: chartGrid },
];

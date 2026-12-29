import type { Declaration, Example } from "./component.ts";
import { Advanced } from "./parts/advanced/advanced.ts";
import { ActionRow } from "./parts/action-row/action-row.ts";
import { examples as actionRow } from "./parts/action-row/examples.ts";
import { examples as advanced } from "./parts/advanced/examples.ts";
import { AlertBar } from "./parts/alert-bar/alert-bar.ts";
import { examples as alertBar } from "./parts/alert-bar/examples.ts";
import { examples as barChart } from "./parts/bar-chart/examples.ts";
import { BarChart } from "./parts/bar-chart/bar-chart.ts";
import { examples as button } from "./parts/button/examples.ts";
import { Button } from "./parts/button/button.ts";
import { examples as chartGrid } from "./parts/chart-grid/examples.ts";
import { ChartGrid } from "./parts/chart-grid/chart-grid.ts";
import { Checkbox } from "./parts/checkbox/checkbox.ts";
import { examples as checkbox } from "./parts/checkbox/examples.ts";
import { examples as chip } from "./parts/chip/examples.ts";
import { Chip } from "./parts/chip/chip.ts";
import { Confirm } from "./parts/confirm/confirm.ts";
import { examples as confirm } from "./parts/confirm/examples.ts";
import { examples as columns } from "./parts/columns/examples.ts";
import { Columns } from "./parts/columns/columns.ts";
import { DateField } from "./parts/date-field/date-field.ts";
import { examples as dateField } from "./parts/date-field/examples.ts";
import { examples as diagram } from "./parts/diagram/examples.ts";
import { Diagram } from "./parts/diagram/diagram.ts";
import { examples as heatmap } from "./parts/heatmap/examples.ts";
import { Heatmap } from "./parts/heatmap/heatmap.ts";
import { examples as dialog } from "./parts/dialog/examples.ts";
import { Dialog } from "./parts/dialog/dialog.ts";
import { Disclosure } from "./parts/disclosure/disclosure.ts";
import { examples as disclosure } from "./parts/disclosure/examples.ts";
import { examples as editableWord } from "./parts/editable-word/examples.ts";
import { EditableWord } from "./parts/editable-word/editable-word.ts";
import { examples as emptyState } from "./parts/empty-state/examples.ts";
import { EmptyState } from "./parts/empty-state/empty-state.ts";
import { examples as failedState } from "./parts/failed-state/examples.ts";
import { FailedState } from "./parts/failed-state/failed-state.ts";
import { examples as filterChip } from "./parts/filter-chip/examples.ts";
import { FilterChip } from "./parts/filter-chip/filter-chip.ts";
import { examples as footLine } from "./parts/foot-line/examples.ts";
import { FootLine } from "./parts/foot-line/foot-line.ts";
import { examples as interactiveBlock } from "./parts/interactive-block/examples.ts";
import { InteractiveBlock } from "./parts/interactive-block/interactive-block.ts";
import { examples as itemLink } from "./parts/item-link/examples.ts";
import { ItemLink } from "./parts/item-link/item-link.ts";
import { examples as keyHint } from "./parts/key-hint/examples.ts";
import { KeyHint } from "./parts/key-hint/key-hint.ts";
import { examples as loadingState } from "./parts/loading-state/examples.ts";
import { LoadingState } from "./parts/loading-state/loading-state.ts";
import { examples as menu } from "./parts/menu/examples.ts";
import { Menu } from "./parts/menu/menu.ts";
import { examples as list } from "./parts/list/examples.ts";
import { List } from "./parts/list/list.ts";
import { examples as metric } from "./parts/metric/examples.ts";
import { Metric } from "./parts/metric/metric.ts";
import { examples as page } from "./parts/page/examples.ts";
import { Page } from "./parts/page/page.ts";
import { examples as path } from "./parts/path/examples.ts";
import { Path } from "./parts/path/path.ts";
import { examples as personMark } from "./parts/person-mark/examples.ts";
import { PersonMark } from "./parts/person-mark/person-mark.ts";
import { examples as picker } from "./parts/picker/examples.ts";
import { Picker } from "./parts/picker/picker.ts";
import { examples as plainField } from "./parts/plain-field/examples.ts";
import { PlainField } from "./parts/plain-field/plain-field.ts";
import { examples as popover } from "./parts/popover/examples.ts";
import { Popover } from "./parts/popover/popover.ts";
import { examples as propertyList } from "./parts/property-list/examples.ts";
import { PropertyList } from "./parts/property-list/property-list.ts";
import { examples as segmented } from "./parts/segmented/examples.ts";
import { Segmented } from "./parts/segmented/segmented.ts";
import { examples as sentencePattern } from "./parts/sentence-pattern/examples.ts";
import { SentencePattern } from "./parts/sentence-pattern/sentence-pattern.ts";
import { examples as stateMark } from "./parts/state-mark/examples.ts";
import { StateMark } from "./parts/state-mark/state-mark.ts";
import { examples as table } from "./parts/table/examples.ts";
import { Table } from "./parts/table/table.ts";
import { Switch } from "./parts/switch/switch.ts";
import { examples as switchExamples } from "./parts/switch/examples.ts";
import { examples as textField } from "./parts/text-field/examples.ts";
import { TextField } from "./parts/text-field/text-field.ts";
import { examples as thread } from "./parts/thread/examples.ts";
import { Thread } from "./parts/thread/thread.ts";
import { examples as time } from "./parts/time/examples.ts";
import { Time } from "./parts/time/time.ts";
import { examples as toast } from "./parts/toast/examples.ts";
import { Toast } from "./parts/toast/toast.ts";
import { examples as toolbar } from "./parts/toolbar/examples.ts";
import { Toolbar } from "./parts/toolbar/toolbar.ts";
import { examples as tooltip } from "./parts/tooltip/examples.ts";
import { Tooltip } from "./parts/tooltip/tooltip.ts";
import { examples as trendChart } from "./parts/trend-chart/examples.ts";
import { TrendChart } from "./parts/trend-chart/trend-chart.ts";
import { examples as treeTable } from "./parts/tree-table/examples.ts";
import { TreeTable } from "./parts/tree-table/tree-table.ts";
import { examples as unfoldingAction } from "./parts/unfolding-action/examples.ts";
import { UnfoldingAction } from "./parts/unfolding-action/unfolding-action.ts";
import type { Words } from "./words.ts";

export const groups = {
  words: ["文字与标记", "Words and marks"], actions: ["操作", "Actions"], fields: ["输入与字段", "Fields"], layers: ["浮层", "Layers above the page"],
  lists: ["列表与数据", "Lists and data"], charts: ["统计图", "Charts"], patterns: ["整块模式", "Whole patterns"],
} as const satisfies Record<string, Words>;

export const stock: readonly { readonly group: keyof typeof groups; readonly declaration: Declaration; readonly examples: readonly Example[] }[] = [
  { group: "words", declaration: EditableWord.declaration, examples: editableWord },
  { group: "words", declaration: SentencePattern.declaration, examples: sentencePattern },
  { group: "words", declaration: ItemLink.declaration, examples: itemLink },
  { group: "words", declaration: Path.declaration, examples: path },
  { group: "words", declaration: StateMark.declaration, examples: stateMark },
  { group: "words", declaration: PersonMark.declaration, examples: personMark },
  { group: "words", declaration: Time.declaration, examples: time },
  { group: "words", declaration: Chip.declaration, examples: chip },
  { group: "words", declaration: Metric.declaration, examples: metric },
  { group: "words", declaration: KeyHint.declaration, examples: keyHint },
  { group: "actions", declaration: UnfoldingAction.declaration, examples: unfoldingAction },
  { group: "actions", declaration: Toolbar.declaration, examples: toolbar },
  { group: "actions", declaration: Button.declaration, examples: button },
  { group: "actions", declaration: ActionRow.declaration, examples: actionRow },
  { group: "actions", declaration: Segmented.declaration, examples: segmented },
  { group: "actions", declaration: FilterChip.declaration, examples: filterChip },
  { group: "fields", declaration: TextField.declaration, examples: textField },
  { group: "fields", declaration: PlainField.declaration, examples: plainField },
  { group: "fields", declaration: Picker.declaration, examples: picker },
  { group: "fields", declaration: DateField.declaration, examples: dateField },
  { group: "fields", declaration: Switch.declaration, examples: switchExamples },
  { group: "fields", declaration: Checkbox.declaration, examples: checkbox },
  { group: "layers", declaration: Menu.declaration, examples: menu },
  { group: "layers", declaration: Popover.declaration, examples: popover },
  { group: "layers", declaration: Tooltip.declaration, examples: tooltip },
  { group: "layers", declaration: Toast.declaration, examples: toast },
  { group: "layers", declaration: FootLine.declaration, examples: footLine },
  { group: "layers", declaration: AlertBar.declaration, examples: alertBar },
  { group: "layers", declaration: Confirm.declaration, examples: confirm },
  { group: "patterns", declaration: Dialog.declaration, examples: dialog },
  { group: "patterns", declaration: Disclosure.declaration, examples: disclosure },
  { group: "patterns", declaration: Advanced.declaration, examples: advanced },
  { group: "lists", declaration: List.declaration, examples: list },
  { group: "lists", declaration: Table.declaration, examples: table },
  { group: "lists", declaration: Columns.declaration, examples: columns },
  { group: "lists", declaration: PropertyList.declaration, examples: propertyList },
  { group: "lists", declaration: TreeTable.declaration, examples: treeTable },
  { group: "charts", declaration: TrendChart.declaration, examples: trendChart },
  { group: "charts", declaration: BarChart.declaration, examples: barChart },
  { group: "charts", declaration: Heatmap.declaration, examples: heatmap },
  { group: "charts", declaration: Diagram.declaration, examples: diagram },
  { group: "charts", declaration: ChartGrid.declaration, examples: chartGrid },
  { group: "patterns", declaration: Page.declaration, examples: page },
  { group: "patterns", declaration: Thread.declaration, examples: thread },
  { group: "patterns", declaration: EmptyState.declaration, examples: emptyState },
  { group: "patterns", declaration: FailedState.declaration, examples: failedState },
  { group: "patterns", declaration: LoadingState.declaration, examples: loadingState },
  { group: "patterns", declaration: InteractiveBlock.declaration, examples: interactiveBlock },
];

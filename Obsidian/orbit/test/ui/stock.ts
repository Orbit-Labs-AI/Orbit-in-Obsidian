import type { Declaration, Example } from "../../src/ui/component.ts";
import { Advanced } from "../../src/ui/parts/advanced/advanced.ts";
import { ActionRow } from "../../src/ui/parts/action-row/action-row.ts";
import { examples as actionRow } from "./parts/action-row/examples.ts";
import { examples as advanced } from "./parts/advanced/examples.ts";
import { AlertBar } from "../../src/ui/parts/alert-bar/alert-bar.ts";
import { Answers } from "../../src/ui/parts/answers/answers.ts";
import { examples as answers } from "./parts/answers/examples.ts";
import { examples as alertBar } from "./parts/alert-bar/examples.ts";
import { examples as barChart } from "./parts/bar-chart/examples.ts";
import { BarChart } from "../../src/ui/parts/bar-chart/bar-chart.ts";
import { examples as button } from "./parts/button/examples.ts";
import { Button } from "../../src/ui/parts/button/button.ts";
import { examples as chartGrid } from "./parts/chart-grid/examples.ts";
import { ChartGrid } from "../../src/ui/parts/chart-grid/chart-grid.ts";
import { Checkbox } from "../../src/ui/parts/checkbox/checkbox.ts";
import { examples as checkbox } from "./parts/checkbox/examples.ts";
import { examples as chip } from "./parts/chip/examples.ts";
import { Chip } from "../../src/ui/parts/chip/chip.ts";
import { Confirm } from "../../src/ui/parts/confirm/confirm.ts";
import { examples as confirm } from "./parts/confirm/examples.ts";
import { examples as columns } from "./parts/columns/examples.ts";
import { Columns } from "../../src/ui/parts/columns/columns.ts";
import { DateField } from "../../src/ui/parts/date-field/date-field.ts";
import { examples as dateField } from "./parts/date-field/examples.ts";
import { examples as diagram } from "./parts/diagram/examples.ts";
import { Diagram } from "../../src/ui/parts/diagram/diagram.ts";
import { examples as heatmap } from "./parts/heatmap/examples.ts";
import { Heatmap } from "../../src/ui/parts/heatmap/heatmap.ts";
import { examples as dialog } from "./parts/dialog/examples.ts";
import { Dialog } from "../../src/ui/parts/dialog/dialog.ts";
import { DependencyGraph } from "../../src/ui/parts/dependency-graph/dependency-graph.ts";
import { examples as dependencyGraph } from "./parts/dependency-graph/examples.ts";
import { Plane } from "../../src/ui/parts/plane/plane.ts";
import { examples as plane } from "./parts/plane/examples.ts";
import { Diff } from "../../src/ui/parts/diff/diff.ts";
import { examples as diff } from "./parts/diff/examples.ts";
import { Disclosure } from "../../src/ui/parts/disclosure/disclosure.ts";
import { examples as disclosure } from "./parts/disclosure/examples.ts";
import { examples as editableWord } from "./parts/editable-word/examples.ts";
import { EditableWord } from "../../src/ui/parts/editable-word/editable-word.ts";
import { examples as emptyState } from "./parts/empty-state/examples.ts";
import { EmptyState } from "../../src/ui/parts/empty-state/empty-state.ts";
import { examples as failedState } from "./parts/failed-state/examples.ts";
import { FailedState } from "../../src/ui/parts/failed-state/failed-state.ts";
import { examples as filterChip } from "./parts/filter-chip/examples.ts";
import { FilterChip } from "../../src/ui/parts/filter-chip/filter-chip.ts";
import { examples as footLine } from "./parts/foot-line/examples.ts";
import { FootLine } from "../../src/ui/parts/foot-line/foot-line.ts";
import { examples as interactiveBlock } from "./parts/interactive-block/examples.ts";
import { examples as iconRow } from "./parts/icon-row/examples.ts";
import { IconRow } from "../../src/ui/parts/icon-row/icon-row.ts";
import { InteractiveBlock } from "../../src/ui/parts/interactive-block/interactive-block.ts";
import { examples as itemLink } from "./parts/item-link/examples.ts";
import { ItemLink } from "../../src/ui/parts/item-link/item-link.ts";
import { examples as keptAfterDelete } from "./parts/kept-after-delete/examples.ts";
import { KeptAfterDelete } from "../../src/ui/parts/kept-after-delete/kept-after-delete.ts";
import { examples as keyHint } from "./parts/key-hint/examples.ts";
import { KeyHint } from "../../src/ui/parts/key-hint/key-hint.ts";
import { examples as loadingState } from "./parts/loading-state/examples.ts";
import { LoadingState } from "../../src/ui/parts/loading-state/loading-state.ts";
import { examples as menu } from "./parts/menu/examples.ts";
import { Menu } from "../../src/ui/parts/menu/menu.ts";
import { examples as list } from "./parts/list/examples.ts";
import { List } from "../../src/ui/parts/list/list.ts";
import { examples as metric } from "./parts/metric/examples.ts";
import { Metric } from "../../src/ui/parts/metric/metric.ts";
import { examples as page } from "./parts/page/examples.ts";
import { Pair } from "../../src/ui/parts/pair/pair.ts";
import { examples as pair } from "./parts/pair/examples.ts";
import { Page } from "../../src/ui/parts/page/page.ts";
import { examples as windowSketch } from "./parts/window-sketch/examples.ts";
import { WindowSketch } from "../../src/ui/parts/window-sketch/window-sketch.ts";
import { examples as path } from "./parts/path/examples.ts";
import { Path } from "../../src/ui/parts/path/path.ts";
import { examples as personMark } from "./parts/person-mark/examples.ts";
import { PersonMark } from "../../src/ui/parts/person-mark/person-mark.ts";
import { examples as notes } from "./parts/notes/examples.ts";
import { Notes } from "../../src/ui/parts/notes/notes.ts";
import { examples as people } from "./parts/people/examples.ts";
import { People } from "../../src/ui/parts/people/people.ts";
import { examples as picker } from "./parts/picker/examples.ts";
import { Picker } from "../../src/ui/parts/picker/picker.ts";
import { examples as plainField } from "./parts/plain-field/examples.ts";
import { PlainField } from "../../src/ui/parts/plain-field/plain-field.ts";
import { examples as writingField } from "./parts/writing-field/examples.ts";
import { WritingField } from "../../src/ui/parts/writing-field/writing-field.ts";
import { examples as popover } from "./parts/popover/examples.ts";
import { Popover } from "../../src/ui/parts/popover/popover.ts";
import { examples as propertyList } from "./parts/property-list/examples.ts";
import { PropertyList } from "../../src/ui/parts/property-list/property-list.ts";
import { examples as schedule } from "./parts/schedule/examples.ts";
import { Schedule } from "../../src/ui/parts/schedule/schedule.ts";
import { examples as segmented } from "./parts/segmented/examples.ts";
import { Segmented } from "../../src/ui/parts/segmented/segmented.ts";
import { examples as windowSample } from "./parts/window-sample/examples.ts";
import { WindowSample } from "../../src/ui/parts/window-sample/window-sample.ts";
import { examples as sentencePattern } from "./parts/sentence-pattern/examples.ts";
import { SentencePattern } from "../../src/ui/parts/sentence-pattern/sentence-pattern.ts";
import { examples as priorityMark } from "./parts/priority-mark/examples.ts";
import { PriorityMark } from "../../src/ui/parts/priority-mark/priority-mark.ts";
import { examples as stateMark } from "./parts/state-mark/examples.ts";
import { StateMark } from "../../src/ui/parts/state-mark/state-mark.ts";
import { examples as stepRows } from "./parts/step-rows/examples.ts";
import { StepRows } from "../../src/ui/parts/step-rows/step-rows.ts";
import { examples as timeline } from "./parts/timeline/examples.ts";
import { Timeline } from "../../src/ui/parts/timeline/timeline.ts";
import { examples as table } from "./parts/table/examples.ts";
import { Table } from "../../src/ui/parts/table/table.ts";
import { Switch } from "../../src/ui/parts/switch/switch.ts";
import { examples as switchExamples } from "./parts/switch/examples.ts";
import { examples as textField } from "./parts/text-field/examples.ts";
import { TextField } from "../../src/ui/parts/text-field/text-field.ts";
import { examples as margin } from "./parts/margin/examples.ts";
import { Margin } from "../../src/ui/parts/margin/margin.ts";
import { examples as thread } from "./parts/thread/examples.ts";
import { Thread } from "../../src/ui/parts/thread/thread.ts";
import { examples as time } from "./parts/time/examples.ts";
import { Time } from "../../src/ui/parts/time/time.ts";
import { examples as toast } from "./parts/toast/examples.ts";
import { Toast } from "../../src/ui/parts/toast/toast.ts";
import { examples as toolbar } from "./parts/toolbar/examples.ts";
import { Toolbar } from "../../src/ui/parts/toolbar/toolbar.ts";
import { examples as tooltip } from "./parts/tooltip/examples.ts";
import { Tooltip } from "../../src/ui/parts/tooltip/tooltip.ts";
import { examples as trendChart } from "./parts/trend-chart/examples.ts";
import { TrendChart } from "../../src/ui/parts/trend-chart/trend-chart.ts";
import { examples as treeTable } from "./parts/tree-table/examples.ts";
import { TreeTable } from "../../src/ui/parts/tree-table/tree-table.ts";
import { examples as unfoldingAction } from "./parts/unfolding-action/examples.ts";
import { UnfoldingAction } from "../../src/ui/parts/unfolding-action/unfolding-action.ts";
import type { Words } from "../../src/ui/words.ts";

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
  { group: "words", declaration: PriorityMark.declaration, examples: priorityMark },
  { group: "words", declaration: PersonMark.declaration, examples: personMark },
  { group: "words", declaration: Time.declaration, examples: time },
  { group: "words", declaration: Chip.declaration, examples: chip },
  { group: "words", declaration: Metric.declaration, examples: metric },
  { group: "words", declaration: KeyHint.declaration, examples: keyHint },
  { group: "actions", declaration: UnfoldingAction.declaration, examples: unfoldingAction },
  { group: "actions", declaration: Toolbar.declaration, examples: toolbar },
  { group: "actions", declaration: IconRow.declaration, examples: iconRow },
  { group: "actions", declaration: Button.declaration, examples: button },
  { group: "actions", declaration: ActionRow.declaration, examples: actionRow },
  { group: "actions", declaration: Segmented.declaration, examples: segmented },
  { group: "actions", declaration: Answers.declaration, examples: answers },
  { group: "actions", declaration: WindowSample.declaration, examples: windowSample },
  { group: "actions", declaration: FilterChip.declaration, examples: filterChip },
  { group: "fields", declaration: TextField.declaration, examples: textField },
  { group: "fields", declaration: PlainField.declaration, examples: plainField },
  { group: "fields", declaration: WritingField.declaration, examples: writingField },
  { group: "fields", declaration: Notes.declaration, examples: notes },
  { group: "fields", declaration: People.declaration, examples: people },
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
  { group: "layers", declaration: KeptAfterDelete.declaration, examples: keptAfterDelete },
  { group: "layers", declaration: Confirm.declaration, examples: confirm },
  { group: "patterns", declaration: Dialog.declaration, examples: dialog },
  { group: "patterns", declaration: Disclosure.declaration, examples: disclosure },
  { group: "patterns", declaration: Advanced.declaration, examples: advanced },
  { group: "lists", declaration: Diff.declaration, examples: diff },
  { group: "lists", declaration: Pair.declaration, examples: pair },
  { group: "lists", declaration: List.declaration, examples: list },
  { group: "lists", declaration: StepRows.declaration, examples: stepRows },
  { group: "lists", declaration: Timeline.declaration, examples: timeline },
  { group: "lists", declaration: Table.declaration, examples: table },
  { group: "lists", declaration: Columns.declaration, examples: columns },
  { group: "lists", declaration: DependencyGraph.declaration, examples: dependencyGraph },
  { group: "lists", declaration: Plane.declaration, examples: plane },
  { group: "lists", declaration: PropertyList.declaration, examples: propertyList },
  { group: "lists", declaration: TreeTable.declaration, examples: treeTable },
  { group: "charts", declaration: TrendChart.declaration, examples: trendChart },
  { group: "charts", declaration: BarChart.declaration, examples: barChart },
  { group: "charts", declaration: Heatmap.declaration, examples: heatmap },
  { group: "charts", declaration: Diagram.declaration, examples: diagram },
  { group: "charts", declaration: ChartGrid.declaration, examples: chartGrid },
  { group: "lists", declaration: Schedule.declaration, examples: schedule },
  { group: "patterns", declaration: WindowSketch.declaration, examples: windowSketch },
  { group: "patterns", declaration: Page.declaration, examples: page },
  { group: "patterns", declaration: Margin.declaration, examples: margin },
  { group: "patterns", declaration: Thread.declaration, examples: thread },
  { group: "patterns", declaration: EmptyState.declaration, examples: emptyState },
  { group: "patterns", declaration: FailedState.declaration, examples: failedState },
  { group: "patterns", declaration: LoadingState.declaration, examples: loadingState },
  { group: "patterns", declaration: InteractiveBlock.declaration, examples: interactiveBlock },
];

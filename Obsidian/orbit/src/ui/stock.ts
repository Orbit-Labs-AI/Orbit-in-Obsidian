import type { Declaration, Example } from "./component.ts";
import { examples as button } from "./parts/button/examples.ts";
import { Button } from "./parts/button/button.ts";
import { examples as chip } from "./parts/chip/examples.ts";
import { Chip } from "./parts/chip/chip.ts";
import { examples as dialog } from "./parts/dialog/examples.ts";
import { Dialog } from "./parts/dialog/dialog.ts";
import { examples as editableWord } from "./parts/editable-word/examples.ts";
import { EmptyState } from "./parts/empty-state/empty-state.ts";
import { examples as emptyState } from "./parts/empty-state/examples.ts";
import { FailedState } from "./parts/failed-state/failed-state.ts";
import { examples as failedState } from "./parts/failed-state/examples.ts";
import { LoadingState } from "./parts/loading-state/loading-state.ts";
import { examples as railPage } from "./parts/rail-page/examples.ts";
import { RailPage } from "./parts/rail-page/rail-page.ts";
import { examples as loadingState } from "./parts/loading-state/examples.ts";
import { EditableWord } from "./parts/editable-word/editable-word.ts";
import { examples as filterChip } from "./parts/filter-chip/examples.ts";
import { FilterChip } from "./parts/filter-chip/filter-chip.ts";
import { examples as iconButton } from "./parts/icon-button/examples.ts";
import { IconButton } from "./parts/icon-button/icon-button.ts";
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
import { examples as treeTable } from "./parts/tree-table/examples.ts";
import { TreeTable } from "./parts/tree-table/tree-table.ts";
import { examples as unfoldingAction } from "./parts/unfolding-action/examples.ts";
import { UnfoldingAction } from "./parts/unfolding-action/unfolding-action.ts";

/** Every component with its examples, for the gallery, the checks, the wiki and agents. The product itself does not load it. */
export const stock: readonly { readonly declaration: Declaration; readonly examples: readonly Example[] }[] = [
  { declaration: IconButton.declaration, examples: iconButton },
  { declaration: EditableWord.declaration, examples: editableWord },
  { declaration: SentencePattern.declaration, examples: sentencePattern },
  { declaration: ItemLink.declaration, examples: itemLink },
  { declaration: StateMark.declaration, examples: stateMark },
  { declaration: PersonMark.declaration, examples: personMark },
  { declaration: Time.declaration, examples: time },
  { declaration: Chip.declaration, examples: chip },
  { declaration: Metric.declaration, examples: metric },
  { declaration: KeyHint.declaration, examples: keyHint },
  { declaration: UnfoldingAction.declaration, examples: unfoldingAction },
  { declaration: Toolbar.declaration, examples: toolbar },
  { declaration: Button.declaration, examples: button },
  { declaration: Segmented.declaration, examples: segmented },
  { declaration: FilterChip.declaration, examples: filterChip },
  { declaration: TextField.declaration, examples: textField },
  { declaration: Dialog.declaration, examples: dialog },
  { declaration: EmptyState.declaration, examples: emptyState },
  { declaration: FailedState.declaration, examples: failedState },
  { declaration: LoadingState.declaration, examples: loadingState },
  { declaration: RailPage.declaration, examples: railPage },
  { declaration: TreeTable.declaration, examples: treeTable },
];

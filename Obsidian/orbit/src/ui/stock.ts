import type { Declaration, Example } from "./component.ts";
import { Button } from "./parts/button/button.ts";
import { examples as button } from "./parts/button/examples.ts";
import { Dialog } from "./parts/dialog/dialog.ts";
import { examples as dialog } from "./parts/dialog/examples.ts";
import { examples as iconButton } from "./parts/icon-button/examples.ts";
import { IconButton } from "./parts/icon-button/icon-button.ts";
import { examples as textField } from "./parts/text-field/examples.ts";
import { TextField } from "./parts/text-field/text-field.ts";
import { examples as toolbar } from "./parts/toolbar/examples.ts";
import { Toolbar } from "./parts/toolbar/toolbar.ts";
import { examples as treeTable } from "./parts/tree-table/examples.ts";
import { TreeTable } from "./parts/tree-table/tree-table.ts";
import { examples as unfoldingAction } from "./parts/unfolding-action/examples.ts";
import { UnfoldingAction } from "./parts/unfolding-action/unfolding-action.ts";

/** Every component with its examples, for the gallery, the checks, the wiki and agents. The product itself does not load it. */
export const stock: readonly { readonly declaration: Declaration; readonly examples: readonly Example[] }[] = [
  { declaration: IconButton.declaration, examples: iconButton },
  { declaration: UnfoldingAction.declaration, examples: unfoldingAction },
  { declaration: Toolbar.declaration, examples: toolbar },
  { declaration: Button.declaration, examples: button },
  { declaration: TextField.declaration, examples: textField },
  { declaration: Dialog.declaration, examples: dialog },
  { declaration: TreeTable.declaration, examples: treeTable },
];

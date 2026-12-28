import { provePages } from "./kit/pages.ts";
import { above } from "./proofs/above.ts";
import { actions } from "./proofs/actions.ts";
import { confirms } from "./proofs/confirm.ts";
import { dialog } from "./proofs/dialog.ts";
import { fields } from "./proofs/fields.ts";
import { folds } from "./proofs/folds.ts";
import { layers } from "./proofs/layers.ts";
import { mistakes } from "./proofs/mistakes.ts";
import { parts } from "./proofs/parts.ts";
import { patterns } from "./proofs/patterns.ts";
import { sizes } from "./proofs/sizes.ts";
import { table } from "./proofs/table.ts";
import { toasts } from "./proofs/toast.ts";
import { tones } from "./proofs/tones.ts";
import { windows } from "./proofs/window.ts";
import { words } from "./proofs/words.ts";

provePages({ above, confirms, windows, toasts, folds, actions, words, sizes, tones, dialog, fields, layers, parts, patterns, table, mistakes });

import { provePages } from "./kit/pages.ts";
import { actions } from "./proofs/actions.ts";
import { charts } from "./proofs/charts.ts";
import { dialog } from "./proofs/dialog.ts";
import { layers } from "./proofs/layers.ts";
import { mistakes } from "./proofs/mistakes.ts";
import { parts } from "./proofs/parts.ts";
import { sizes } from "./proofs/sizes.ts";
import { table } from "./proofs/table.ts";
import { tones } from "./proofs/tones.ts";
import { words } from "./proofs/words.ts";

provePages({ actions, charts, words, sizes, tones, dialog, layers, parts, table, mistakes });

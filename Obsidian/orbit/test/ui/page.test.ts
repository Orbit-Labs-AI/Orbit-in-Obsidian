import { provePages } from "./kit/pages.ts";
import { actions } from "./proofs/actions.ts";
import { columns } from "./proofs/columns.ts";
import { dialog } from "./proofs/dialog.ts";
import { facts } from "./proofs/facts.ts";
import { layers } from "./proofs/layers.ts";
import { list } from "./proofs/list.ts";
import { mistakes } from "./proofs/mistakes.ts";
import { parts } from "./proofs/parts.ts";
import { sizes } from "./proofs/sizes.ts";
import { table } from "./proofs/table.ts";
import { treeTable } from "./proofs/tree-table.ts";
import { tones } from "./proofs/tones.ts";
import { words } from "./proofs/words.ts";

provePages({ actions, words, sizes, tones, dialog, layers, parts, facts, list, columns, table, treeTable, mistakes });

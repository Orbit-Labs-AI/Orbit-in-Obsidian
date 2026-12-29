import { provePages } from "./kit/pages.ts";
import { chartGrid } from "./proofs/chart-grid.ts";
import { charts } from "./proofs/charts.ts";
import { columns } from "./proofs/columns.ts";
import { dialog } from "./proofs/dialog.ts";
import { facts } from "./proofs/facts.ts";
import { list } from "./proofs/list.ts";
import { table } from "./proofs/table.ts";
import { toasts } from "./proofs/toast.ts";
import { treeTable } from "./proofs/tree-table.ts";

provePages({ chartGrid, toasts, dialog, charts, facts, list, columns, table, treeTable });

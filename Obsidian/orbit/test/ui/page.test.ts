import { provePages } from "./kit/pages.ts";
import { layers } from "./proofs/layers.ts";
import { mistakes } from "./proofs/mistakes.ts";
import { parts } from "./proofs/parts.ts";
import { table } from "./proofs/table.ts";

provePages({ layers, parts, table, mistakes });

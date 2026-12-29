import { provePages } from "./kit/pages.ts";
import { above } from "./proofs/above.ts";
import { confirms } from "./proofs/confirm.ts";
import { layers } from "./proofs/layers.ts";
import { pages } from "./proofs/page.ts";
import { windows } from "./proofs/window.ts";

provePages({ above, confirms, windows, layers, pages });

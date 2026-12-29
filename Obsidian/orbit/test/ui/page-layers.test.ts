import { provePages } from "./kit/pages.ts";
import { above } from "./proofs/above.ts";
import { backProofs } from "./proofs/back.ts";
import { confirms } from "./proofs/confirm.ts";
import { layers } from "./proofs/layers.ts";
import { pages } from "./proofs/page.ts";
import { sheets } from "./proofs/sheet.ts";
import { scrolling, windows } from "./proofs/window.ts";

provePages({ scrolling }, { bars: true });

provePages({ above, back: backProofs, confirms, windows, layers, pages, sheets });

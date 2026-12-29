import { provePages } from "../kit/pages.ts";
import { scrolling, windows } from "./window.ts";

provePages({ scrolling }, { bars: true });
provePages({ windows });

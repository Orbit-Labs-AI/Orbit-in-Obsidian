import { provePages } from "../kit/pages.ts";
import { dependencyGraph } from "./dependency-graph.ts";

provePages({ dependencyGraph }, { bars: true });

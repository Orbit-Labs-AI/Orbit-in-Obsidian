import { provePages } from "./kit/pages.ts";
import { dependencyGraph } from "./proofs/dependency-graph.ts";

provePages({ dependencyGraph }, { bars: true });

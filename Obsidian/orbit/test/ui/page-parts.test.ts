import { provePages } from "./kit/pages.ts";
import { fields } from "./proofs/fields.ts";
import { mistakes } from "./proofs/mistakes.ts";
import { parts } from "./proofs/parts.ts";
import { patterns } from "./proofs/patterns.ts";
import { places } from "./proofs/places.ts";

provePages({ fields, parts, patterns, places, mistakes });

import { provePages } from "./kit/pages.ts";
import { fields } from "./proofs/fields.ts";
import { mistakes } from "./proofs/mistakes.ts";
import { notes } from "./proofs/notes.ts";
import { parts } from "./proofs/parts.ts";
import { patterns } from "./proofs/patterns.ts";
import { people } from "./proofs/people.ts";
import { places } from "./proofs/places.ts";

provePages({ fields, notes, parts, patterns, people, places, mistakes });

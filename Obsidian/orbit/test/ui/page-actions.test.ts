import { provePages } from "./kit/pages.ts";
import { actions } from "./proofs/actions.ts";
import { answers } from "./proofs/answers.ts";
import { finger } from "./proofs/finger.ts";
import { folds } from "./proofs/folds.ts";
import { sizes } from "./proofs/sizes.ts";
import { contrast } from "./proofs/contrast.ts";
import { tones } from "./proofs/tones.ts";
import { words } from "./proofs/words.ts";

provePages({ folds, actions, answers, words, finger, sizes, tones, contrast });

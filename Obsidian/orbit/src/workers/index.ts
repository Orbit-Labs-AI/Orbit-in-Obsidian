import { readQuestion } from "../shared/search/words.ts";
import type { ToIndex } from "../shared/search/types.ts";
import { placesOf } from "./index/excerpt.ts";
import { createIndex } from "./index/held.ts";
import { nameFit } from "./index/names.ts";
import { sheetOf } from "./index/note.ts";
import { scoreOf } from "./index/order.ts";

const receive = createIndex({
  readQuestion,
  sheetOf,
  placesOf,
  nameFit,
  scoreOf,
  send: message => self.postMessage(message),
  now: () => performance.now(),
  later: (ms, run) => { setTimeout(run, ms); },
});

self.onmessage = ({ data }: MessageEvent<ToIndex>) => {
  receive(data);
};

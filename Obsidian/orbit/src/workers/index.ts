import { readQuestion } from "../shared/search/words.ts";
import type { ToIndex } from "../shared/search/types.ts";
import { placesOf } from "./index/excerpt.ts";
import { createIndex } from "./index/held.ts";
import { nameFit } from "./index/names.ts";
import { sheetOf } from "./index/note.ts";
import { scoreOf } from "./index/order.ts";
import { vectorStore } from "./index/vector-store.ts";

const receive = createIndex({
  readQuestion,
  sheetOf,
  placesOf,
  nameFit,
  scoreOf,
  store: vectorStore(),
  send: message => self.postMessage(message),
  now: () => performance.now(),
  later: (ms, run) => {
    const timer = setTimeout(run, ms);
    return () => { clearTimeout(timer); };
  },
});

self.onmessage = ({ data }: MessageEvent<ToIndex>) => {
  receive(data);
};

import { IndexedDbStorage } from "@earendil-works/pi-durable/storage/indexeddb";
import { createWorker } from "./alphaino/owner.ts";
import type { Command } from "./alphaino/protocol.ts";

const receive = createWorker({
  send: event => self.postMessage(event),
  open: name => IndexedDbStorage.open(name),
  own: (name, use) => navigator.locks.request(name, { ifAvailable: true }, lock => use(lock !== null)),
});

self.onmessage = ({ data }: MessageEvent<Command>) => receive(data);

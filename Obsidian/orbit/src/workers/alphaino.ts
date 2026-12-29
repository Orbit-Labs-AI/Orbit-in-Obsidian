import { IndexedDbStorage } from "@earendil-works/pi-durable/storage/indexeddb";
import { createWorker } from "./alphaino/owner.ts";
import type { Command } from "./alphaino/protocol.ts";

let forget = false;
const drop = (name: string) => new Promise<void>((done, failed) => {
  const request = indexedDB.deleteDatabase(name);
  request.onsuccess = () => done();
  request.onerror = () => failed(request.error);
});

const receive = createWorker({
  send: event => self.postMessage(event),
  open: name => IndexedDbStorage.open(name),
  own: (name, use) => navigator.locks.request(name, { ifAvailable: true }, async lock => {
    await use(lock !== null);
    if (lock && forget) await drop(name);
  }),
});

self.onmessage = ({ data }: MessageEvent<Command>) => {
  forget ||= data.kind === "close" && data.forget === true;
  receive(data);
};

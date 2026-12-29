import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"delivery.catch-up","zh":"睡眠或离线后补上","en":"Catch up after sleep or time offline","platforms":"all","what":"After sleep, check arrivals before beginning old work. A busy agent waits for its current request to finish and takes the oldest eligible question first, until its latest start."},
  {"id":"delivery.check","zh":"查看没有被接受的内容","en":"See what was not accepted","platforms":"all","what":"See who asks and why requests wait or were declined. Decide once or for a device. Withdrawing permission asks again rather than blocking the device. Still open: when each device was last heard from.","level":"advanced"},
  {"id":"delivery.once","zh":"送来多次只算一次","en":"Count once what arrives often","platforms":"all","what":"The same line over Git and Obsidian Sync, in any order and any number of times, is one line."},
  {"id":"delivery.private","zh":"只属于我的请求不离开这台设备","en":"Keep my own requests on this device","platforms":"all","what":"Only a reference to the shared comment and the digest of the approved request travel with it, never text from a private note."},
  {"id":"delivery.proof","zh":"只接受能证明是谁写的请求","en":"Accept only requests that are proven","platforms":"all","what":"A trusted device must sign the request. Only a reply by the addressed agent in the original thread, from this run, earns an answered receipt.","solo":"changed: only my own devices"},
  {"id":"delivery.reach","zh":"看请求送到了哪里","en":"See how far a request has come","platforms":"all","what":"Read signed progress under a comment. When the agent finishes, delivery rechecks the saved request before sending a receipt or starting the next request. Still open: distinguish not yet sent from taken by sync and show when each device was last heard from."},
  {"id":"delivery.send","zh":"把请求送到另一台设备","en":"Bring a request to another device","platforms":"all","what":"Choose an agent and device in a shared comment and confirm the first request. A verified device of the sender can withdraw it until a start is reported."},
] as const satisfies readonly Feature<"delivery">[];

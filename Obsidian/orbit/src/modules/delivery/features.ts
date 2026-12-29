import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"delivery.catch-up","zh":"睡眠或离线后补上","en":"Catch up after sleep or time offline","what":"After sleep or a restart the addressed device checks for a withdrawal, a completed run and the latest start time."},
  {"id":"delivery.check","zh":"查看没有被接受的内容","en":"See what was not accepted","what":"Under the question, let a trusted device ask once or for future shared comments, decline, withdraw permission or grant it again.","level":"advanced"},
  {"id":"delivery.once","zh":"送来多次只算一次","en":"Count once what arrives often","what":"The same line over Git and Obsidian Sync, in any order and any number of times, is one line."},
  {"id":"delivery.private","zh":"只属于我的请求不离开这台设备","en":"Keep my own requests on this device","what":"Only a reference to the shared comment and the digest of the approved request travel with it, never text from a private note."},
  {"id":"delivery.proof","zh":"只接受能证明是谁写的请求","en":"Accept only requests that are proven","what":"A trusted device must sign the request. Only a reply by the addressed agent in the original thread, from this run, earns an answered receipt.","solo":"changed: only my own devices"},
  {"id":"delivery.reach","zh":"看请求送到了哪里","en":"See how far a request has come","what":"Read progress under the shared comment. Until a receipt comes, a sent request has no known outcome."},
  {"id":"delivery.send","zh":"把请求送到另一台设备","en":"Bring a request to another device","what":"Choose an agent and device in a shared comment and confirm the request before it leaves. A verified device of the sender can withdraw it until a start is reported."},
] as const satisfies readonly Feature<"delivery">[];

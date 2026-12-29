import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"delivery.catch-up","zh":"睡眠或离线后补上","en":"Catch up after sleep or time offline","what":"A device takes in everything the sync has before it begins old work."},
  {"id":"delivery.check","zh":"查看没有被接受的内容","en":"See what was not accepted","what":"What waits here, what was refused and why, and when each device was last heard from.","level":"advanced"},
  {"id":"delivery.once","zh":"送来多次只算一次","en":"Count once what arrives often","what":"The same line over Git and Obsidian Sync, in any order and any number of times, is one line."},
  {"id":"delivery.private","zh":"只属于我的请求不离开这台设备","en":"Keep my own requests on this device","what":"What my agent does for me here is written nowhere else, unless it stands in a shared place anyway."},
  {"id":"delivery.proof","zh":"只接受能证明是谁写的请求","en":"Accept only requests that are proven","what":"A request counts only if a trusted device of the person it names has signed it.","solo":"changed: only my own devices"},
  {"id":"delivery.reach","zh":"看请求送到了哪里","en":"See how far a request has come","what":"Not sent, taken by the sync, received by the other device, and when that device was last heard from."},
  {"id":"delivery.send","zh":"把请求送到另一台设备","en":"Bring a request to another device","what":"A signed line goes out over whatever keeps the vault in step, also after a crash, and the answer comes back the same way."},
] as const satisfies readonly Feature<"delivery">[];

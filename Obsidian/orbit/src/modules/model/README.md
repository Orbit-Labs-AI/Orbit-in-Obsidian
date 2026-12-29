# Module `model`

English | [简体中文](README.zh-CN.md)

Says which model answers on this device, through which account and within which limits, and is the only way by which a request reaches a model. The contracts are [model.ts](../../contracts/model.ts) and [door.ts](../../contracts/door.ts).

## Terms

`model.status` works out the terms: model, thinking level, account, address, prices and limits, with the reason if nothing can be sent. `seal` stands for all of them. A yes of the person (`model.create-consent`) belongs to one account, `revision`, model, address, price and wording of the notice. Only another of these or `model.delete-consent` ends it, and nothing brings it back.

That works because whoever gives accounts to the point `model.supplies` promises: an account and its `revision` together stand for one key for ever. A list that is empty for a moment is therefore no removal: nothing is sent then, and the yes stays.

## The door

The point `model.door` hands other modules a `ModelDoor`. It isn't an operation, so no tool can call it.

```ts
const terms = await door.terms({ model, level }, signal);
const answer = await door.open({ request, model, level, seal: terms.seal, signal, reply: message => worker.post(message) });
worker.post({ kind: "submit", route: answer.route, … });
answer.take(event, last);
await answer.close();
```

- `take` gets what the worker says about its exchanges: `send`, `read`, `used` and `abort`. The worker never names an address, an account or a key.
- Before each sending the terms are checked while the most that the request can cost is written down, and once more as the very last thing before it leaves. The key comes from `auth.key-users` at that moment. Taking back the consent or changing the account ends a running stream.
- A `send` leaves only with `last`. The door asks it for the body when it has the key and both writes are done. What it gets is a function, and `net.open` calls that function only when a place is free and nothing is left to wait for.
- The last decision is made at that moment, from the store as it is and never from a notification, which could come too late. The consent, the account with the approved key, the sealed terms and the limit for the month must still hold, not counting what this request has reserved for itself. Then the function gives the body. `null` means that something has changed just now, and the door asks `last` again, 20 times at most. If `last` or the function throws, if the body has more bytes than `event.bytes`, for which the cost was reserved, or if it is another kind of request, nothing leaves and the reservation is given back. The answer may never be longer than what was reserved for it. The door never learns what the body rests on.
- Only the kinds of request in [transport.ts](transport.ts) leave, with the parts listed there. Redirects are not followed.
- At most 64 KiB wait unread in the worker.
- A refusal is a `no` with one of the reasons in `HostRefusalReason`. It never repeats what the provider wrote.

`selection` alone decides whether this build can send to a model, from `SUPPORTED_WORKER_ROUTES`. So `model.status`, `model.list` and the door all say `unsupported-provider`, before anybody is asked for an account or a yes. Another provider needs its entry there and in `formats`.

At Google, the budget for thinking is cut to what is left of the answer, less 1,024 tokens for words. With thinking on, a limit below 1,536 tokens is refused before anything is sent.

## What was used

Each request is one row in `model.exchanges`, on this device. It is written at the dearest price and the full length with this session's `pending` mark, cleared before the body is asked for, and corrected by what the provider counted. When Orbit emits `leaving`, the door blocks new sends, lets in-flight writes finish, and settles unsent reservations to zero within the `leaving` time limit. On startup or when the module turns back on, rows still carrying another session's `pending` mark are excluded from the month's sum and swept to zero, while rows without `pending` (marked as leaving, sent, or written before this change) stay reserved until a complete count arrives. It becomes zero if the request never left or was turned away. An answer that broke off, was stopped after leaving, or came without a complete count stays at its most. The limits for the month and for one answer are sums over these rows, so a restart loses nothing. Reservations wait for each other, because two at once would both see the same rest.

## Tests

`test/modules/model/door.test.ts` runs the door with the real module `auth` and, once, with the real worker. The provider is `StandInProviders` in `test/kit/accounts.ts`: `await providers.next()` gives the waiting request, and `say`, `think`, `call`, `end` and `cut` play its answer. `serve()` opens the same provider at a local address for a walk in an isolated Obsidian.

# Module `model`

English | [简体中文](README.zh-CN.md)

Says which model answers on this device, through which account and within which limits, and is the only way by which a request reaches a model. The contracts are [model.ts](../../contracts/model.ts) and [door.ts](../../contracts/door.ts).

## Terms

Each member keeps separate model choices, payers, consents, usage records and local servers on this device (including records created under the solo identity linked when claiming a team identity here). Switching to another member hides them and prevents reading, changing or revoking them, even for a local server without a key.

`model.status` works out the terms: model, thinking level, account, address, prices and limits, with the reason if nothing can be sent. `seal` stands for all of them. A yes of the person (`model.create-consent`) belongs to one account, `revision`, model, address, price and wording of the notice. Changing any of these terms or calling `model.delete-consent` ends that permission. Changing or turning off a search model also withdraws permission for that purpose. Restoring the choice does not restore permission.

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
- A `send` leaves only with `last`. The door asks `last` for the body when it has the key and both writes are done. What it gets is a function, and `net.open` calls that function only when a place is free and nothing is left to wait for.
- The last decision is made at that moment, from the store as it is and never from a notification, which could come too late. The consent, the account with the approved key, the sealed terms and the limit for the month must still hold, not counting what this request has reserved for itself. Then the function gives the body. `null` means that something has changed just now, and the door asks `last` again, 20 times at most. If `last` or the function throws, if the body has more bytes than `event.bytes`, for which the cost was reserved, or if it is another kind of request, nothing leaves and the reservation is given back. The answer may never be longer than what was reserved for it. The door never learns what the body rests on.
- Only the kinds of request in [routes.ts](../../shared/model/routes.ts) leave, with the parts listed there. Redirects are not followed.
- At most 64 KiB wait unread in the worker.
- A refusal is a `no` with one of the reasons in `HostRefusalReason`. It never repeats what the provider wrote.

`selection` alone decides whether this build can send to a model, from the providers in [routes.ts](../../shared/model/routes.ts). So `model.status`, `model.list` and the door all say `unsupported-provider`, before anybody is asked for an account or a yes. Another provider needs its entry there, which the door and the worker both read, and one in [providers.ts](../../workers/alphaino/providers.ts), which says how Pi asks it.

For [OpenRouter](https://openrouter.ai/docs/guides/routing/provider-selection) the worker asks for one model, requires the selected host to support the request parameters and disables provider fallback. OpenRouter still chooses the first host. The notice explains this before sending. The build selects five named chat models from the pinned Pi catalogue; no automatic router or list of alternate models is sent. Checked against the routing guide on 2026-12-29.

At Google, the budget for thinking is cut to what is left of the answer, less 1,024 tokens for words. With thinking on, a limit below 1,536 tokens is refused before anything is sent.

## What was used

Each request is one row in `model.exchanges`, on this device. It is written at the dearest price and the full length with this session's `pending` mark, cleared before the body is asked for, and corrected by what the provider counted. When Orbit emits `leaving`, the door blocks new sends, lets in-flight writes finish, and settles unsent reservations to zero within the `leaving` time limit. On startup or when the module turns back on, rows still carrying another session's `pending` mark are excluded from the month's sum and swept to zero, while rows without `pending` (marked as leaving, sent, or written before this change) stay reserved until a complete count arrives. It becomes zero if the request never left or was turned away. An answer that broke off, was stopped after leaving, or came without a complete count stays at its most. The limits for the month and for one answer are sums over these rows, so a restart loses nothing. Reservations wait for each other, because two at once would both see the same rest.

Orbit does not add unknown costs to its estimate. Once the monthly estimate reaches the limit, Orbit blocks all hosted models, including those without a known price. A server of your own is exempt.

## Own model servers and search models

On a computer, a person can add a model server of his own (`model.servers`, `model.create-server`, `model.update-server`, `model.delete-server`, `model.check-server`), such as Ollama, LM Studio, vLLM or llama.cpp. Addresses on this computer or a private network may use `http`; an address on the internet must use `https` ([address.ts](address.ts)). A server without a key uses a keyless account of its own (`method: "none"`); a keyed server binds its key to its own address in `auth`. Own servers appear in `auth.list-ways` through `auth.other-ways`. Because Orbit knows no price for them, the monthly cost limit does not cover them, and the consent notice says so.

`model.check-server` requires a direct press by the person. It asks only for `/models`; previews and agent calls cannot contact the server. Only the module can save the result with `model.record-server-check`, and it discards a stale result if the server has changed. Before reading a key, Orbit checks the caller, device and ownership of the server record. For every send the host asks `model.status` for the current permission and checks the model, account, purpose and exact destination. Changing the server or key invalidates prior permission even if the address is restored. Withdrawal stops open streams. A cancelled check leaves the previous result intact. A keyless server does not unlock other network requests.

For `work: "vectors"`, [local.ts](local.ts) offers EmbeddingGemma 2 by default on a computer: with llama.cpp (`llama-server`, else `llama-embedding`) or, where there is none, with the official build of [llama-builds.ts](../../platform/desktop/llama-builds.ts) fetched with the model (pinned address and SHA-256, MIT, never updated). `model.local-info` reports `storageBlocked` if the cache cannot be used safely, and `usedByOthers` while another member on this device still uses the model. It removes only abandoned Orbit download files, never a live transfer. Stop waits for partial-file cleanup before a retry. A missing file or a failed local runtime pauses indexing without counting the passages as ready. `model.manage-local` needs a fresh press to check [ggml-org’s GGUF metadata](https://huggingface.co/ggml-org/embeddinggemma-2-GGUF), a second press bound to that revision, size and SHA-256 to install, or confirmation to remove. Removing clears only the remover's choice while another member still uses the model; the file is deleted with the last one, and the removal action says which of the two happens before it is pressed. Orbit accepts only the text Q8 file under [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0): the revision `6ea3e3a309d12a4779cfda98b8c19800d2d5da71`, byte size and SHA-256 of `embeddinggemma-2-Q8_0.gguf` are pinned in [gemma.ts](../../platform/desktop/gemma.ts), and metadata that names another revision, size or hash is refused. It checks available space, verifies the staged file against that pinned hash, tests two synthetic passages and publishes it outside the vault. A fetched build is unpacked into a staging folder only after its archive SHA-256 passes, marked `.orbit-checked` and swapped over any older folder of the same name; folders without that marker are never run. Weights are not bundled. Local inference passes the same search prompts and source checks through `model.vectors` without an account or network request; a ranking model is used only when the member has chosen and agreed to one after the switch to the local model. The server listens on `127.0.0.1` on the port `0` chosen by the child (read from its own `srv  server_on_li: listening on` line on stderr, with a 60 s startup limit), takes its key from `LLAMA_API_KEY`, and stops when local search is turned off, another model is chosen, the model is removed or Orbit closes; removing the local model deletes the fetched build too. Its pid, start time, working folder, process group and owner are recorded outside the vault; if Obsidian is killed, the next start of Orbit's desktop process service ends the orphaned server only when that owner is dead and all recorded facts still match.

On a computer, search has two independent choices: [embeddings](vectors.ts) for matching by meaning and [ranking](rank.ts) for ordering results. Neither sends content until you select a model and approve its use for a particular account and purpose. Switching the paying account stops a running search. You can use a server of your own (`/embeddings`, `/rerank` or `/systemone`), or connect a Google API account and select Gemini Embedding 2 or Gemini Decision 1. Google receives eligible passages and queries for embeddings, or the query and up to 20 candidate excerpts for ranking. On the free tier Google may use inputs to improve its products. Orbit does not send private or excluded passages for remote search.

Both paths use the [model service](once.ts), which rechecks permission and the caller's `leaves()` condition before dispatch. Google requests reserve the estimated input cost against the monthly limit. Reported usage is counted at [standard text rates](https://ai.google.dev/gemini-api/docs/pricing) checked on 2026-12-29; this is an estimate, not a bill.

## The page Agents

The part `model.accounts` ([page.ts](page.ts)) writes the top of that page from five answers: `model.status`, `model.list`, `model.list-accounts`, `model.list-usage` and `auth.list-accounts`. It begins with the state: whether the agents can answer, or the one thing that keeps them from it, with its ways out. Below it stands a row for the model, the thinking level, the account that pays, the recipient and the use of this month, each with its explanation, and then the accounts. After the account in use is removed, the others at that provider are offered by name and none is chosen.

On a computer the page lists the current person’s servers after the accounts. The `model.server` dialog saves an address or confirms removal. Only **Check** runs `model.check-server`. A server without a key can supply the model chooser even without a hosted account. The account picker identifies a server that needs a key by provider ID and shows its address from `auth.other-ways`.

The dialogs are `model.pick`, `model.terms` and `model.month` ([dialogs.ts](dialogs.ts)). `model.terms` first asks for the plan of `model.create-consent` (a dry run) and passes on its `seal` with the press. A yes keeps what was read. When something of it changes, `model.status` says which part, and the dialog shows the earlier text below the new one.

Connecting, choosing and agreeing are one way ([next.ts](next.ts)): after `auth.connected` the models open, with the usual one of the person's own provider marked, and after the choice the terms. Whoever finds that an answer can't come yet sends the signal `model.setting-up`, and the question that is missing opens there. Where only one account could pay, choosing the model chooses it too, but only while its terms are still to be read, because they name it before anything is sent.

`model.list-usage` counts by model and account. A request without a complete count stands there at its highest estimate (`atMost`). If the provider turned the newest question of an account away with 402 or 429, `model.list-accounts` says `usedUp` until another one is sent. Neither the page nor the check of a key can see how much credit is left.

An agent can choose a model or stop sending with an account. `model.choose` returns `back`, the input to restore the previous choice, including no choice. Only the person can choose the payer or agree to send. Withdrawing permission leaves no Undo that an agent can use to restore it; agreeing again requires the person to see the terms.

Phones and tablets support keyword search but not search models. For answers, use the same page to connect an [API key](../auth/README.md), choose the model and payer, read the destination and agree. The monthly estimate and limit apply to this device. The answer length is a personal setting. The worker uses the web, not an external program. Signing in through another program requires a computer. The new hosted routes have been exercised with synthetic streams only. Those tests do not establish live account access, service availability or WebView CORS support.

## Tests

`test/modules/model/page.test.ts` reads the page's lines on the real modules `auth` and `model`. `page.app.check.ts` walks the page in an isolated Obsidian, in parts: `first`, `own`, `trouble`, `looks-en`, `looks-zh` and `phone`.


`test/modules/model/door.test.ts` runs the door with the real module `auth` and, once, with the real worker. The provider is `StandInProviders` in `test/kit/accounts.ts`: `await providers.next()` gives the waiting request, and `say`, `think`, `call`, `end` and `cut` play its answer. `serve()` opens the same provider at a local address for a walk in an isolated Obsidian.

`test/modules/model/own-server.test.ts` and `test/modules/model/search-asks.test.ts` test own servers, chat streaming, consent per work, key binding, vector makers and rankers against `StandInServer` in `test/kit/model-server.ts`. `test/modules/search/meaning.test.ts`, `rank.test.ts` and `meaning.app.check.ts` exercise finding by meaning and reranking end to end.

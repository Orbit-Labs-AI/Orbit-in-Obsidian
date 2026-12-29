# Module `auth`

English | [简体中文](README.zh-CN.md)

Keeps the model accounts of this device. The [contract](../../contracts/auth.ts) declares them. Today there is one way in, an API key at Anthropic, OpenAI or Google. Subscriptions are listed as not open, each with its reason.

## What it does

- An account is a record on this device: provider, name, state, the number of its present key, and when the provider last answered. It never holds the key, a part of it or anything worked out from it.
- The key lies in the keychain, through the service `secrets`. Other plugins of the same vault can read Obsidian's keychain, so don't promise that only Orbit can. On a phone or tablet enter a separate key on the device itself. Keys do not sync. For Anthropic the key guard adds the required direct-browser header on phones and tablets, for both the key check and messages, never at the worker’s request. Without secure storage even a previously connected account cannot send requests.
- An account is `ready` only after its provider has said so. The check asks for the list of models, which costs nothing, and waits at most 20 seconds. Without a clear answer a new key stays `unchecked` with the reason, and a key that worked keeps its last answer.
- Another key raises `revision` before it is stored, so every yes for the old one ends even if storing fails. The new number is at least the time in milliseconds, so an account and its `revision` never stand for a second key, even where an old plan or an older store brings the account back.
- A key that was exchanged in the keychain itself, or belongs to an earlier time or another account, is not used. The account then asks for its key again.
- A removed account is out of use at once. Its row goes once the keychain has let go of the key. Until then the row says so, and the next press or start tries again.
- Which account pays is `model.choose-account`. This module never chooses one.

## Using a program’s own sign-in

`auth.list-ways` shows API keys, your own servers, installed programs and blocked sign-ins separately. Only the [agent module](../agent/README.md) reports program status. Listing starts nothing. **Check** checks the installation on this computer, not whether you are signed in. **Choose** shows where your question will go and whose account pays. After you agree, name the program when asking. A phone or tablet does not run it.

Orbit never imports the program’s sign-in or switches to a paid API key if the program fails. If the program reports that you are signed out, sign in there before asking again. A program without a supported way to answer has no action.

## Entering a key

A key is never the input of an operation. The window hands it to the point `auth.key-entry`:

```ts
const { account, state, blocked } = await entry.connect({ provider, label, key }, { caller: stay, press: screen.pressed(event) });
```

A rejected call has made nothing. Any answer means that the account exists, and `blocked` says what is wrong with it. `replace({ account, key }, …)` gives an account another key. Each call needs a press of its own. Empty the field when another provider is chosen. A key that plainly belongs to another provider is refused before anything is sent.

[dialogs.ts](dialogs.ts) holds the only windows that take a key: `auth.connect` and `auth.new-key`. The key stands in one field of the open dialog. It is emptied after every answer except `not-kept`, when another provider is chosen, and when the dialog closes. The dialog shows only sentences of Orbit's own and reports an unknown error without its text. `auth.rename` and `auth.remove` never see a key.

The check after a new key runs for the person who entered it. It goes on when the dialog is closed meanwhile.

## Sending with a key

Only the module `model` is given `Keys`, through its contribution to `auth.key-users`. `use({ account, revision, address }, send, signal)` calls `send` with the headers that sign in. It refuses when the account, its key or its state has changed, and when the address isn't on the provider's own host. The signal that `send` gets ends as soon as the account changes, so read the whole answer inside `send`.

## Tests

```sh
node --test Obsidian/orbit/test/modules/auth/auth.test.ts
node Obsidian/orbit/test/modules/auth/keychain.app.check.ts
```

The second needs Obsidian Desktop. In an isolated vault and with a stand-in for the keychain of the system, it connects, restarts, looks for the key on the disk and removes the account.

[`test/kit/accounts.ts`](../../../test/kit/accounts.ts) stands in for the three providers, with sample keys: inside a test as the answer of `createFakeNet`, or as a server on this machine (`serve`) to which an isolated Obsidian is led with `routeToStandIn`. No test reaches a provider.

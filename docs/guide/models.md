# Choose models and limit the cost

English | [简体中文](models.zh-CN.md)

Orbit works with your notes before any model is connected. When you want AlphainO to answer questions, choose a provider account, a model, and how much this device may spend. Open **Find in settings** from the command palette and go to **Agents** to find **Model and accounts** at the top.

## Connect an account

Use this section when adding a model account for the first time or replacing a key.

Press **Connect an account**, choose a **Provider**, enter an **Account name**, paste your **API key**, and press **Connect**. You can add several accounts at one provider and choose which one pays. Only the person who added an account or local model server can use it on this device. Never paste a sign-in code, token or subscription login into a key field.

On a computer, press **Add** beside **Your own model server**. Enter the server address, turn on **Requires an API key** if needed, and press **Save**. Saving contacts no server. If the server needs a key, use **Connect an account** and check the address under the provider name before entering the key. Otherwise you can skip connecting an account. Press **Check** on the server row to list its models, then **Choose a model**. Use **Edit** to change the address or **Remove** to forget it on this device. Remove any associated account first.

Orbit stores the key in this device's keychain, never in the vault, and never syncs it. The key goes only to its own provider. Right after saving, Orbit checks it by asking the provider to list models, which costs nothing but cannot show remaining credit. On a phone or tablet, Anthropic requests also send the required direct-browser header. Until the provider accepts the key, the row stays **Not checked yet**, **No key in the keychain**, or **The provider refuses this key** with the reason beside it; press **Check again** to retry, **Rename** and **Save** to rename the account, or **Enter another key** and **Save and check** to replace it. When you replace a key, Orbit stops using the old one and asks for permission again before sending content with the new one.

To use a Pi subscription on a computer, install Pi 1.12 or later, open Other agent programs, press Check again, and under Add a Pi subscription choose ChatGPT (Codex), GitHub Copilot or Google AI Ultra. Run the command shown for your profile in a terminal, sign in with Pi, then press Check sign-in in Orbit. Read the notice and press Connect. You can now choose a model of this subscription when asking `@Pi`, and for AlphainO under **Choose a model**, where these models form a group of their own, marked “Included in your plan”. AlphainO uses the subscription only for your own questions on this computer, and they don't count towards the monthly limit. The sign-in stays with Pi; no token is handed over.

Each profile uses its own Pi directory outside the vault, separate from your usual Pi settings. You can add a second profile at the same provider. Select and check switches profiles and requires a new agreement. To sign out, run the logout command shown for that profile and check again. Disconnect stops Orbit from using Pi without signing you out. A missing sign-in never triggers a switch to an API key.

## Choose model and thinking level

Set the model this device uses for answers, and how long it thinks before replying.

Press **Choose a model** on **Agents** (or the model name in the summary sentence). Search by name or ID, select a model, and press the Use button (**Use this model** until one is chosen). Models that only lack an account can still be selected; models that cannot be used show the reason beside them. An agent can change the model choice and return the previous value for undo, but only you can choose the paying account or give permission to send content.

If the model offers more than one **Thinking level**, pick one in that window or directly in the summary sentence on **Agents**. Higher levels think longer and write more tokens, which cost more. A level the model does not offer is never silently replaced.

To cap how long one reply gets (including thinking), open **Run limits** under **Agents** and set **Maximum tokens per answer** (16,000 tokens by default; `0` lets the model decide). If the chosen model cannot enforce that cap, nothing is sent until you choose `0` or a supported cap.

Under **Model and accounts**, choose **Check the local search model** on the **Search by meaning: EmbeddingGemma 2 (local)** row. **Check size on Hugging Face** retrieves only the model details. If the computer has no llama.cpp, Orbit downloads the official build llama.cpp b13805 (MIT) with the model, checks its SHA-256, keeps it outside the vault and never updates it; a computer with no build for its system is told that the local model cannot run. Review Google’s Apache 2.0 licence, the Q8 file size and free space, then press the button showing the download size to accept the licence and start the download. Orbit reserves another 512 MiB. **Stop** discards the partial file. Check storage on the same row. The removal button beside it shows how much space deleting the local model will free. If another person on this device still uses the model, that button instead says it will only clear your choice and keep the file; the file goes with the last one. If the cache points into your vault or uses a symbolic link, Orbit leaves it alone. Search uses words on phones and tablets, or while the model is unavailable. It never switches to a server by itself.

Search models require a computer. Connect a Google API account or a server of your own to choose a model for semantic search and another for result ranking. A ranking model can also be chosen beside the local model: the titles and excerpts of the local finds then go to it, and an agreement from before you switched to the local model does not count. Review each use separately. Google receives eligible passages and queries for semantic search, or your query and up to 20 excerpts for ranking. On its free tier Google may use this content to improve its products. Switching the paying account stops a pending search. **Turn off** withdraws permission for that use alone. Choosing the model again requires your approval.

## Know what leaves this device

Review what leaves your notes before any question is sent.

On a computer, you can use a configured local server without a cloud subscription or API key if the server accepts requests without a key. Only you can check its model list. That check sends no notes and does not give permission to send content. Choose a model and agree separately for each use, such as answering questions or searching.

Press **Read and decide** on **Agents** to open **Who receives what you ask**. It names the provider, model, address, paying account, price per million tokens (or notes when the price is unknown), and your limits. For Google, it also notes that on the free tier Google may use sent content to improve its products, because Orbit cannot tell which tier your key uses. Press **Agree** to allow sending.

Any change to the address, model, account, key, price, or notice wording ends the old permission and asks again, showing **What you read last time**. Open the provider link in the summary sentence and press **Stop sending** to withdraw permission at any time; an agent can withdraw permission, too, while only you can grant it again.

## Limit the cost

Keep spending on this device predictable with an estimate and an explicit paying account.

Under **Answers and spending** on **Agents**, set **Monthly cost limit (estimated)** (20 US dollars by default; `0` removes the limit). Before a request leaves, Orbit reserves the most it can cost from published prices; a request that could go past the limit is not sent. A question stopped after sending, or without a complete count, stays at its highest estimate. These figures are estimates for this device, separate from the provider's bill.

If a provider’s price is unknown, Orbit leaves that cost out of the estimate. Reaching your limit still stops requests to that model. The limit does not apply to a server of your own.

When you have several accounts at one provider, press Pay with on the row you want (or pick it from the summary sentence when there are up to six). Another account never steps in by itself. Once this device has used tokens, click the cost on the **This month’s usage** row. The dialog shows estimated cost, token counts and how many requests used the highest estimate, grouped by model and account.

## When a model can't be used

Before anything leaves, the top of **Model and accounts** explains what stops AlphainO from answering in one sentence, with its way out beside it: **Connect an account**, **Check again**, **Enter another key**, **Read and decide**, **Change limit**, **Choose a model**, or Pay with.

## Remove an account and its key

Remove an account when you no longer want this device to keep its key.

Press **Remove** on the account row, read the warning, and confirm with the Remove button naming that account. The account stops immediately, ongoing requests stop, and the key is deleted from this device's keychain. No other account steps in by itself. If the keychain refuses to delete the key, the row stays **Being removed** and offers **Try removing again** until it is gone. An agent can finish removal only after the key is gone. The key remains valid at the provider, so delete it on the provider's website if you no longer need it.

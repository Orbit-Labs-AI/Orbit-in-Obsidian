# Choose models and limit the cost

English | [简体中文](models.zh-CN.md)

You can work on notes without a model. To get answers from AlphainO, run **Find in settings**, open **Agents** and go to **Model and accounts**. Connect an account, choose a model and check what will be sent and who pays.

## Connect an account

For an API account, choose **Connect an account**, select a **Provider**, enter your **API key** and press **Connect**. Never put a sign-in code, token or subscription login in this field. Only the person who added the account or model server can use it on this device.

Orbit stores the key in Obsidian Secret Storage on this device, outside the vault. It doesn’t sync the key and sends it only to its provider. To check it, Orbit requests a model list or, for OpenRouter, the current key’s record. This doesn’t request a paid answer or verify your balance. On mobile, Anthropic requests include the required direct-browser header.

- If you see **Not checked yet**, **No key in the keychain** or **The provider refuses this key**, read the reason and press **Check again**.
- To change the generated name, choose **Rename**, edit **Account name** and press **Save**.
- Choose **Enter another key**, then **Save and check** to replace a key. Orbit stops using the old key and asks again before sending content with the new one.

On a computer, press **Add** beside **Your own model server**. Enter the server address, turn on **Requires an API key** if needed, and press **Save**. Saving contacts no server. If the server needs a key, use **Connect an account** and check the address under the provider name before entering the key. Otherwise you can skip connecting an account. Press **Check** on the server row to list its models, then **Choose a model**. Use **Edit** to change the address or **Remove** to forget it on this device. Remove any associated account first.

For a Pi subscription, use a computer with Pi installed. Orbit has been tested with Pi 1.12.

1. In Other agent programs, press Check again. Under Add a Pi subscription, choose ChatGPT (Codex), GitHub Copilot or Google AI Ultra.
2. Run the command shown for that profile in a terminal and sign in with Pi. In Orbit, press Check sign-in, read the notice and press Connect. Pi keeps the sign-in. Don’t paste it into Orbit.
3. Choose a subscription model when asking `@Pi`, or look for “Included in your plan” under **Choose a model** for AlphainO. AlphainO uses it only for your own direct questions on this computer, not automations or Swarm subtasks. Usage counts against your plan, outside Orbit’s monthly estimate.

Each profile uses a separate Pi folder outside the vault, independent of your usual Pi settings. You can add several at the same provider. To switch profiles, choose “Select and check” and confirm again. To sign out, run the profile’s logout command and check again. “Disconnect” stops use without signing out. A missing sign-in never triggers a switch to an API key.

## Choose model and thinking level

Select **Choose a model** or the **Model** row. Search by name or ID, select a model and press the button showing its name. You can choose a model before adding its account. Other restrictions appear beside the model. An agent can change the choice and return the previous value for undo. Only you can choose the payer or allow content to be sent.

If the model offers several options, set **Thinking level** in the picker or on its own row. Higher levels may take longer and use more tokens, costing more on a metered account. Orbit won’t silently substitute an unsupported level.

Under **Run limits**, **Maximum tokens per answer** includes thinking. The default is 16,000. Set `0` to let the model decide. If the model can’t enforce your limit, Orbit waits for you to choose `0` or a supported limit before sending.

For [search](find.md), models require a computer. Phones and tablets search by words. If the local model is unavailable, Orbit uses words and never switches to a server on its own.

1. Under **Model and accounts**, find **Search by meaning: EmbeddingGemma 2 (local)** and press **Check the local search model**. **Check size on Hugging Face** retrieves only model details.
2. Check Google’s Apache 2.0 license, the Q8 file size and free space. Orbit reserves another 512 MiB. Press the button showing the download size to accept and download. **Stop** discards the partial file.
3. If llama.cpp is missing, Orbit downloads the official b13805 build (MIT), checks its SHA-256 and keeps it outside the vault without automatic updates. If there’s no build for your system, Orbit explains why local search can’t run.

The same row shows storage and how much removal would free. If others still use the model on this device, removal clears only your choice. The last user removes the file. Orbit leaves caches inside the vault or behind symbolic links alone.

For remote search or ranking, choose a Google API account or your own server and approve each use separately. Search sends eligible passages and queries. Ranking sends the query and up to 20 result titles and excerpts, even for local results. After switching to local search, approve ranking again. Changing the paying account stops a pending search. **Turn off** revokes just that use. Choosing it again requires approval.

## Know what leaves this device

Checking a key or sign-in doesn’t authorize sending notes. On a computer, only you can check your own server’s model list. That check sends no notes. A server that accepts requests without a key needs no API account or subscription. It may still charge, run elsewhere or forward data to the cloud. HTTP sends unencrypted data.

Press **Read and decide** to open **Who receives what you ask**. Check what goes to the provider, the address, model, account, limits and price per million tokens or unknown price. Press **Agree** to allow sending.

- Orbit warns that Google may use free-tier content to improve its products. Orbit can’t tell which tier your key uses.
- OpenRouter chooses the provider that receives your content. Orbit disables fallback to another provider.
- MiniMax M Plan may use plan allowance and credits. Orbit estimates at pay-as-you-go rates.

Permission must match the account, key, purpose, model, address, price and current notice. If no approval matches, Orbit asks again and shows **What you read last time** when available. Open the provider on the **Who receives what you ask** row and press **Stop sending** to revoke that account’s permission for this use. An agent can revoke permission, but only you can grant it.

## Limit the cost

In **Answers and spending**, set **Monthly cost limit (estimated)**. The default is 20 US dollars per device. Set `0` to remove the limit. With several accounts at one provider, choose **Account that pays**. Another account won’t take over automatically.

Before sending, Orbit reserves the highest estimate from published prices. If that would exceed your limit, the request stops. Requests stopped after sending or missing a complete usage count stay at the highest estimate. Unknown prices aren’t included, but reaching the limit still blocks requests to those models. Your own server is outside this limit.

Once this device has used tokens, click the cost on the **This month’s usage** row. The dialog shows estimated cost, token counts and how many requests used the highest estimate, grouped by model and account. For actual charges check your provider’s bill.

## When a model can't be used

Check the reason at the top of **Model and accounts**. Where available, use the suggested action to connect, recheck or replace a key, approve sending, change the payer, **Change limit** or **Choose a model**.

## Remove an account and its key

Press **Remove**, read the warning and confirm the account by name. Orbit disables it, stops its requests and clears the stored key. If the row stays **Being removed**, press **Try removing again**. An agent can finish removal only after the key is gone. The key remains valid at the provider. Revoke it there if you no longer need it.

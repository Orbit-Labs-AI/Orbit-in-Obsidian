# Remote requests

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

[Delivery](../../contracts/delivery.ts) uses the existing vault carrier. In a comment, [the @ list](../mention/README.md) records the chosen device and key in `ask.wish.at`. The shown terms cover both. No other device takes over if the one named in the request is asleep. Device keys belong to one vault. Each device must first recognize the other in [Identity](../../contracts/identity.ts). In a solo workspace both devices must be yours.

- Preview `delivery.send({ ask, until, to: { device, key } })` and pass the plan with a person's press. Only an exact shared comment can leave. The signed request names it by key and digest, without words from the comment or note. The recipient reconstructs the question from the shared records.
- On the receiving device, `delivery.allow({ key, agent, allow })` decides whether this trusted device may ask the agent to answer shared comments. Pass `allow: null` to clear the device rule, or add `request` with a boolean decision to decide just once. Without a decision the request waits until the latest start. A refusal, a withdrawal or a lost permission prevents the run or ends it. [The local runner](../agent/README.md) writes the reply under the original comment as the owner's agent.
- `delivery.status({ request })` returns the device and time of each event and the reason for a refusal. A sent request with no receipt is `unheard`. The sender or another verified device of that person can call `delivery.stop({ request, to: { device, key } })` until a start or a final receipt is known. A stop is a request, not proof that nothing ran.

If the agent is busy, eligible requests wait in order of sending. A real account limit ends the request. An unconfirmed device leaves a local notice under the comment with a link to review that device. Advanced settings for Agents count broken signatures without naming an unverified sender. Neither case sends a receipt. Only the receiving device sees the reason in `delivery.status` as `aside` for an identifiable request.

The line below the shared comment shows the last receipt and its time. An answered receipt requires the actual reply by that run in the original thread. The sender can choose **Withdraw**. The owner sees the person and device and can choose **Always allow this device**, **Allow once**, **Decline** or **Always decline this device**. Stopping a run is distinct from the sender withdrawing it. Choose **Stop allowing this device** to be asked again next time. A standing refusal instead declines new requests automatically until you choose **Allow this device again**. Neither action restarts a finished request. A one-time approval can be withdrawn before work starts.

The device keeps its decisions and the messages it verified or authorized. The vault carries only signed lines. An interrupted run is not started again. [Tests](../../../test/modules/delivery/reach.test.ts) copy synthetic records between separate kernels; the worker and model account checks use a simulated provider and key store.

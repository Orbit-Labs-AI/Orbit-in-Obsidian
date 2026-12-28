# Module `agent`

English | [简体中文](README.zh-CN.md)

Hands one request that a person has confirmed to the built-in agent on this device and says truly how far it came. The [contract](../../contracts/agent.ts) holds the terms, the states and the three seams below. Other people's agents, other devices and changes to anything but the answer are not part of it.

## What holds

- A dry run of `agent.create-request` shows the terms: model, level, account, destination, and the versions of what will be read. The seal of that plan covers all of them, the words, the passage and the expiry. If one changes, the request is refused and nothing starts.
- Only a click of the person in the window sends, and one click sends one request. An agent, a paste, a restored draft or an automatic step can't.
- The key of the request decides on repeats. A request that is here already starts nothing again, and a stop that comes first keeps its request from ever beginning.
- One request is worked on at a time. The next one is refused, not queued.
- After a restart nothing goes on by itself, and a seal of before is worth nothing. An open request ends as `interrupted`, or as `unclear` if the answer was being written.
- The records stay on this device. The words go as soon as the request is over; its state, terms and place remain.

## For the box with Send

`requestsBy(stay, press)` gives the port `Requests` of `mention`. `press` returns the gesture of the click, `screen.pressed(event)`.

## For the page of an item

`requestsOn(stay, key, show)` gives the requests about an item or a note, each with its state, the reason if it ended without an answer, and the place of the answer. The words for both are in `states` and `reasons`. An open request counts only while the module that works on it runs.

## For the program that does the work

Give one item to the point `agent.drivers` with `agent: "alphaino"`. Without exactly one, the agent is unavailable.

1. `terms(request)` reads what is known on this device and calls no provider. It is asked for the offer and again at the click. `cannot("limit")` and the like refuse in words.
2. `run(handoff)` works until `handoff.signal` ends and answers with `null` or the reason why there is no answer. A run ends after 15 minutes.
3. `handoff.publish(write)` is the only way to an answer, once for each run. `write` is called when the store has noted that the answer is being written, so a stop before that prevents it and a later one is refused. `write` ends when its outcome is certain, or refuses with `uncertain`.

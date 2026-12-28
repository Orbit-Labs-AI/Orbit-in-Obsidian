# Writing an Orbit module

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> An agent wrote this guide. It awaits human review. Offline devices can still withdraw both rival edits, hide a record with two partial deletions or record the same request twice. Do not rely on a final approval in these cases.

Import [the public API](index.ts), not another module’s implementation. The [reading list and review examples](../../test/kernel/declarations.test.ts) run without Obsidian. Each declares its records, operations, settings, events and contributions as data. Only the first use loads the implementation. Put dependencies in `needs` and release resources with `context.defer`. Dependants stop before their providers.

## When a person acts

A button and an agent call the same operation. Ask `caller.may(operation, input)` before offering it. The gate checks again before fetching anything and against the actual changes. Declare the fields and values an operation can write with `writes`; a human-only action requires a single-use gesture from the host. A note may name a writing operation only if it sets `inNotes`.

Give a write a bilingual `says` sentence. A dry run returns a plan and its seal. Pass the seal back as `plan` to refuse a different result, and the record’s `$.revision` as `expect` to refuse a stale edit. The decision runs without waiting. Fetch beforehand with `looking`, or call a declared operation inside the decision with `tx.do`. All changes form one act, visible only once saved. Undo removes only the original contribution; it names fields changed since. Resolve a conflict against the revision that showed the alternatives.

Reuse a request key for the same work. `caller.became` looks up the result for that person and agent without repeating it. Rights are checked before disclosing a saved answer. A keyed external action keeps its answer on the originating device. If it was interrupted after it began, an `uncertain` reply means to check the destination before trying again.

## When something changes

Use `live` for readable rows and their differences. A view’s watches end with the view or module. Settings are available before the first picture: a device choice takes precedence over the person’s choice, then the team’s, then the default. Removing one choice reveals the next.

Declare a follower for work that must survive a restart. A follower can run again after a crash: use the supplied caller for writes and the event’s key for external effects. A local rule runs at the origin; a rule on every device acts for that device’s person. Use a signal only for listeners present now. Pass the callback’s caller to `emit` across asynchronous work. Never keep a caller after its turn.

Schedule work with `context.work`. Jobs sharing keys take turns; pass the parent’s signal when awaiting a nested job. Yield with `breathe` in long loops. Startup has 10 seconds, callbacks 60 seconds and shutdown 3 seconds. Automatic calls stop after eight steps. A failed follower gets at most five attempts. Errors identify the failing callback, not its neighbours.

See the [store format](store/README.md) for persistence and recovery. If an earlier act has not arrived, the last coherent record stays visible with a warning. A permanently missing predecessor cannot yet be waived.

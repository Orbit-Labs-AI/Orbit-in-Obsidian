# Touch checks in Obsidian

English | [简体中文](README.zh-CN.md)

Run one check or one part from the repository root as `node Obsidian/orbit/test/<module>/<name>.app.check.ts [part] [folder for pictures]`: the scenario first, then the folder for pictures, which may also come from `ORBIT_APP_PICTURES`. An unknown scenario ends the check with the list of parts in its `appParts`. A round (`npm run test:apps`) starts each declared part as `node FILE PART` and a check without `appParts` once without a part. Only `appCheckArgs` in `test/kit/app-parts.ts` reads `process.argv` for a check. Every check that starts Obsidian Desktop uses a fresh profile and a synthetic vault; run checks by hand one at a time.

```sh
node Obsidian/orbit/test/e2e/touch.app.check.ts phone
node Obsidian/orbit/test/e2e/touch.app.check.ts tablet
node Obsidian/orbit/test/e2e/touch.app.check.ts split
node Obsidian/orbit/test/modules/editor/kill.app.check.ts phone
node Obsidian/orbit/test/modules/editor/kill.app.check.ts tablet
```

The phone starts at 390 by 844, the tablet at 820 by 1180. Both turn with a task open. The split view narrows the tablet to 507 px. The [kill checks](../modules/editor/kill.app.check.ts) type two edits, 40 ms apart, into every field that keeps a draft, crash the renderer 0, 50 and 300 ms after the last one (the tablet leaves out 50 ms) and reopen the field. They also cover words still being composed, words the disk refused, and two edits in the same moment. Of those the second may be missing, because each write waits for the answer to the last.

These checks emulate touch and Obsidian’s reported insets. They cannot prove what a real on-screen keyboard covers, what survives when iOS ends the app, or how fast a device feels.

## Android emulator

Use an isolated Android SDK and a disposable AOSP API 35 ARM64 userdebug device. Under the folder below, put the SDK with Emulator and Platform Tools in `sdk/`, the AVD named `orbit-api35` in `avd/`, and the official APK in `apk/Obsidian-1.16.2.apk`. Keep all three outside Git. Use gesture navigation, an English system keyboard and a phone display of 1080 by 2340 at 440 dpi. Leave ports 5039, 5564 and 5565 free.

```sh
export ORBIT_ANDROID_ROOT="$HOME/orbit-android"
npm run test:apps -- --on android --json "$ORBIT_ANDROID_ROOT/run.json"
```

One emulator boot per attempt runs the phone steps, not the desktop, split or tablet checks. The test uses a synthetic vault, the system keyboard, rotation, Android Back, the share sheet without sending, and two process kills. It clears app data and WebView storage only on the disposable emulator. Read `run.json`, `logs/` and `pictures/` together. Reserve 5632 MiB and allow 300 seconds per attempt, plus a retry on failure.

## Add a module

1. Export a `TouchStep` in `test/modules/<module>/touch.ts`. Start from the [settings example](../modules/config/touch.ts). Use the public command to enter the page and a tap to perform the action.
2. Import the step in [touch.app.check.ts](touch.app.check.ts) and add it to the relevant steps. Leave the page ready for the next module. Declare every scenario the check accepts in a literal `appParts` array and read its command line only through `appCheckArgs(appParts)` from `test/kit/app-parts.ts` (scenario first, then the optional folder for pictures, which `ORBIT_APP_PICTURES` can supply). The literal `appParts` array lets `npm run test:apps -- --at-once 1` discover each part separately.
3. Check an effect that was absent before the tap. The predicate runs inside Obsidian: pass values as arguments rather than capturing local variables.

[Touch](touch.ts) extends [Hand](hand.ts). Use `tap`, `longPress`, `swipe(selector, dx, dy)` and `turn()` for gestures. `write` taps the field and reports a 336 px keyboard until `keyboard(0)`. Use `visible` on content and `target` on the actual hit area, such as a label rather than the input inside it. They check the screen edges, keyboard and overlapping elements. `target` also checks 44 px on both axes; `action` adds a tap and verifies the result. Layout problems are reported together at the end. Set `ORBIT_APP_PICTURES` to keep screenshots.

For a new field that keeps a draft, add its place to [the kill checks](../modules/editor/kill.app.check.ts): how to open it and where its words stand.

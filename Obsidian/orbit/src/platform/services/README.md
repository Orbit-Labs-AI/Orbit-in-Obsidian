# Host services for modules

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

The service tokens and their types are declared in [`src/contracts/services.ts`](../../contracts/services.ts); `files`, `filesChanged` and `leaving` come from the kernel. A module names each service it needs in the `uses` of an operation and then gets it through `context.use(service)`; `context.has(service)` says whether it is there. Except for `files`, a service that the module does not name in any `uses` is refused with `off`. The handle lives as long as whoever asked for it: the module, or with `context.use(service, turn)` that one operation. Switching the module off ends the requests, processes, workers and prints it started; a kept handle then answers `off`, also inside a contribution that another module holds. The kernel does this for the real services and for the replacements in the test kit alike. Modules subscribe to host signals (`filesChanged`, `surroundingsChanged`, `leaving`) through `context.hear(signal, handler)` or `stay.on(signal, handler)`. Every Node or Electron dependency lives under [`src/platform/desktop/`](../desktop/) and is loaded only on desktop through a literal dynamic `import()`.

## Availability and missing messages

| Service | Desktop | Phone | What a person reads when it is missing (English / 简体中文) |
| --- | --- | --- | --- |
| `files` | Yes (Obsidian vault + memory index) | Yes (Obsidian vault + memory index) | Vault files are not available on this device. / 当前设备无法访问笔记库文件。 |
| `surroundings` | Yes (all windows, theme, font size, time zone, reduced motion, network, carrier) | Yes (window, theme, font size, time zone, reduced motion, network, carrier) | Window surroundings are not available on this device. / 当前设备无法读取窗口环境信息。 |
| `net` | Yes (Node HTTP/HTTPS streaming, global limits, off switch) | Only cancellable `fetch` streams permitted by the WebView and the server’s cross-origin policy | Network access is not available on this device. / 此设备当前无法访问网络。 |
| `secrets` | Yes (Obsidian `secretStorage` / OS keychain) | Yes (Obsidian `secretStorage` / device keychain) | Secure key storage is not available on this device. / 此设备不支持安全密钥存储。 |
| `processes` | Yes (counted, bounded, process-group reaped on abort/unload) | No | Running external programs is only available on desktop. / 仅桌面端支持运行外部程序。 |
| `workers` | Yes (Blob module worker from `main.js`, cap 4) | Yes (Blob module worker from `main.js`, cap 2) | Background workers are not available on this device. / 此设备不支持后台工作线程。 |
| `clipboard` | Yes (Electron clipboard + Web Clipboard fallback) | Yes (Web Clipboard when supported by WebView) | Clipboard access is not available on this device. / 此设备不支持写入剪贴板。 |
| `saveAs` | Yes (Electron save dialog via `borrowed`, atomic write) | Only when the WebView exposes a save file picker; otherwise absent | Saving a file to another folder is not available on this device. / 此设备不支持将文件另存到其他位置。 |
| `printing` | Yes (hidden Electron PDF render, desktop only) | No | PDF printing is only available on desktop. / 仅桌面端支持 PDF 打印。 |

## Signals and guarantees

- `filesChanged` groups bursts such as a 200-file pull. Each move gives the path before the batch and the path at its end. Resolve every source against the same pre-batch index, including swaps. The vault index at layout readiness is the initial state, not a batch of creations. Changes after that point are replayed once if the kernel is still starting. An explicit folder rename is one move; a deletion and a creation remain separate, even if every child has the same name and size. A batch is `typed` only if every revision contains exclusively verified keyboard changes in the page’s own editor and matches the saved text. Composition, Enter, deletion and undo of those edits count. Cancelled input, pasted text and uncertain changes cannot wake an agent.
- `files.all()` and `get()` use the memory index. `write(path, seen, text)` uses `Vault.create` for an absent file and `Vault.process` for an atomic comparison and replacement. A conflicting save returns `false`. An unindexed file is never replaced by an unconditional adapter write. Edit Markdown through docmodel. In an operation, use `context.use(files, turn)` so a write identifies its module and actor and cannot start after cancellation.
- On a phone, `net` checks the byte limit while reading, cancels oversized responses and keeps the slot until cancellation completes. If the WebView lacks abortable streams, the request is refused: “This phone cannot stop a download or check its size while receiving it.” It does not retry through an unbounded download.
- When an answer leads to another origin, `net` on desktop takes only `accept`, `accept-language` and `content-type` along; every other header stays with the host that the caller named. A phone’s WebView does not reveal where a redirect leads, so a request with any other header is refused at the first redirect, even one within the same host. Requests with only these three headers follow redirects on both.
- `net.open(request, signal)` takes the same request as `fetch` and gives `{ status, headers, out }` as soon as the headers are there. On desktop `out` grows piece by piece and the server waits for the reader; on a phone it gives the finished answer in one piece, and `net.streams` says `false` beforehand. An answer with status 400 or above also comes in one piece, and one without a body is over at once. An answer whose `content-length` exceeds `most` is refused as soon as its headers arrive. The switch, the size limit (`most`, at most 20 MB) and the six simultaneous requests are shared with `fetch`; an open answer keeps its place until it ends, the reader leaves the loop or `signal` aborts.
- For `net.open` the body may be a function. It is asked once, after a place has become free and the signal has been looked at, and nothing is awaited between its answer and the request: whoever must decide at the last moment decides there. If it throws, the call rejects with that refusal and `sent: false`, and the place is free again.
- `net.open` follows no redirect. It rejects with `sent: false` only if no connection came about; without that mark, the server may have received the request. A phone cannot tell once it has started, so its failures carry no mark.
- `fetch` and `open` end with `too-long` after 5 minutes without a byte from the server while somebody waits for one, and after 30 minutes in total. An answer that nobody begins to read is left after the same 5 minutes.
- `surroundingsChanged`: observes `css-change`, body class/style mutations, `prefers-reduced-motion`, `online`/`offline`, `languagechange`, `clock.woke`, and every popout window (`window-open`/`window-close`) without polling.
- `leaving`: fires on Obsidian `quit`, `window-close`, `pagehide`, `freeze`, and hidden `visibilitychange`. Direct listeners, kernel subscribers and pending writes share one 2-second deadline. A hanging listener does not delay the start of another save.
- `secrets`: maps every key name through a SHA-256 ID (`orbit-` + 56 hex characters) and never includes secret values or raw backend error text in errors or logs.
- Undocumented Obsidian internals live in one table in [`src/platform/borrowed.ts`](../borrowed.ts), checked once at startup (including `app.customCss` for switching themes). If a member is missing or throws when called, only its feature is affected. The window supplies the font size if the preference fails.

## One desktop process runner

`Processes` ([desktop implementation](../desktop/processes.ts)) shares slots and an unread-output limit between `run()` and interactive `open()`. When a leader exits, its helpers are stopped before waiting for their output pipes. A command gets only its explicit environment, or a small list of system paths, temporary directories and locale variables. Git supplies its own allowlist, flags, error classification and progress parsing; it does not need a second process manager.

## Verification

- Offline tests and replacements: [`test/kit/services/`](../../../test/kit/services/) and [`test/platform/services/`](../../../test/platform/services/).
- Isolated desktop and phone emulation: [service checks](../../../test/platform/services/obsidian.mjs), [concurrent saves, input, workers and unload](../../../test/platform/services/device-races.mjs), and [a module that is switched off while it uses services](../../../test/platform/services/module-off.mjs).

# Host services for modules

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

Modules request device capabilities by service token from [contract.ts](contract.ts) through `context.use(service)` and `context.has(service)`, and subscribe to host signals (`filesChanged`, `surroundingsChanged`, `leaving`) through `context.hear(signal, handler)` or `stay.on(signal, handler)`. Every Node or Electron dependency lives under [`src/platform/desktop/`](../desktop/) and is loaded only on desktop through a literal dynamic `import()`.

## Availability and missing messages

| Service | Desktop | Phone | What a person reads when it is missing (English / 简体中文) |
| --- | --- | --- | --- |
| `files` | Yes (Obsidian vault + memory index) | Yes (Obsidian vault + memory index) | Vault files are not available on this device. / 当前设备无法访问笔记库文件。 |
| `surroundings` | Yes (all windows, theme, font size, time zone, reduced motion, network, carrier) | Yes (window, theme, font size, time zone, reduced motion, network, carrier) | Window surroundings are not available on this device. / 当前设备无法读取窗口环境信息。 |
| `net` | Yes (Node HTTP/HTTPS streaming, global limits, off switch) | Yes (Obsidian `requestUrl`, global limits, off switch) | Network access is not available on this device. / 此设备当前无法访问网络。 |
| `secrets` | Yes (Obsidian `secretStorage` / OS keychain) | Yes (Obsidian `secretStorage` / device keychain) | Secure key storage is not available on this device. / 此设备不支持安全密钥存储。 |
| `processes` | Yes (counted, bounded, process-group reaped on abort/unload) | No | Running external programs is only available on desktop. / 仅桌面端支持运行外部程序。 |
| `workers` | Yes (Blob module worker from `main.js`, cap 4) | Yes (Blob module worker from `main.js`, cap 2) | Background workers are not available on this device. / 此设备不支持后台工作线程。 |
| `clipboard` | Yes (Electron clipboard + Web Clipboard fallback) | Yes (Web Clipboard when supported by WebView) | Clipboard access is not available on this device. / 此设备不支持写入剪贴板。 |
| `saveAs` | Yes (Electron save dialog via `borrowed`, atomic write) | Only when the WebView exposes a save file picker; otherwise absent | Saving a file to another folder is not available on this device. / 此设备不支持将文件另存到其他位置。 |
| `printing` | Yes (hidden Electron PDF render, desktop only) | No | PDF printing is only available on desktop. / 仅桌面端支持 PDF 打印。 |

## Signals and guarantees

- `filesChanged`: batches burst events (such as 200 files of one pull) into one signal and collapses a renamed folder (whether renamed in Obsidian or externally via delete and create) into one `moved` entry. `all()` and `get()` answer from memory. `write(path, seen, text)` checks `seen` under a per-path lock before writing. `origin` is never `"typed"` unless a trusted editor input event was observed for that path.
- `surroundingsChanged`: observes `css-change`, body class/style mutations, `prefers-reduced-motion`, `online`/`offline`, `languagechange`, `clock.woke`, and every popout window (`window-open`/`window-close`) without polling.
- `leaving`: fires on Obsidian `quit`, `window-close`, `pagehide`, `freeze`, and hidden `visibilitychange`. Listeners share a 2-second budget; a hanging or throwing listener does not block shutdown.
- `secrets`: maps every key name through a SHA-256 ID (`orbit-` + 56 hex characters) and never includes secret values or raw backend error text in errors or logs.
- Undocumented Obsidian internals live in one table in [`src/platform/borrowed.ts`](../borrowed.ts), checked once at startup (including `app.customCss` for switching themes). A missing internal disables only that feature with a bilingual sentence.

## One desktop process runner

`Processes` ([`src/platform/desktop/processes.ts`](../desktop/processes.ts)) is the single process runner for desktop. It keeps the process-group reaping (`detached`, `SIGTERM` to `SIGKILL` escalation, Windows `taskkill`, exit cleanup), start/byte counters, concurrency cap, and output limits proven in `core/git`, while supporting both `run()` and interactive streaming `open()` for Git, CLI tools, and external agent harnesses. The Git library on `core/git` should keep only its Git-specific flags, sanitized environment, stderr classifier, and progress parser on top of `Processes`.

## Verification

- Offline tests and replacements: [`test/kit/services/`](../../../test/kit/services/) and [`test/platform/services/`](../../../test/platform/services/).
- Isolated Obsidian desktop and phone emulation test: [`test/platform/services/obsidian.mjs`](../../../test/platform/services/obsidian.mjs).

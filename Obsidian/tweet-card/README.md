# Orbit Cards

English | [简体中文](README.zh-CN.md) · [Feature catalog](../../docs/human/en-US/orbit-collab/features.md) · [Navigation & Rich Content guide](../../docs/human/en-US/orbit-collab/navigation-and-content.md) · [Changelog](CHANGELOG.md)

Rich, locally cached, drag-resizable link preview cards for **X (Twitter)**, **GitHub**, and **general web URLs** in Reading View and Live Preview for desktop Obsidian (`1.5.0+`). Runs standalone with zero Kit CSS footprint.

## Key capabilities

- **Three card providers**: Renders X posts (text, media, quotes, polls), GitHub repos/Issues/PRs (reusing **Orbit Projects** credentials and cache for live status even on private repos), and general web Open Graph cards with `gzip`/`deflate`/`br` decompression and streaming `</head>` early abort.
- **Smart paste & drag resizing**: Converts pasted links on demand and persists custom card width via `|N` link syntax or direct edge dragging (double-click resets).
- **Local cache, offline toggle & SSRF guard (`OC-09 A`)**: Uses an O(1) Map LRU serialized `cache.json` and a device-local offline switch. General web fetches enforce strict SSRF protection, refusing loopback, private LAN, link-local, and reserved benchmark ranges (including `198.18.0.0/15`) by default while leaving X and GitHub channels unaffected.

## Build, install and tests

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/tweet-card/install.sh "/path/to/your vault"
node --test Obsidian/tweet-card/test/*.test.mjs
```

See [Build, install and distribution](../orbit-collab-core/README.md#build-install-and-distribution) and [Navigation & Rich Content Guide](../../docs/human/en-US/orbit-collab/navigation-and-content.md).

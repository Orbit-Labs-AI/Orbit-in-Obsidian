# 第三方声明

[English](THIRD_PARTY_NOTICES.md) | 简体中文

本文件由 `npm run notices`（`Obsidian/orbit/scripts/notices.ts`）根据 `package-lock.json`、`Obsidian/orbit/scripts/notices/static.json` 以及 `main.js` 和内嵌 Worker 的 esbuild 构建元数据自动生成，并由 `npm run check:notices` 校验是否最新。所有已打包依赖与内置数据表的完整许可原文见 `Obsidian/orbit/THIRD_PARTY_NOTICES.txt`。

## 摘要

| 项目 | 数量 |
| --- | ---: |
| 内置静态数据表 | 4 |
| 打包进插件的 npm 包 | 13 |
| `package-lock.json` 解析条目总数 | 166 |
| 去重后的 npm 包（`name@version`） | 165 |
| 未打包的开发与构建依赖 | 40 |
| 其他未打包依赖 | 112 |

## 内置静态数据

| 名称 | 版本 | 使用位置 | 许可证 | 来源 |
| --- | --- | --- | --- | --- |
| Unicode Character Database — Unihan | 18.0.0 | `Obsidian/orbit/src/shared/match/pinyin-data.ts` | `Unicode-3.0` | https://www.unicode.org/Public/18.0.0/ucd/Unihan.zip |
| opencc-js / opencc-data — TSCharacters | 1.4.2 | `Obsidian/orbit/src/shared/match/t2s-data.ts` | `Apache-2.0` | https://www.npmjs.com/package/opencc-js (opencc-js@1.4.2), https://github.com/nk2028/opencc-data |
| obsidianmd/obsidian-skills | 1.2.4 | `Obsidian/orbit/skills/obsidian-skills/, Obsidian/orbit/src/platform/skills.ts` | `MIT` | https://github.com/obsidianmd/obsidian-skills |
| llama.cpp | b13805 | `Obsidian/orbit/src/platform/desktop/llama-builds.ts` | `MIT` | https://github.com/ggml-org/llama.cpp/releases/tag/b13805 |

## 打包进插件的 npm 包

| 包名 | 版本 | 许可证 | 作者或版权 | 来源 |
| --- | --- | --- | --- | --- |
| `@earendil-works/chord` | `1.12.0` | `MIT` | Earendil Works | https://github.com/earendil-works/pi (packages/chord) |
| `@earendil-works/pi-ai` | `1.12.0` | `MIT` | Mario Zechner | https://github.com/earendil-works/pi (packages/ai) |
| `@earendil-works/pi-codemode` | `1.12.0` | `MIT` | Earendil Works | https://github.com/earendil-works/pi (packages/codemode) |
| `@earendil-works/pi-durable` | `1.12.0` | `MIT` | Earendil Works | https://github.com/earendil-works/pi (packages/durable) |
| `@earendil-works/pi-schema` | `1.12.0` | `MIT` | Earendil Works | https://github.com/earendil-works/pi (packages/schema) |
| `@earendil-works/pi-telemetry` | `1.12.0` | `MIT` | Mario Zechner | https://github.com/earendil-works/pi (packages/telemetry) |
| `@preact/signals` | `2.12.0` | `MIT` | Copyright (c) 2022-present Preact Team | https://github.com/preactjs/signals (packages/preact) |
| `@preact/signals-core` | `1.15.0` | `MIT` | Copyright (c) 2022-present Preact Team | https://github.com/preactjs/signals |
| `docx` | `9.21.0` | `MIT` | Copyright (c) 2016 Dolan | https://github.com/dolanmiu/docx |
| `fflate` | `0.8.4` | `MIT` | Copyright (c) 2026 Arjun Barrett | https://github.com/101arrowz/fflate |
| `partial-json` | `0.1.7` | `MIT` | Copyright (c) 2023 Promplate Dev Team | https://github.com/promplate/partial-json-parser-js |
| `preact` | `11.3.0` | `MIT` | Copyright (c) 2015-present Jason Miller | https://github.com/preactjs/preact |
| `yaml` | `2.9.1` | `ISC` | Copyright Eemeli Aro <eemeli@gmail.com> | https://github.com/eemeli/yaml |

## 锁文件许可证分布

| 许可证 | 包数量 |
| --- | ---: |
| `MIT` | 93 |
| `Apache-2.0` | 58 |
| `BSD-3-Clause` | 12 |
| `0BSD` | 1 |
| `ISC` | 1 |

## `package-lock.json` 完整清单

| 包名 | 版本 | 许可证 | 用途范围 |
| --- | --- | --- | --- |
| `@anthropic-ai/sdk` | `0.129.0` | `MIT` | 未打包运行时 |
| `@aws-sdk/client-bedrock-runtime` | `3.1127.0` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/core` | `3.982.2` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/credential-provider-env` | `3.972.91` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/credential-provider-http` | `3.973.2` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/credential-provider-ini` | `3.974.2` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/credential-provider-login` | `3.973.2` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/credential-provider-node` | `3.972.82` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/credential-provider-process` | `3.972.91` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/credential-provider-sso` | `3.974.2` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/credential-provider-web-identity` | `3.973.2` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/eventstream-handler-node` | `3.972.46` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/middleware-eventstream` | `3.972.42` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/middleware-websocket` | `3.972.73` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/nested-clients` | `3.998.10` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/signature-v4-multi-region` | `3.996.53` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/token-providers` | `3.1127.0` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/token-providers` | `3.1197.0` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/types` | `3.975.2` | `Apache-2.0` | 未打包运行时 |
| `@aws-sdk/xml-builder` | `3.972.45` | `Apache-2.0` | 未打包运行时 |
| `@aws/lambda-invoke-store` | `0.3.0` | `Apache-2.0` | 未打包运行时 |
| `@babel/runtime` | `7.29.20` | `MIT` | 未打包运行时 |
| `@codemirror/autocomplete` | `6.20.4` | `MIT` | 开发 |
| `@codemirror/commands` | `6.11.2` | `MIT` | 开发 |
| `@codemirror/language` | `6.13.1` | `MIT` | 开发 |
| `@codemirror/state` | `6.7.6` | `MIT` | 开发 |
| `@codemirror/streamparser` | `6.0.0` | `MIT` | 开发 |
| `@codemirror/view` | `6.43.13` | `MIT` | 开发 |
| `@earendil-works/chord` | `1.12.0` | `MIT` | 已打包 |
| `@earendil-works/pi-ai` | `1.12.0` | `MIT` | 已打包 |
| `@earendil-works/pi-codemode` | `1.12.0` | `MIT` | 已打包 |
| `@earendil-works/pi-durable` | `1.12.0` | `MIT` | 已打包 |
| `@earendil-works/pi-images` | `0.1.1` | `MIT` | 未打包运行时 |
| `@earendil-works/pi-schema` | `1.12.0` | `MIT` | 已打包 |
| `@earendil-works/pi-telemetry` | `1.12.0` | `MIT` | 已打包 |
| `@esbuild/aix-ppc64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/android-arm` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/android-arm64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/android-x64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/darwin-arm64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/darwin-x64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/freebsd-arm64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/freebsd-x64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/linux-arm` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/linux-arm64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/linux-ia32` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/linux-loong64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/linux-mips64el` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/linux-ppc64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/linux-riscv64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/linux-s390x` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/linux-x64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/netbsd-arm64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/netbsd-x64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/openbsd-arm64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/openbsd-x64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/openharmony-arm64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/sunos-x64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/win32-arm64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/win32-ia32` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@esbuild/win32-x64` | `0.28.2` | `MIT` | 未打包运行时、可选 |
| `@google/genai` | `3.6.1` | `Apache-2.0` | 未打包运行时 |
| `@lezer/common` | `1.5.7` | `MIT` | 开发 |
| `@lezer/highlight` | `1.2.5` | `MIT` | 开发 |
| `@lezer/lr` | `1.4.14` | `MIT` | 开发 |
| `@marijn/find-cluster-break` | `1.0.4` | `MIT` | 开发 |
| `@preact/signals` | `2.12.0` | `MIT` | 已打包 |
| `@preact/signals-core` | `1.15.0` | `MIT` | 已打包 |
| `@protobufjs/aspromise` | `1.1.2` | `BSD-3-Clause` | 未打包运行时 |
| `@protobufjs/base64` | `1.1.2` | `BSD-3-Clause` | 未打包运行时 |
| `@protobufjs/codegen` | `2.0.5` | `BSD-3-Clause` | 未打包运行时 |
| `@protobufjs/eventemitter` | `1.1.1` | `BSD-3-Clause` | 未打包运行时 |
| `@protobufjs/fetch` | `1.1.1` | `BSD-3-Clause` | 未打包运行时 |
| `@protobufjs/float` | `1.0.2` | `BSD-3-Clause` | 未打包运行时 |
| `@protobufjs/path` | `1.1.2` | `BSD-3-Clause` | 未打包运行时 |
| `@protobufjs/pool` | `1.1.0` | `BSD-3-Clause` | 未打包运行时 |
| `@protobufjs/utf8` | `1.1.2` | `BSD-3-Clause` | 未打包运行时 |
| `@silvia-odwyer/photon` | `0.3.3` | `Apache-2.0` | 未打包运行时 |
| `@smithy/core` | `3.44.0` | `Apache-2.0` | 未打包运行时 |
| `@smithy/credential-provider-imds` | `4.6.0` | `Apache-2.0` | 未打包运行时 |
| `@smithy/fetch-http-handler` | `5.8.1` | `Apache-2.0` | 未打包运行时 |
| `@smithy/node-http-handler` | `4.12.1` | `Apache-2.0` | 未打包运行时 |
| `@smithy/node-http-handler` | `4.14.2` | `Apache-2.0` | 未打包运行时 |
| `@smithy/signature-v4` | `5.8.0` | `Apache-2.0` | 未打包运行时 |
| `@smithy/types` | `4.22.0` | `Apache-2.0` | 未打包运行时 |
| `@types/codemirror` | `5.60.8` | `MIT` | 开发 |
| `@types/estree` | `1.0.11` | `MIT` | 开发 |
| `@types/node` | `26.6.12` | `MIT` | 未打包运行时 |
| `@types/retry` | `0.12.0` | `MIT` | 未打包运行时 |
| `@types/tern` | `0.23.9` | `MIT` | 开发 |
| `@typescript/typescript-aix-ppc64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-android-arm64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-darwin-arm64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-darwin-x64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-freebsd-arm64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-freebsd-x64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-linux-arm` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-linux-arm64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-linux-loong64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-linux-mips64el` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-linux-ppc64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-linux-riscv64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-linux-s390x` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-linux-x64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-netbsd-arm64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-netbsd-x64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-openbsd-arm64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-openbsd-x64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-sunos-x64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-win32-arm64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `@typescript/typescript-win32-x64` | `7.1.2` | `Apache-2.0` | 开发、可选 |
| `agent-base` | `7.1.4` | `MIT` | 未打包运行时 |
| `agent-base` | `9.0.0` | `MIT` | 未打包运行时 |
| `base64-js` | `1.5.1` | `MIT` | 未打包运行时 |
| `bignumber.js` | `9.3.1` | `MIT` | 未打包运行时 |
| `bowser` | `2.15.1` | `MIT` | 未打包运行时 |
| `buffer-equal-constant-time` | `1.0.1` | `BSD-3-Clause` | 未打包运行时 |
| `crelt` | `1.0.7` | `MIT` | 开发 |
| `data-uri-to-buffer` | `4.0.1` | `MIT` | 未打包运行时 |
| `debug` | `4.4.3` | `MIT` | 未打包运行时 |
| `diff` | `8.0.4` | `BSD-3-Clause` | 未打包运行时 |
| `docx` | `9.21.0` | `MIT` | 已打包 |
| `ecdsa-sig-formatter` | `1.0.11` | `Apache-2.0` | 未打包运行时 |
| `esbuild` | `0.28.2` | `MIT` | 未打包运行时 |
| `extend` | `3.0.2` | `MIT` | 未打包运行时 |
| `fetch-blob` | `3.2.0` | `MIT` | 未打包运行时 |
| `fflate` | `0.8.4` | `MIT` | 已打包 |
| `formdata-polyfill` | `4.0.10` | `MIT` | 未打包运行时 |
| `gaxios` | `7.3.1` | `Apache-2.0` | 未打包运行时 |
| `gcp-metadata` | `8.1.2` | `Apache-2.0` | 未打包运行时 |
| `google-auth-library` | `10.9.1` | `Apache-2.0` | 未打包运行时 |
| `google-logging-utils` | `1.1.3` | `Apache-2.0` | 未打包运行时 |
| `http-proxy-agent` | `9.1.0` | `MIT` | 未打包运行时 |
| `https-proxy-agent` | `7.0.6` | `MIT` | 未打包运行时 |
| `https-proxy-agent` | `9.1.0` | `MIT` | 未打包运行时 |
| `json-bigint` | `1.0.0` | `MIT` | 未打包运行时 |
| `json-schema-to-ts` | `3.1.1` | `MIT` | 未打包运行时 |
| `jwa` | `2.0.2` | `MIT` | 未打包运行时 |
| `jws` | `4.0.1` | `MIT` | 未打包运行时 |
| `long` | `5.3.2` | `Apache-2.0` | 未打包运行时 |
| `moment` | `2.31.0` | `MIT` | 开发 |
| `ms` | `2.1.3` | `MIT` | 未打包运行时 |
| `nanoid` | `6.0.2` | `MIT` | 未打包运行时 |
| `node-domexception` | `1.0.0` | `MIT` | 未打包运行时 |
| `node-fetch` | `3.3.2` | `MIT` | 未打包运行时 |
| `obsidian` | `1.14.4` | `MIT` | 开发 |
| `openai` | `7.59.0` | `Apache-2.0` | 未打包运行时 |
| `p-retry` | `4.6.2` | `MIT` | 未打包运行时 |
| `partial-json` | `0.1.7` | `MIT` | 已打包 |
| `preact` | `11.3.0` | `MIT` | 已打包 |
| `protobufjs` | `7.6.6` | `BSD-3-Clause` | 未打包运行时 |
| `proxy-agent-negotiate` | `1.1.0` | `MIT` | 未打包运行时 |
| `quickjs-wasi` | `3.6.2` | `MIT` | 未打包运行时 |
| `retry` | `0.13.1` | `MIT` | 未打包运行时 |
| `safe-buffer` | `5.2.1` | `MIT` | 未打包运行时 |
| `standardwebhooks` | `1.4.2` | `MIT` | 未打包运行时 |
| `style-mod` | `4.1.5` | `MIT` | 开发 |
| `ts-algebra` | `2.0.0` | `MIT` | 未打包运行时 |
| `tslib` | `2.9.1` | `0BSD` | 未打包运行时 |
| `typescript` | `7.1.2` | `Apache-2.0` | 开发 |
| `undici-types` | `8.9.0` | `MIT` | 未打包运行时 |
| `w3c-keyname` | `2.2.8` | `MIT` | 开发 |
| `web-streams-polyfill` | `3.3.3` | `MIT` | 未打包运行时 |
| `ws` | `8.23.4` | `MIT` | 未打包运行时 |
| `yaml` | `2.9.1` | `ISC` | 已打包 |

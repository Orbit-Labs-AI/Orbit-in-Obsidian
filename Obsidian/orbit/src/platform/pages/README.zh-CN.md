# 写入笔记的唯一入口（`Pages`）

[English](README.md) | 简体中文

> [!CAUTION]
> 本文档由智能体编写，尚待人工审阅。

`Pages`（服务 ID `host.pages`，仅限 `docmodel` 使用）是 Orbit 写入用户笔记的唯一入口。无论笔记未打开、在单个编辑器打开，还是在多个窗口中打开，所有写入都按规范化路径串行通过 `Pages.turn`，确保从读取到写入之间没有任何改动悄悄插入。

## 契约与保证

- **未打开的笔记（`Vault.process`）**：`turn` 读取文件、执行 `work`，在真正写入前再次检查 `signal.aborted`，并在一次原子 `Vault.process` 中比较并替换；若期间磁盘内容变化，则保持磁盘不动并以最新文本重新调用 `work`。
- **已打开的笔记**：
  1. 若任意打开该笔记的编辑器正在进行输入法组合（IME，如中文拼音），`turn` 会等待组合结束后再执行，在 `compositionend` 时立即唤醒，或在 `signal` 取消时立即返回 `null`。
  2. 执行 `work` 前，宿主先将自上次已知磁盘基线 `diskBase` 以来的磁盘改动通过 `joinPages`（`join.ts`）合入所有打开的编辑器；若无法无冲突合并，则 `turn` 直接返回 `null`，编辑器与磁盘均保持原样。
  3. `now.raw` 反映编辑器中尚未保存的文本，并保留原文件的 BOM 与换行符风格（包括未触及行的混合换行）。由 `Pages` 应用的改动通过最小 CodeMirror 事务并附带 `Transaction.addToHistory.of(false)` 派发，不破坏光标位置与用户撤销栈；若 `docmodel` 已在 `work` 内自行向 `now.panes` 派发，`Pages` 不会重复派发；若同页其他编辑器拒绝更新或写入前 `signal` 已取消，`Pages` 会回滚自身派发过的编辑器改动。
  4. 仅当 `signal` 未取消且磁盘字节仍与本轮开始时读到的一致时，才原子替换磁盘文件；若期间磁盘在打开状态下发生变化，则保持磁盘不动、调用 `then(false)`，且已知基线 `diskBase` 维持旧值。
  5. 之后的每次保存（`MarkdownView.prototype.writeData`）以及关闭标签页（`onClose` 或切换文件）都会再次比对 `diskBase`，将期间到达的磁盘改动合并而非覆盖，并在最后一个标签页干净关闭后清除 `diskBase`。
- **多窗口编辑器列表（`panes(path)`）**：返回所有窗口中正在展示 `path` 的已连接 `MarkdownView` CodeMirror 编辑器（最近聚焦者排在最前），绝不包含弹窗或对话框中的文本输入框（即使其背后关联了真实笔记文件），并识别跨窗口编辑器镜像同步而不丢失 `typed` 来源。
- **静置变更信号（`host.pageChanged`）**：每次文本变动在静置后仅触发一次，携带 `before`、`after`、`saved` 与诚实的 `origin`；凡混入粘贴或外部插件写入的改动或未保存修订，绝不会标记为 `typed`。

## 合并接缝与借用的 Obsidian 内部接口

- **三路合并接缝**：`join.ts` 中的 `joinPages(path, base, ours, theirs)` 封装了既有行/词/属性三路合并的纯 TypeScript 轻量实现（无 Node 依赖，手机端可用）；支持通过 `JoinFn` 注入，待 `src/shared/merge` 合入后一行即可切换。
- **借用的内部接口**：`adapter.ts` 通过 `probePageInternals` 探测 `MarkdownView.prototype.{writeData, loadFileInternal, onClose}`，缺失时平滑降级，并在 `dispose()` 时完整还原所有原型方法。
- **测试替身**：`test/kit/pages/index.ts`（`MemoryPages`、`MemoryPane`）基于真实 `@codemirror/state`，提供撤销/重做栈、输入法组合态、多窗口、对话框输入框、确定性 `Clock` 以及磁盘竞态/故障钩子。

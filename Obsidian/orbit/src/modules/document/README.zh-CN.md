# 文件登记（`document`）

[English](README.md) | 简体中文

文件登记为仓库里的每个文件（Markdown 笔记、白板、PDF、图片及其他附件）分配一个十位不透明持久编号（`file:<10 位 base36>`），保存在 Orbit 共享记录中，从不写入笔记正文或属性。

## 契约

声明位于 `Obsidian/orbit/src/contracts/document.ts`：

- `FileKey`：`Key<"file">`（无需类型转换即可直接用于 `docmodel` 与 `task`）。
- `fileRegister`：预热贡献点，提供同步内存查询接口 `FileRegister`（`keyOf`、`about`、`canonical`、`keysOf`、`same`、`watch`）。
- `ensureFile`（`document.ensure-key`）：同步写操作，可通过 `with` 组合调用（`tx.do(ensureFile, { path })`），让评论、任务或锚点与其笔记编号在同一次操作中落盘。
- `getFile`（`document.get-key`）：供命令行、MCP 与 Agent 使用的读操作，返回 `here`、`on-its-way`、`deleted` 或 `unknown` 四种状态之一。
- `updateRegister`（`document.update-register`）：在单次操作中批量记录改名、文件夹移动、删除、恢复与重复编号合并。
- `registeredFiles`（`document.files`，`shownAs: "path"`）：共享记录集合，使 `nameOf(fileKey)` 自动返回当前路径。
- `registerChanged`（`document.changed`）：路径或编号映射变化时发出的信号。

## 行为

- 仅在首次需要时分配编号，不向仓库文件写入任何内容。仓库可用时，不为不存在的路径或文件夹分配编号。
- Agent 可以请求编号，但不能报告移动、删除、合并或本机快照。每批变更都按处理前的路径查找文件，互换名称也一样。上一批写入后才处理下一批。
- 编辑时只在内存中更新本机快照。停止编辑两秒后或 Obsidian 发出 `leaving` 时才保存快照。
- 运行中跟随来自 Obsidian、外部程序或 Orbit 模块的改名与整目录移动，并以单次操作写入；由其他设备经同步带来的改名（`origin.is === "carrier"`）不会重复写入。
- 启动时仅凭路径结构与文件元数据（`bytes`、`changed`）比对已记录文件与磁盘现存文件，不读取笔记内容；仅明确的单文件改名或文件夹移动记为移动，其余均记为“已删除”与新文件。
- 由其他设备同步来但尚未落到本机磁盘的文件报告为 `on-its-way`，不会误判为 `deleted`。
- 两台设备离线分别为同一文件分配不同编号后，两个编号永久有效，解析到同一主编号与当前路径，并在后续改名、删除与恢复时始终一致。
- 已删除的文件回到原路径时恢复其旧编号。

## 罕见情形与边界

- **首次同步前离线分配编号并改名**：若两台设备在从未同步时各自为同一无编号文件分配编号，且其中一台在同步前将其改名，在不读取正文的前提下无法证明二者同源，各自沿其路径追踪。
- **离线移动并同时修改内容或元数据完全相同**：在 Orbit 关闭期间，若单文件移动的同时修改了大小或时间戳（且不属于明确的整目录移动），或两个移动文件的 `bytes` 与 `changed` 完全相同，登记表采取保守策略，记为已删除与新文件而不猜测。
- **两台设备离线将同一文件同时改名到不同路径**：`document.files` 按存储的确定性时间戳顺序收敛到胜出路径，与同步载体的冲突结果保持一致。
- **未使用 Orbit 的协作者通过同步改名**：运行中收到 `origin.is === "carrier"` 的改名不会重复写入本地记录；若始终无对应 Orbit 记录到达，则在下次启动时按明确规则对齐。

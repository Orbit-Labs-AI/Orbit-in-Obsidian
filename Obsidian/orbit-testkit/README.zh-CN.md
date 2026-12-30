---
added: 2026-12-22
updated: 2026-12-23
---

# Orbit 测试工具包

[English](README.md) | 简体中文

> 已归档 — 由 [`Obsidian/orbit/`](../orbit/README.zh-CN.md)（0.1.0-dev.24）取代。
> 这个已退役的多插件包仅作为历史参考保留。现行文档：[Obsidian/orbit/README.md](../orbit/README.zh-CN.md)、文档 Wiki `docs/wiki/` 和[文档索引](../../docs/README.zh-CN.md)。

Orbit in Obsidian Team 的测试部件。每个部件可以单独用，也可以拼成一个程序、一台电脑或一整个团队的设备。这个包不对外发布，不会打进插件，没有依赖，需要 Node 22.19 或更新版本。

```sh
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-testkit
```

运行器用 `impact.mjs` 和 `record-inputs.mjs` [筛选受影响的测试并统计各文件耗时](../orbit-collab-core/docs/testing.zh-CN.md#离线测试)，测试文件不必导入这两个模块。

测试按路径导入需要的部件。下面每个例子都是完整的文件，可以直接放进某个包的 `test/` 文件夹；本包有一个测试会把它们全部跑一遍。

| 文件 | 提供什么 |
| --- | --- |
| `loader.cjs` | 加载产品模块；每个沙箱有自己的模块实例，需要时还有自己的全局变量和内置模块 |
| `random.mjs` | 由种子决定的随机值、`forAll`、`runStateMachine`；用 `ORBIT_SEED` 重复同一次运行 |
| `clock.mjs` | 定时器、动画帧、空闲回调、墙上时间与单调时间、电脑睡眠、窗口隐藏 |
| `disk.mjs` | 内存或临时文件夹上的同一套 `fs`，可以注入故障，也可以从外部改文件 |
| `adapter.mjs` | 任意磁盘上的 `app.vault.adapter` |
| `vault.mjs` | 任意磁盘上的 Obsidian 仓库：文件、文件夹、事件、缓存和设置 |
| `obsidian.mjs`、`obsidian/` | 应用、插件、元数据、链接、Markdown 编辑器、视图、窗格、文件列表与控件 |
| `network.mjs`、`github.mjs` | 离线 HTTP 路由和 GitHub 分支状态 |
| `contracts/`、`fakes/` | 针对真实实现和调用方替身的共同用例 |
| `index.mjs`、`compose.mjs` | 统一入口，以及会检查清理结果的宿主 |
| `program.mjs` | 把时钟、磁盘和加载器合成一个可以结束、再启动的程序 |
| `schedule.mjs` | `explore()`：未完成的操作可能以哪些顺序结束 |
| `crash.mjs` | `everyCrash()`：让程序在每一次写入处结束 |
| `git.mjs`、`devices.mjs` | 真实的 Git，含远端和克隆；运行真实 Orbit Sync 引擎的多台设备 |
| `dom.mjs` | 与浏览器一样严格的窗口和文档，会点击、打字、拖动的“人”，以及 Obsidian 的 DOM 辅助函数 |
| `comparisons.mjs`、`print.mjs`、`process-guard.mjs` | 简短的失败信息、内存上限，以及自动结束停滞的测试进程 |
| `old-stores/` | 由历史团队版和个人版代码写入的真实存储、损坏样本与纯 JSON 预期内容（[README](old-stores/README.zh-CN.md)） |

## 加载器与时钟

`source(path)` 加载 `Obsidian/` 下的模块。传入 `globals` 后，这些模块使用自己的 `Date`、定时器和 `globalThis`，测试进程本身不受影响。

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClock } from "../../orbit-testkit/clock.mjs";
import loader from "../../orbit-testkit/loader.cjs";

test("diagnostics carry the device's own time", async () => {
  const clock = createClock({ now: "2026-12-01T08:00:00Z" });
  const sandbox = loader.createSandbox({}, { globals: clock.globals({ offsetMs: 90_000 }) });
  const { stampAfter } = sandbox.source("orbit-core/collab/core-constants.js");
  assert.equal(stampAfter(), "2026-12-01T08:01:30.000Z");
  await clock.advance(1000);
  assert.equal(stampAfter(), "2026-12-01T08:01:31.000Z");
});
```

`advance(ms)` 执行到期的回调，中间会等待 promise 和文件操作，真实文件也算；`until(promise)` 把时间推进到这个 promise 需要的地方，如果已经没有任何事情能唤醒它，就立刻失败。时钟不会等真实的子进程；要等，就把它的 promise 交给 `clock.track()`。`sleepComputer(ms)`、`setWallClock(time)` 和 `hide()` 分别模拟合上笔记本、校正系统时间和最小化窗口。无法通过沙箱加载的代码，用 `clock.install(t)` 替换进程的全局变量。测试结束时会自动恢复，也可以提前调用它返回的恢复函数。嵌套安装时，无论按什么顺序清理，始终使用最近安装且仍然有效的时钟。`queueMicrotask` 仍与 Promise 回调共用原生微任务队列，无需推进时钟。

## 磁盘与故障

`createMemoryDisk(files, { platform })` 的行为与 Mac（默认）、Windows 或 Linux 的磁盘一致：大小写、组合与分解形式的文件名、分隔符、错误码。其中 Mac 的行为由测试与真实磁盘比对过；Windows 和 Linux 的行为没有在真机上核对。`createFolderDisk(t, files)` 在真实的临时文件夹上提供同样的接口。

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";

const save = async (disk, text) => {
  await disk.fs.promises.writeFile(disk.at("state.json.tmp"), text);
  await disk.fs.promises.rename(disk.at("state.json.tmp"), disk.at("state.json"));
};

test("a full disk leaves the last saved state readable", async () => {
  const disk = createMemoryDisk({ "state.json": "{\"n\":1}" });
  disk.faults.tear("writeFile", { path: "state.json.tmp", keep: 0.5, code: "ENOSPC" });
  await assert.rejects(save(disk, "{\"n\":2}"), { code: "ENOSPC" });
  assert.equal(disk.text("state.json"), "{\"n\":1}");
  disk.faults.assertUsed();
});
```

`faults` 有 `fail`、`tear`、`delay`、`hold`、`before` 和 `after`。筛选条件可以写 `path`（文字或正则）、`nth` 和 `times`；操作可以写名字，例如 `"rename"`，也可以写 `"writes"`。`disk.outside` 像另一个程序那样改文件，也可以带 `{ eol: "\r\n", bom: true }`。

`createVault(disk, { clock })` 就是这块磁盘上的 `app.vault`；`await vault.load()` 之后才列出文件。它的返回值、事件和报错都与 Obsidian 1.15.1 自己的类核对过，由测试保证一致。和真机一样：别的程序写入的内容要过一会儿才看得到；重命名时每个文件各触发一次事件；`vault.read()` 会去掉字节顺序标记，`adapter.read()` 不会。`adapter.read()` 异步读取失败时不会触发 `raw` 事件，插件需要自行安排重试。`adapter.readBinary()` 异步读取失败时会排队重新检查文件，届时触发 `raw`。插件可以包装 `adapter.reconcileDeletion`，让隐藏的文件留在列表里。

## 操作的先后顺序

`explore(scenario)` 反复运行同一个场景。每个文件操作、Git 命令、定时器和 `step()` 都是一个可以让别的活动先走的点。它会试遍不超过 `swaps` 次（默认 2 次）插队的所有顺序，最多运行 `runs` 次（默认 400 次）；`{ orders: "random", seed }` 改为随机挑选。

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { explore } from "../../orbit-testkit/schedule.mjs";

const TASK = { title: "", description: "", status: "todo", assignee: "", priority: "none", labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1, archived: false };
const ID = number => `0000000${number}-0000-4000-8000-000000000000`;

test("a write and a refresh at the same time show both what was written and what was there", async () => {
  await explore(async ({ program, run }) => {
    const app = program({ files: { "Collaboration/store.json": "{\"layout\":2}\n" } });
    const layout = app.source("orbit-core/collab/store-layout.js");
    layout.setStoreRoot("Collaboration");
    layout.setLayout(2);
    const { Journal } = app.source("orbit-core/collab/journal.js");
    const journal = new Journal({ adapter: createAdapter(app.disk, { clock: app.time }), actor: () => "alice", checkIgnore: async () => false });
    await journal.mutate("task", ID(1), { ...TASK, title: "First" });
    await Promise.all([
      run("write", () => journal.mutate("task", ID(2), { ...TASK, title: "Second" })),
      run("refresh", () => journal.refresh()),
    ]);
    assert.deepEqual(journal.list("task").map(record => record.values.title).sort(), ["First", "Second"]);
  }, { runs: 60 });
});
```

运行较慢的场景可以用 `for (const [name, run] of oneSwapCases(scenario, { runs: 8, seed: 17 })) test(name, run);` 分开注册，每个用例单独计时。同一种子下，顺序与 `explore` 设置 `swaps: 1` 时相同：先跑两种基本顺序，再跑六种单次插队的顺序。单独跑某次插队时，会先记录基准顺序。各用例只共用调度计划，请在场景内部创建设备。可选的插队次数不足时，缺少的用例会报错。

失败时会打印操作顺序和一个 `replay: [...]` 选项。把它粘到 `explore()` 的选项里，测试就只跑这一种顺序，成为回归测试。如果修好的代码再也走不到这个顺序，重放会通过，返回值会标明 `followed: false`，所以请把探索本身也留着。

场景每次运行必须做同样的事：时间、随机值和文件都要取自传给它的对象。

## 崩溃与重启

`everyCrash({ files, run, check })` 让程序在第一次写入之前、每次写入的中途和之后结束，再在同一块磁盘上启动新程序，然后调用 `check`。

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { everyCrash } from "../../orbit-testkit/crash.mjs";

test("a crash at any write leaves the old state or the new one", async () => {
  await everyCrash({
    files: { "state.json": "old" },
    run: async ({ fs, disk }) => {
      await fs.promises.writeFile(disk.at("state.json.tmp"), "new");
      await fs.promises.rename(disk.at("state.json.tmp"), disk.at("state.json"));
    },
    check: ({ disk }) => assert.ok(["old", "new"].includes(disk.text("state.json"))),
  });
});
```

失败时会打印 `replay: "inside writeFile state.json"`；作为选项传回去，就只重复这一个点。`run` 和 `check` 拿到的是一个程序：`fs`、`disk`、`clock`、`source()`、`restart()`。这里模拟的是程序结束，不是断电：已经完成的写入会留在磁盘上。

## Git 与多台设备

`createGitLab(t)` 使用自己的主目录，从不读取你的 Git 配置。自己运行 Git 的测试要传入 `quiet-git.cjs` 的 `env: gitEnvironment()`：它有自己的主目录，没有后台维护，也不带 Git 钩子、`git rebase --exec` 或 `git bisect run` 传下来的 `GIT_*` 变量，因此 Git 绝不会在启动测试的那个仓库里工作。`environmentWithoutGit()` 是去掉这些变量之后你自己的环境，供测试启动的工具或应用使用。`rule-git-environment.test.mjs` 拒绝其他任何环境。

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGitLab } from "../../orbit-testkit/git.mjs";

test("a clone sees what another member pushed", t => {
  const lab = createGitLab(t, { files: { "notes/a.md": "one\n" } });
  const bob = lab.clone("bob");
  lab.push("carol", { "notes/a.md": "two\n" });
  lab.git(bob, "pull", "-q", "--ff-only");
  assert.equal(lab.git(bob, "show", "HEAD:notes/a.md"), "two\n");
  assert.deepEqual(lab.locks(), []);
});
```

`createTeam(t)` 给每台设备一个克隆、一个登录名、一个时钟偏差和真实的同步引擎。

```js
import { test } from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";

test("two members who change different lines of a note keep both changes", async t => {
  const team = await createTeam(t, { devices: ["maint", { name: "phone", login: "bob", offsetMs: 90_000 }], files: { "notes/a.md": "one\ntwo\nthree\n" } });
  team.device("maint").edit("notes/a.md", text => text.replace("one", "one by maint"));
  team.device("phone").edit("notes/a.md", text => text.replace("three", "three by bob"));
  await team.converged();
  team.nothingLost();
  team.noLocks();
});
```

`team.random({ seed, steps })` 让各设备随机编辑和同步，检查失败时打印全过程。`device.faults.fail("git push", { code: GIT_FAILURES.offline })` 让某条命令失败，`device.restart()` 退出后重新启动，`team.unchanged(path, text)` 检查成员无权修改的内容没有变。`createTeam(t, { land: (device, work) => adapterOf(device).queue(work) })` 让改动文件的 Git 命令在这台设备的文件队列里排队，和 Orbit Sync 在 Obsidian 里的做法一样。`nothingLost()` 在笔记、冲突记录和保留副本里查找通过 `write` 和 `edit` 写下的每一行。这些设备只运行同步引擎，不含 Orbit Sync 的界面部分、编辑器和编辑规则。

## DOM

`createDom({ clock })` 给出一个窗口和它的文档，`globals()` 把它们交给沙箱。它不改任何全局变量，所以两台设备可以各有一套。

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDom } from "../../orbit-testkit/dom.mjs";

test("the Enter that ends a composition does not send the reply", () => {
  const dom = createDom();
  const sent = [];
  const reply = dom.document.body.createEl("textarea");
  reply.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) sent.push(reply.value);
  });
  dom.click(reply);
  dom.compose(["n", "ni"], "你", { key: "Enter" });
  assert.deepEqual(sent, []);
  dom.press("Enter");
  assert.deepEqual(sent, ["你"]);
});
```

有 67 段小程序在 Chrome 里用真实的点击、按键、输入法和拖动跑过，测试要求这个 DOM 的回答与录下的完全一致（`test/helpers/record-dom-answers.mjs` 可以重新录制）。因此 `children` 会随文档变化，也不是数组；`style.width = 10` 不起作用；有焦点的元素被移除时会收到 `blur`；`focus()` 对隐藏、禁用或 inert 的元素无效。

- 像人一样操作：`click`、`rightClick`、`hover`、`type`、`press("Enter", { mod: true })`、`compose`、`paste`、`choose`、`drag`、`dropFiles`、`scroll`、`leaveWindow`、`comeBack`。它们只碰得到显示出来的东西，碰不到时会说明原因。监听函数抛错，这个动作就抛错；其他错误会让时钟的下一步失败。`element.click()` 仍然是代码自己触发的点击。
- 尺寸与样式：`<style>` 元素和 `dom.css(".row", { height: "28px" })` 都生效，包括权重、嵌套、变量和媒体查询。布局很简单：块上下排列，flex 行左右排列，一个字符 8×20 像素。`dom.place(element, { left, top, width, height })` 可以手动指定位置。外观不要在这里测。
- 窗口：`openWindow()` 打开第二个窗口，它像弹出窗口一样有自己的一套类；`resize`、`setMedia({ dark: true })`、`hide` 和 `setOnline` 改变周围环境。
- 残留：先 `const before = dom.snapshot()`，之后用 `dom.leftovers(before)` 列出留下的每个监听函数、观察器、元素和类名。

这个 DOM 没有的东西会直接报错：shadow 树、伪元素、`execCommand`、不认识的媒体特性和样式名。

## 元数据

`await vault.load()` 后，用 `obsidian/metadata.mjs` 的 `const cache = createMetadataCache(vault, { delay: 20 })` 创建缓存。`await cache.initialize()` 注册监听并发出 `finished`，此时还没有 `changed`。在 `await vault.clock.advance(20)` 或 `await cache.flush()` 之前，读到的仍是上次解析的结果；解析完才更新链接。大小和修改时间都没变时，索引可能漏掉编辑。改名会移动缓存条目，不发 `changed`。用完调用 `await cache.dispose()`。

## 文件管理器

`obsidian/file-manager.mjs` 的 `createFileManager(vault, cache, { confirmLinks })` 在 `vault.process` 内运行 `processFrontMatter`。改名用 `await vault.clock.until(manager.renameFile(file, path))`。管理器等元数据更新完再移动文件，然后询问是否更新链接；开启 `alwaysUpdateLinks` 则直接更新。用 `confirmLinks: changes => true` 同意，返回 false 拒绝。没提供回答时，抛错发生在移动之后。`createNewFile(folder, name, extension, text)` 会避开重名，并补建名称里写到的文件夹。

## 编辑器

`obsidian/editor.mjs` 的 `createEditor({ text, livePreview: true, onChange })` 提供编辑器和 `editor.cm.dispatch(spec)`。换行统一成 LF 后按 UTF-16 码元计数。实时预览中，改动隐藏属性的事务可能整笔被丢弃，之后要检查 `editor.getValue()`。设 `filter: false` 可绕过过滤。`editor.undo()` 和 `editor.redo()` 每次撤销或重做一个事务，与 CodeMirror 中两次编辑相隔半秒以上时一致。带 `annotations: [cm.Transaction.addToHistory.of(false)]` 的事务不算一步：它会留下，前后的步骤随之移位。视图用 `setViewData(text, false)` 写入的内容算一步；打开另一个文件时历史从头开始。这里不运行 CodeMirror 扩展。

## Markdown 视图

`obsidian/views.mjs` 的 `await createMarkdownView(vault, file, { mode: "live" })` 打开实时预览。源码模式用 `"source"`，阅读模式用 `"preview"`。输入会调用 `requestSave()`；推进时钟 2,000 毫秒或直接 `await view.save()` 即可保存。读取和保存都经过 `view.app.vault`，Orbit 同步就在这里介入。`setViewData(text, false)` 本身不请求保存，只替换有差别的行，光标留在原处。视图会等上一次保存结束，写入失败会恢复原来的保存基线。遇到外部写入，默认按编辑器中的位置比较 LF 和 CRLF 文本，合并双方各一段且互不重叠的改动。合并成功后，视图才把保留原换行符的磁盘文本作为新的保存基线。改动有重叠时，请传入自定义的 `merge(base, draft, outside)`；合并失败时，原来的基线和草稿都不变。和 Obsidian 一样，上次保存的文本为空时不合并，外部写入的文本会取代正在输入的内容。用完调用 `view.unload()`。

## 工作区与窗格

`obsidian/workspace.mjs` 的 `createWorkspace(vault, { dom })` 创建尚未加载布局的工作区。先在 `workspace.app.viewRegistry` 注册视图，再 `await workspace.loadLayout()`，用 `await vault.clock.advance(0)` 触发排队的回调。用 `await workspace.getLeaf("tab").openFile(file)` 打开文件；改用 `"window"` 即可弹出新窗口；`workspace.moveLeafToPopout(leaf)` 把已打开的标签页移进新窗口。和 Obsidian 一样，视图先原样跟过去，等插件调用 `leaf.rebuildView()` 才换成新视图，并把旧视图的临时状态（例如还没保存的文字）交给它。恢复布局时，隐藏标签页等到 `loadIfDeferred()` 或 `revealLeaf(leaf)` 才创建视图。同一篇笔记开在两个窗格里时，一边输入的文字 10 毫秒后就出现在另一边，这时还没有保存。笔记删除后，它的窗格变为空白；旁边还有别的标签页时，这个标签页会关闭。Obsidian 会先回到这个标签页之前显示的笔记，工具包不记录标签页历史。`createLeafBySplit(leaf, direction, before)` 把一个窗格连同它占的空间一分为二。最后 `await workspace.dispose()` 关闭视图和窗口。

## Obsidian 宿主

`obsidian.mjs` 的 `createObsidian({ files })` 返回 `app`、`obsidian` 模块、`clock`、`dom`、`disk` 和 `sandbox()`。用 `await host.load("orbit-notify")` 在恢复布局前单独加载真实插件，或用 `await host.start(["orbit-identity", "orbit-notify"])` 按指定顺序启动。各插件共享窗口，但模块缓存独立。宿主登记编辑器扩展，不执行扩展，也不渲染 Markdown。菜单、通知、对话框控件和设置使用测试 DOM；通知消失后，`host.messages` 里仍留有它的文字。最后调用 `await host.dispose()`。

要模拟退出后再启动，就让宿主使用一台设备的时钟：先 `const time = clock.device()`，再 `createObsidian({ clock: time, disk })`。`disk.end()` 和 `time.stop()` 让程序在工作途中结束。`disk.restart()` 之后，用新的设备时钟和新的宿主接着使用同一批文件。

## 按键与作用域

`app.keymap` 与 Obsidian 1.15.1 一致。每个窗口有自己的一叠按键作用域（scope），最上面的一个比获得焦点的输入框先看到按键。由其中第一条匹配的登记决定，只有返回 `false` 才不让按键到达输入框。这个作用域不认识的按键交给它的 parent，不会落到叠在下面的那一个。对话框打开时带着自己的作用域，并把焦点移到第一个控件；关闭时两者都还回去。测试里用 `host.dom.press("Enter", { mod: true })` 按键，不要直接调用处理函数。`host.openScopes()` 列出此刻打开的作用域，`compose()` 收尾时会指出测试留下的那些。

## 文件列表

`fileExplorer: true` 会加上 Obsidian 的文件列表和拖放。它能排序、筛选和绘制各行，新建和重命名，处理剪贴板，打开某一行的菜单，也接收从系统拖入的文件。插件可以像修改 Obsidian 的列表那样修改它。宿主代表 Obsidian 1.15.1；加上 `version: "1.16.2"` 时，和那个版本一样，列表放在视图的 `contentEl` 里，工具栏在它旁边。`sidebarWith(...panes)` 生成一份已保存的布局，把这些视图上下排在左侧边栏；每一项写视图类型，或写 `[type, share]`（类型和它占的比例）。展开的文件夹会画出全部行，而不只是看得见的部分。

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { FILE_EXPLORER, sidebarWith } from "../../orbit-testkit/obsidian/file-explorer.mjs";

test("a note dragged onto a folder moves there", async t => {
  const layout = JSON.stringify(sidebarWith(FILE_EXPLORER));
  const host = createObsidian({ fileExplorer: true, files: { ".obsidian/workspace.json": layout, "plan.md": "text", "Work/old.md": "" } });
  t.after(() => host.clock.until(host.dispose()));
  await host.clock.until(host.start());
  await host.clock.advance(100);
  const { fileItems } = host.workspace.getLeavesOfType(FILE_EXPLORER)[0].view;
  host.dom.drag(fileItems["plan.md"].selfEl, fileItems.Work.selfEl);
  await host.clock.advance(100);
  assert.equal(host.disk.text("Work/plan.md"), "text");
});
```

## 画布视图

`canvas: true` 加上 Obsidian 的画布视图，`leaf.openFile(file)` 会在其中打开 `.canvas` 文件。`view.canvas` 用来画：`createTextNode({ id, pos, text })`、`deleteNode(node)`、`undo()` 和 `redo()`。`nodes.get(id).startEditing()` 返回一张卡片的编辑器。`dragNode(node)` 和 `drawEdge(id, node)` 从按下指针开始，以 `drop()` 或 `cancel()` 结束。视图的行为与 Obsidian 1.15.1 和 1.16.2 相同：

- 第一次改动后两秒保存。外部写入的文本会取代尚未保存的内容，因为这个视图不把自己当作纯文本。
- 在卡片里打的每个字立刻进入视图的文本，拖动和连线要到松手才进入。
- 撤销记的是整个画布的状态：每次改动 250 毫秒后记一步，每次外部文本也记一步。
- 空文件就是空画布。连线缺少的方向会补上；不是 JSON 的文件打不开。

`obsidian/canvas-view.mjs` 的 `canvasText(value)` 按 Obsidian 的分行写出画布。这里不绘制画面，也没有缩放和分组。

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

test("a card that is drawn is in the file two seconds later", async t => {
  const host = createObsidian({ canvas: true, files: { "Plan.canvas": "" } });
  t.after(() => host.dispose());
  await host.start();
  const leaf = host.workspace.getLeaf("tab");
  await leaf.openFile(host.vault.getFileByPath("Plan.canvas"));
  leaf.view.canvas.createTextNode({ id: "1", pos: { x: 0, y: 0 }, text: "first step" });
  await host.clock.advance(2000);
  assert.equal(JSON.parse(host.disk.text("Plan.canvas")).nodes[0].text, "first step");
});
```

## 离线 HTTP

`network.mjs` 的 `createNetwork({ clock, latency, addresses })` 为 `fetch`、Obsidian 的 `requestUrl` 和 Node 的 `http`、`https`（`network.builtins`）提供离线响应。用 `network.route("GET", url, { json: { ok: true } })` 指定响应，也可传入处理请求的函数，或用 `failNext`、`redirect`、`limit(method, url, ms)`。后加的匹配规则优先。没有匹配的地址或域名也不会联网。延迟和超时只看测试时钟。

## GitHub

`github.mjs` 的 `createGitHub({ network, repo: "org/notes", files })` 添加当前用户、仓库、分支引用、提交、文本文件和待合并拉取请求的离线路由。PUT 成功只推进指定分支，按旧提交读取仍可得到旧文本；拿旧版本覆盖已更新的文件会返回 409。标识符按固定顺序生成，不是 Git 对象哈希。用 `github.dispose()` 移除路由。

## 接口契约

`contracts/index.mjs` 的 `contract(name, cases, { provider: startReal, fake: startFake })` 为每个用例分别创建真实实现和替身，把测试上下文传给工厂。现有用例覆盖身份插件启动和批注注册、同步引擎未启动时的响应、通知订阅、能力归属和日志里的成员修改。`fakes/index.mjs` 的工厂仅模拟这些场景。测其他行为请用真实插件，或先写两边都运行的契约再扩充替身。

## 插件和存储的生命周期

十个团队版插件共用 `pluginCases` 检查注册与卸载。`storeCases` 写入一个值，关闭写入方，换一份模块缓存从同一磁盘重开，再读取两次。`test/store-contracts.test.mjs` 中的适配覆盖日志、页面权限、旧版页面元数据、历史、项目快照、通知投递、同步冲突和卡片高度。新适配需提供 `read`、`write`，如有关闭操作再提供 `close`。

## 组合使用

可以分别导入部件，也可在 ESM 或 CommonJS 中直接使用 `index.mjs`。`await compose({ files, plugins, clock, disk, vault, dom, network, git })` 补齐缺少的测试部件，按指定顺序启动插件，再恢复布局。Git 默认关闭；要在新克隆里测试，用 Git 实验环境代替磁盘。传入的部件应共用一个时钟。每个应用的窗口和模块注册表彼此独立。`dispose()` 关闭宿主，报告遗留的定时器、监听器、观察器、窗口、待处理请求、Git 进程和锁、文件句柄和磁盘监听。调用方仍负责清理自己提供的部件。

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { compose } from "../../orbit-testkit/index.mjs";

test("typing in Live Preview changes the note on disk", async t => {
  const host = await compose({ files: { "note.md": "before" } });
  t.after(() => host.dispose());
  const leaf = host.workspace.getLeaf(false);
  const file = host.vault.getFileByPath("note.md");
  await leaf.openFile(file);
  leaf.view.editor.setValue("after");
  await host.clock.advance(2000);
  assert.equal(host.disk.text(file.path), "after");
});
```

## 简短的失败信息与内存

`assert.equal` 失败时，Node 会把两边的值完整打印出来；如果是同一个文档里的两个元素，会占用几个 GB。工具包自己比较大的值，两边各显示一行，再指出第一处不同。自己写的替身用 `printsAs(target, describe)` 也能只打印一行；有一条规则测试会检查这一点。

测试套件的泄漏守卫会结束内存超过 1.5 GB（`ORBIT_TEST_MEMORY_MB`）或父进程已经不在的测试进程，并指出当时在跑哪个测试。它由 `run-suites.mjs` 加载，直接运行 `node --test` 时没有。

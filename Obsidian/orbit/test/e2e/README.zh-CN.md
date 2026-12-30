# 在 Obsidian 中检查触摸操作

[English](README.md) | 简体中文

在仓库根目录用 `node Obsidian/orbit/test/<module>/<name>.app.check.ts [part] [folder for pictures]` 运行一项检查或一个部分：先给场景，再给图片目录，图片目录也可以来自 `ORBIT_APP_PICTURES`。场景未声明时检查会结束并列出它 `appParts` 中的全部部分。一轮测试（`npm run test:apps`）按 `node FILE PART` 运行每个已声明的部分，没有 `appParts` 的检查则不传部分参数运行一次。只有 `test/kit/app-parts.ts` 中的 `appCheckArgs` 为检查读取 `process.argv`。每项启动 Obsidian 桌面端的检查都使用全新的配置目录和模拟仓库；手动运行时请一次只运行一项。

```sh
node Obsidian/orbit/test/e2e/touch.app.check.ts phone
node Obsidian/orbit/test/e2e/touch.app.check.ts tablet
node Obsidian/orbit/test/e2e/touch.app.check.ts split
node Obsidian/orbit/test/modules/editor/kill.app.check.ts phone
node Obsidian/orbit/test/modules/editor/kill.app.check.ts tablet
```

手机初始宽 390、高 844，平板初始宽 820、高 1180。两者都会在任务打开时旋转屏幕。分屏检查将平板窗口缩窄到 507 像素。[终止检查](../modules/editor/kill.app.check.ts)（英文）在每个保留草稿的输入框中输入两次，相隔 40 毫秒，在最后一次输入后 0、50 和 300 毫秒强制终止渲染进程（平板不测 50 毫秒），再重新打开输入框。检查还涵盖输入法尚未完成的词、设备拒绝保存的文字，以及同一时刻的两次输入。后一种情况下，第二次输入可能丢失，因为每次写入都要等上一次返回结果。

这些检查模拟触摸操作和 Obsidian 上报的屏幕边距。它们不能证明真机软键盘遮住了哪些内容、iOS 结束应用后还保留了什么，也不能反映真机的响应速度。

## Android 模拟器

请使用独立的 Android SDK 和仅供测试的 AOSP API 35 ARM64 userdebug 设备。在下方指定的目录中，将带 Emulator 和 Platform Tools 的 SDK 放在 `sdk/`，将名为 `orbit-api35` 的模拟设备放在 `avd/`，将官方安装包放在 `apk/Obsidian-1.16.2.apk`。这三项都不要放进 Git。使用手势导航、英文系统键盘和分辨率为 1080 × 2340、密度为 440 dpi 的手机屏幕。请留出端口 5039、5564 和 5565。

```sh
export ORBIT_ANDROID_ROOT="$HOME/orbit-android"
npm run test:apps -- --on android --json "$ORBIT_ANDROID_ROOT/run.json"
```

每轮只启动一次模拟器，只运行手机步骤，不运行桌面、分屏或平板检查。测试使用模拟库，检查系统键盘、旋转、Android 返回操作、分享面板（不发送），并两次终止应用进程。仅在专用模拟器上清除应用数据和 WebView 存储。对照查看 `run.json`、`logs/` 和 `pictures/`。每轮预留 5632 MiB 内存和 300 秒，失败时另留一轮重试时间。

## 添加模块

1. 在 `test/modules/<module>/touch.ts` 中导出一个 `TouchStep`。可参考[设置示例](../modules/config/touch.ts)（英文）。通过公开命令进入页面，再用轻触执行操作。
2. 在 [touch.app.check.ts](touch.app.check.ts)（英文）中导入这一步，加入相应的步骤列表。结束时让下一个模块能正常操作。检查接受的每个场景都写进字面量数组 `appParts`，并且只通过 `test/kit/app-parts.ts` 中的 `appCheckArgs(appParts)` 读取命令行（先场景，后可选的图片目录，也可以由 `ORBIT_APP_PICTURES` 提供）。字面量数组 `appParts` 让 `npm run test:apps -- --at-once 1` 逐项识别每一项检查。
3. 检查轻触之前尚未出现的结果。判断函数在 Obsidian 中运行，所需的值要通过参数传入，不能引用外部局部变量。

[Touch](touch.ts)（英文）继承 [Hand](hand.ts)（英文）。用 `tap`、`longPress`、`swipe(selector, dx, dy)` 和 `turn()` 模拟手势。`write` 轻触输入框，上报高度为 336 像素的键盘，直到调用 `keyboard(0)`。`visible` 检查内容，`target` 检查实际可点的区域，例如包住输入框的标签。两者都检查屏幕边缘、键盘和其他元素是否挡住了内容。`target` 还检查宽高是否都达到 44 像素；`action` 会再轻触并验证结果。所有布局问题最后一起报告。设置 `ORBIT_APP_PICTURES` 可保留截图。

新增保留草稿的输入框时，在[终止检查](../modules/editor/kill.app.check.ts)（英文）中加入它的位置：如何打开，以及文字显示在哪里。

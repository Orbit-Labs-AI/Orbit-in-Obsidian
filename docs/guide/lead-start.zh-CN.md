# 建立团队空间

[English](lead-start.md) | 简体中文

本页说明维护者与团队共享仓库时要完成的设置。加入已有团队仓库和确认设备的操作，见[加入团队](join.zh-CN.md)和[你的名字和设备](settings.zh-CN.md#你的名字和设备)。

## 选择怎样共享仓库

团队空间必须使用 Git。Obsidian Sync 只用于个人仓库。如果这个仓库还连着 Obsidian Sync，请先在 Obsidian 设置中断开，否则无法启用 Git 同步。请用电脑同步团队空间，手机和平板不能运行 Git。

在每台电脑上打开 Obsidian 设置里的 Orbit，进入**同步与备份**，开启**用 Git 同步仓库**。Orbit 把记录保存在 `Orbit-Ob/`（本机私有路径位于 `Orbit-Ob/private/`）。首次上传前，先[指定哪些文件夹不共享](lead-rules.zh-CN.md#保护文件和顶层文件夹)。

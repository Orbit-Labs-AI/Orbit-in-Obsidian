"use strict";

module.exports = {
  "Orbit Sync could not check the saved settings and plugins; your changes stay on this device until it can.": "Orbit Sync 暂时无法核对已保存的设置和插件；核对前，你的修改会保留在本机。",
  "Orbit Sync could not check {plugin} against the team manifest; the update stays on this device until it can.": "Orbit Sync 暂时无法按团队清单核对 {plugin}，核对前更新只保留在本机。",
  "{plugin} was updated on this device but does not match the team manifest; update the manifest before sharing the build.": "{plugin} 已在本机更新，但与团队清单不符；请先更新清单，再共享这个版本。",
  "Orbit Sync restored {plugin} to the build in the team manifest; to use an older build, update the manifest along with the files.": "Orbit Sync 已将 {plugin} 恢复到团队清单所列的版本；如需回退到旧版，请同时更新插件文件和清单。",
  "This device cannot verify the first maintainer list in this history. The previous list is unchanged; ask a maintainer to check the vault history.": "本机无法确认这段历史的首份维护者名单，仍保留原名单。请联系维护者核对仓库历史。",
  "This device cannot tell from the vault's history who maintains the team. What the team protects and new top-level folders stay here for now and are not lost; your other notes sync. Ask a maintainer to check the vault's history.": "这台设备无法从仓库历史中确认谁在维护团队设置。团队保护的内容和新建的顶层文件夹先留在本机，不会丢失；其他笔记照常同步。请联系维护者核对仓库历史。",
  "This vault was cloned without its full history, so this device cannot verify who maintains the team. What the team protects stays here for now and is not lost. Run git fetch --unshallow in the vault's folder, then restart Obsidian.": "这个仓库是浅克隆，缺少早先的历史，这台设备无法确认谁在维护团队设置。团队保护的内容先留在本机，不会丢失。请在仓库文件夹里运行 git fetch --unshallow，然后重启 Obsidian。",
  "plugin update waiting for the team manifest": "插件更新暂留本机，等待核对团队清单",
  "{path} was changed by @{login} and has no version from the maintainers; this device keeps it as it is and neither applies nor shares it.": "{path} 被 @{login} 修改，且没有维护者的版本；本设备保留它现在的内容，既不应用也不共享。",
  "Orbit Sync could not check who wrote {path}; this device keeps it as it is until it can.": "Orbit Sync 无法确认 {path} 由谁写入；在能确认之前，本设备保留它现在的内容。",
  "Orbit Sync could not check who wrote {path}; this device keeps the version it ran before the pull until it can.": "Orbit Sync 无法确认 {path} 由谁写入；在能确认之前，本设备保留拉取之前使用的版本。",
  "The files of {plugin} differ from the build that the team's plugin list names; this device keeps the build it ran until the two agree.": "{plugin} 的文件与团队插件清单登记的版本不一致；在两者一致之前，本设备继续使用原来的版本。",
  "Orbit Sync moved {path} to {folder} so Obsidian will not load the unapproved file.": "Orbit Sync 已将 {path} 移到 {folder}，以免 Obsidian 加载未经维护者批准的文件。",
  "Orbit Sync could not move {path} out of the plugin folder; the file is still there. Ask a maintainer before restarting Obsidian.": "Orbit Sync 无法移出插件文件夹里的 {path}，文件仍在原处。重启 Obsidian 前请先联系维护者。",
  "its folder is a link to a place outside the vault": "它所在的文件夹是一个指向仓库之外的链接",
  "{path} has no version from the maintainers; Orbit Sync checks plugin files without it.": "{path} 没有维护者的版本；Orbit Sync 校验插件文件时不使用它。",
  "This shallow clone lacks the history to verify {path}; your settings are unchanged. Run git fetch --unshallow and restart Obsidian.": "浅克隆缺少核对 {path} 所需的历史，设置未变。请运行 git fetch --unshallow 后重启 Obsidian。",
  "{path} has no version from the maintainers; the team settings are not applied until a maintainer commits it.": "{path} 没有维护者的版本；在维护者提交它之前，团队设置不会应用。",
  "this device cannot confirm yet who wrote it": "这台设备暂时无法确认它由谁写入",
  "{plugins} could not be verified and stay off on this device until they can.": "{plugins} 无法验证，在能验证之前在本设备上保持关闭。",
};

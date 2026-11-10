"use strict";

// Orbit Sync's shared Obsidian configuration (team settings) and Orbit Identity's Orbit Sync bootstrap.
module.exports = {
  // Status and settings section
  "Team settings": "团队设置",
  "Team settings are not running.": "团队设置同步未运行。",
  "This vault shares no Obsidian settings ({path} is missing).": "此仓库不共享 Obsidian 设置（缺少 {path}）。",
  "Update Orbit Sync to read the team settings (format {schema}).": "请更新 Orbit Sync 以读取团队设置（格式 {schema}）。",
  "The team settings cannot be read.": "无法读取团队设置。",
  "You maintain the team settings: changes on this device are shared.": "你负责维护团队设置：本设备上的更改会共享给所有人。",
  "This device follows the team settings managed by {maintainers}.": "本设备使用由 {maintainers} 维护的团队设置。",
  "Waiting for Orbit Identity before applying team settings.": "正在等待 Orbit Identity，随后应用团队设置。",
  "Obsidian settings, plugin settings, the sidebar layout, themes, snippets, enabled plugins and plugin builds come from Git. Identity and device bindings stay on this device; read marks and open tabs follow your account.":
    "Obsidian 设置、插件设置、侧栏布局、主题、CSS 片段、启用的插件和插件版本都通过 Git 同步。身份和本机绑定只保存在本设备；已读状态和打开的标签页跟随你的账号。",
  "Could not update {path}: {error}": "无法更新 {path}：{error}",
  "Apply team settings now": "立即应用团队设置",
  "Applies the shared settings again without restarting Obsidian.": "重新应用共享设置，无需重启 Obsidian。",
  "Share this device's plugin settings now": "立即共享本设备的插件设置",
  "Writes the shared part of each plugin's settings to {path}.": "把各插件设置中的共享部分写入 {path}。",
  "Share": "共享",
  // Notices, problems and pending work
  "Team settings are managed by {maintainers}; your change to {file} was undone.": "团队设置由 {maintainers} 维护；你对 {file} 的更改已撤销。",
  "{path} was changed by @{login}, who does not maintain the team settings; the maintainers' version was put back.": "{path} 被不负责团队设置的 @{login} 修改；已恢复维护者的版本。",
  "A change to {path} by @{login} was not applied: only {maintainers} change the team settings.": "@{login} 对 {path} 的修改未应用：团队设置只由 {maintainers} 修改。",
  "Could not put back {path}: {error}": "无法恢复 {path}：{error}",
  "Could not check who changed {path}: {error}": "无法确认 {path} 由谁修改：{error}",
  "{path} stays on this device: only {maintainers} change the team settings.": "{path} 只保留在本设备：团队设置只由 {maintainers} 修改。",
  "{path} keeps changing on this device; Orbit Sync stopped undoing it. Restart Obsidian.": "{path} 在本设备上反复被修改；Orbit Sync 已停止撤销。请重启 Obsidian。",
  "{plugin} keeps changing its shared settings back; Orbit Sync stopped applying them until the shared settings change.": "{plugin} 反复改回其共享设置；在共享设置再次变化前，Orbit Sync 不再应用它们。",
  "Orbit Sync could not restart after an update; Obsidian Git syncs this device again. Restart Obsidian.": "Orbit Sync 更新后未能重新启动；本设备已改由 Obsidian Git 同步。请重启 Obsidian。",
  "Could not read {path}: {error}": "无法读取 {path}：{error}",
  "{path} is invalid ({detail}); team settings are not applied until it is fixed.": "{path} 无效（{detail}）；修复前不会应用团队设置。",
  "Update Obsidian to {version} to use {plugin}.": "请将 Obsidian 更新到 {version} 以使用 {plugin}。",
  "Waiting for the files of {plugins}; they turn on when they arrive.": "正在等待 {plugins} 的文件；同步到后会自动开启。",
  "Could not turn on {plugins}.": "无法开启 {plugins}。",
  "Restart Obsidian to apply the shared app and appearance settings.": "请重启 Obsidian 以应用共享的应用和外观设置。",
  "{path} is not valid JSON; the shared settings of {plugin} are not applied.": "{path} 不是有效的 JSON；未应用 {plugin} 的共享设置。",
  "This device's settings file of {plugin} is not valid JSON; it was left as it is.": "本设备上 {plugin} 的设置文件不是有效的 JSON；已保持原样。",
  "Not shared from {plugin}: {keys} look like a device path or a secret.": "{plugin} 的 {keys} 看起来是本机路径或密钥，未共享。",
  "Could not reload {plugin}: {error}": "无法重新加载 {plugin}：{error}",
  "Reloading {plugins} when you pause.": "将在你停下操作时重新加载 {plugins}。",
  "Updated {plugins} load at the next pause or when Obsidian restarts.": "{plugins} 的更新将在你下次停下操作或重启 Obsidian 时加载。",
  // A member's own appearance (appearance.json overrides)
  "Appearance": "外观",
  "Use the team's appearance": "使用团队外观",
  "This device follows the team's appearance.": "本设备使用团队的外观设置。",
  "This device keeps its own appearance changes ({changes}); the team's appearance applies to everything else.": "本设备保留自己的外观更改（{changes}）；其余外观仍使用团队设置。",
  "snippets turned on: {names}": "开启的 CSS 片段：{names}",
  "snippets turned off: {names}": "关闭的 CSS 片段：{names}",
  "own values for: {keys}": "自定义的设置项：{keys}",
  "Your appearance change stays on this device; the team's appearance still applies to everything else. Orbit Sync settings can reset it.":
    "你的外观更改只保留在本设备；其余外观仍使用团队设置。可在 Orbit Sync 设置中恢复为团队外观。",
  "{path} keeps changing on this device; Orbit Sync stopped writing your appearance changes until the team's appearance changes.":
    "{path} 在本设备上反复被修改；在团队外观再次变化前，Orbit Sync 不再写入你的外观更改。",
  // Feature 11: an account that cannot be found, a plugin update that does not load, a contested .gitignore block.
  "No account is known for this device (Orbit Identity gave none, and Git's e-mail is not a GitHub noreply address). The team settings apply; your changes to the team's files stay on this device, uncommitted.":
    "无法确定本设备的账号（Orbit Identity 没有给出账号，Git 的邮箱也不是 GitHub noreply 地址）。团队设置照常应用；你对团队文件的修改只保留在本设备，不会提交。",
  "{plugin} could not load its update; its previous build runs until the next update arrives.": "{plugin} 的更新无法加载；在下一次更新到来之前，继续运行上一个版本。",
  "Another device keeps rewriting Orbit Sync's block in .gitignore; update Orbit Sync on every maintainer device.": "另一台设备在反复改写 .gitignore 中 Orbit Sync 管理的部分；请在维护者的每台设备上更新 Orbit Sync。",
  // Orbit Identity: Orbit Sync turned on but not loaded
};

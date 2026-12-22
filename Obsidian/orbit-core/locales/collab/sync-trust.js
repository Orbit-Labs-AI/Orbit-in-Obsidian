"use strict";

module.exports = {
  "Orbit Sync could not check {plugin} against the team manifest; the update stays on this device until it can.": "Orbit Sync 暂时无法按团队清单核对 {plugin}，核对前更新只保留在本机。",
  "{plugin} was updated on this device but does not match the team manifest; update the manifest before sharing the build.": "{plugin} 已在本机更新，但与团队清单不符；请先更新清单，再共享这个版本。",
  "plugin update waiting for the team manifest": "插件更新暂留本机，等待核对团队清单",
  "{path} was changed by @{login} and has no version from the maintainers; this device keeps it as it is and neither applies nor shares it.": "{path} 被 @{login} 修改，且没有维护者的版本；本设备保留它现在的内容，既不应用也不共享。",
  "Orbit Sync could not check who wrote {path}; this device keeps it as it is until it can.": "Orbit Sync 无法确认 {path} 由谁写入；在能确认之前，本设备保留它现在的内容。",
  "Orbit Sync could not check who wrote {path}; this device keeps the version it ran before the pull until it can.": "Orbit Sync 无法确认 {path} 由谁写入；在能确认之前，本设备保留拉取之前使用的版本。",
  "{path} has no version from the maintainers; Orbit Sync checks plugin files without it.": "{path} 没有维护者的版本；Orbit Sync 校验插件文件时不使用它。",
  "{path} has no version from the maintainers; the team settings are not applied until a maintainer commits it.": "{path} 没有维护者的版本；在维护者提交它之前，团队设置不会应用。",
  "{plugins} could not be verified and stay off on this device until they can.": "{plugins} 无法验证，在能验证之前在本设备上保持关闭。",
};

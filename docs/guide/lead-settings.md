# Set something for everybody

English | [简体中文](lead-settings.zh-CN.md)

Before changing a setting for the team, read its explanation and the words at the right of the section's heading, which say where the change counts. Even a maintainer can change a setting just for one computer.

## Suggest a setting, or lock it

In Orbit’s settings, find **For the whole team** settings such as **Additional private folder** in **Sync and backup**. Change the value there and Orbit saves it at once; only a maintainer can change it. A **For the whole team** setting affects everyone. On a setting that people can still choose for themselves, a maintainer finds **Set for the team** beside the name; it offers **Suggest for team** and **Lock for team**. Once the team has a value, a line under the row says so and offers **Withdraw team suggestion**.

A suggestion leaves the choice to each person and does not replace a choice someone already made. To follow the team suggestion again, press the arrow beside the setting’s name on that row. A lock makes the setting read-only for members.

## Share the look, the plugins and Obsidian's settings

On a computer using Git, a verified maintainer can open **Team**, find **Team plugin builds** under **Protection rules and signing**, and choose **Review builds**. Enter the plugin ID and the SHA-256 digests for `main.js`, `manifest.json` and, if included, `styles.css`. Choose **Review approval** and compare every digest with a trusted source before confirming. Approval replaces the previous build for this plugin.

To withdraw approval, enter the plugin ID, choose **Review removal** and check the listed files before confirming. Neither action installs or uninstalls a plugin.

## Say what everybody sees first

Any member in the team space can share a board starting point: set up the view, open **More** at the top of the board and choose **Save view…**, or **Save view as…** for an existing view. Give it a name and tick **Show it to everybody in the team**. Others can open it by name without giving up their own views. Only the person who created a shared view can replace, rename or delete it; others save a copy with **Save view as…**.

In **General**, expand **Advanced settings** and find **Window**. Maintainers can edit **Team startup recommendation** separately from their own list, which stays on this device. Only shared notes and views can be recommended. The list opens automatically only on first use without a saved window layout.

On a computer, choose **Offer sidebars to the team**, review the preview, then choose **Offer to team**. Open notes, searches and startup lists stay out of the offer. Members can open **Window layout and tabs** and choose **Apply this layout** or **Keep mine**. **Undo** brings back the previous sidebars.

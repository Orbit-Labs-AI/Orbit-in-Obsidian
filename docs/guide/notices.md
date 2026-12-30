# Be told without being disturbed

English | [简体中文](notices.zh-CN.md)

When Obsidian is not in front, Orbit uses system banners to tell you what waits in your inbox, telling each matter once. When Obsidian is in front, Orbit shows a short notice inside the window instead, and stays silent if you already have that item or the inbox open. Every entry stays in your inbox either way.

## Switch banners on, and test them

On a computer, open Orbit in Obsidian inside Obsidian's settings and go to **Notifications**. **System banners** defaults to **Banners without the text**.

1. Press **Send a test banner** under **Try a banner**, or run **Send a test banner** from the command palette (Cmd+P on macOS, Ctrl+P on Windows and Linux). If the system has not decided yet whether Obsidian may send notifications, Orbit asks for permission first.
2. Click the banner itself to confirm it appeared, or answer **I saw it** or **I didn’t see it** under **Try a banner**. Only your answer or click confirms visibility; if you did not see it, Orbit shows the steps for your system.

The first time Orbit runs on a device, items that already existed count as told so old entries do not arrive as banners all at once.

On a phone or tablet, the operating system shows no banners for Obsidian. **Try a banner** is not shown there; Orbit tells you inside Obsidian instead.

## Choose what may disturb you

Under **Notification events** in **Notifications**, turn off any kind you do not want to hear about: **Task updates**, **New comments**, **Review requests**, or **Agent status alerts**. Items that have two versions waiting for your choice always notify you.

Choose how much appears on a locked screen with **System banners** on this device: **No banners**, **Banners without the text**, or **Banners with the text**. With **Banners without the text**, a banner names the item and who acted without showing written text. Private items show only that something private waits for you, even when **Banners with the text** is selected.

Under **Advanced settings**, choose **Group repeated notifications** to set the interval from 5 to 240 minutes. The default is 30 minutes. For example, if you choose 15 minutes and your agent updates the same task again after 10 minutes, you won’t see another banner. Comments in a thread always use 5 minutes.

Under **Advanced settings**, set **Quiet hours** to **None**, **From 10 pm to 8 am**, or **From 7 pm to 9 am and on weekends**. During quiet hours nothing pops up; once they end, one banner summarizes what arrived while the inbox keeps collecting items as usual.

## When no banner comes

If the system refuses a banner, Orbit shows a notice inside Obsidian explaining why and what to check, leaving every item in the inbox.

- On macOS, open System Settings → Notifications → Obsidian, turn on Allow notifications, choose Banners, and check Focus.
- On Windows, open Settings → System → Notifications, enable Obsidian, and check Do not disturb.
- On Linux, allow Obsidian in your system notification settings and check Do not disturb; Linux has no shared settings page to open directly.

After you allow notifications, run **Send a test banner** again. Once a banner works on this device, Orbit clears the refusal state and sends what could not be shown earlier.

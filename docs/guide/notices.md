# Be told without being disturbed

English | [简体中文](notices.zh-CN.md)

Orbit uses system banners when Obsidian is in the background on a computer. In the foreground, it shows a notice with an **Open** button instead, unless you’re already looking at the item or inbox. You can always check [your inbox](waiting.md) without a banner.

## Switch banners on, and test them

On a computer, open Settings → Orbit in Obsidian → **Notifications**. **System banners** defaults to **Banners without the text**. The first time Orbit runs here, existing items count as already announced.

1. In **Try a banner**, choose **Send a test banner**, or run that command from the command palette (Cmd+P on macOS, Ctrl+P on Windows or Linux). If permission is undecided, Orbit asks first.
2. Click the banner or answer **I saw it** or **I didn’t see it** in settings. Only your click or answer confirms visibility. If you missed it, Orbit suggests what to check.

On phones and tablets Orbit uses notices inside Obsidian. There’s no banner test.

## Choose what may disturb you

Under **Notification events**, [task due reminders](waiting.md#be-reminded-in-time), **Task updates**, **New comments**, **Review requests** and **Agent status alerts** start on. In a shared vault, more switches appear, and people who manage the vault can suggest or lock them. Turning one off silences its alerts without removing inbox entries, and turning it back on won’t replay items silenced while it was off.

Version conflicts bypass these switches, but still follow **System banners** and **Quiet hours** and stay silent while you’re already viewing the inbox or that item. Orbit can also notify you of activity such as a completed task or pull request update, skipping your own actions and duplicate inbox notices.

For a locked screen, choose **No banners**, **Banners without the text** or **Banners with the text**. Even without text, a banner can show an item’s title or note location and who acted. A private item reveals only that something private is waiting, even with text enabled.

In **Advanced settings**, set **Group repeated notifications** from 5 to 240 minutes (default 30). At 15 minutes, a second update to the same task by the same agent after 10 minutes stays quiet. Comments in a thread use 5 minutes. Mentions and tasks given to you get separate alerts. Other arrivals within 3 seconds can share a banner. Orbit may wait up to 2 minutes to combine an agent’s review request with its report.

**Quiet hours** follow you across devices in local time. Choose **None** (default), **From 10 pm to 8 am** or **From 7 pm to 9 am and on weekends**. The inbox keeps collecting items. Orbit pauses notifications and summarizes what arrived when quiet hours end.

## When no banner comes

If the system refuses a banner, Orbit explains why inside Obsidian. Choose **Open the notification settings of the system** if offered, or check manually.

- On macOS, open System Settings → Notifications → Obsidian. Allow notifications, choose Banners and check Focus.
- On Windows, open Settings → System → Notifications. Enable Obsidian and check Do not disturb.
- On Linux, allow Obsidian in your system’s notification settings and check Do not disturb. There’s no single Linux settings page Orbit can open.

Run **Send a test banner** again. Once banners work, Orbit clears the refusal and summarizes missed items.

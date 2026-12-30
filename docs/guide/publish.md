# Put a note on GitHub

English | [简体中文](publish.zh-CN.md)

A pull request puts a file in a branch of a GitHub repository. An issue puts the text in the body of the issue. In either case, you can read what will leave the vault before you send it.

## Before you publish

[Connect your account](github.md#connect-your-account) and open a note that belongs to a [project](projects.md) with a GitHub repository you can write to. Run **Publish this note to GitHub** from the command palette. Check the repository, especially if the project has several.

Orbit checks the note, embedded notes, attachments and linked files before sending. A private, missing or unclassified file stops publication, even if you press Publish. If a file changes, check the new preview first.

Read the **Preview**. Links to other notes become plain words, and mentions lose their `@`. Comments, review lines, hidden Orbit marks, block IDs, queries and local addresses stay out. Look under **Stays here** for what was left out. Tick only the properties and embedded notes you want to include, then read the preview again.

## Publish as a pull request

1. Under **Publish as**, choose **Pull request**. Check **Path in repository** and the list of files. You can include pictures and other attachments here.
2. Choose **New pull request** or one of your open pull requests if offered. Check the title and description. Tick **Replace existing file** only if you mean to replace the file at that path.
3. Read the repository and account on the publish button. Press it to send the files and open or update the pull request.

## Publish as an issue

Choose **Issue** instead. Check the title and read the body in the preview. Attachments don't go with an issue. Press the button that names the repository and your account.

## Publish changes later

Open the note and run the same command. Choose the same repository and form of publication. For an issue, this updates the original. If the text on GitHub has changed, compare it first: publishing replaces the issue body.

If publishing stopped on a branch and the note is unchanged, a line above the preview says which branch it stopped on and offers **Continue last publish** and **Start anew (keeps {branch})**. Both resume immediately unless a file would replace an existing file on GitHub — in that case Orbit first asks you to tick **Replace existing file**. **Start anew (keeps {branch})** also closes out the earlier interrupted attempt. If the note or target changed since, only starting anew is offered.

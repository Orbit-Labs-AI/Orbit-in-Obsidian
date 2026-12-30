# Put a note on GitHub

English | [简体中文](publish.zh-CN.md)

A pull request puts a file in a branch of a GitHub repository. An issue puts the text in the body of the issue. In either case, you can read what will leave the vault before you send it.

## Before you publish

[Connect your account](github.md#connect-your-account) and open a note that belongs to a [project](projects.md) with a GitHub repository you can write to. Run **Publish this note to GitHub** from the command palette. Check the repository, especially if the project has several.

Orbit checks the note, embedded notes, attachments and linked files before sending. A private, missing or unclassified file stops publication, even if you press Publish. If a file changes, check the new preview first.

Read the **Preview**. Links to other notes become plain words, and mentions lose their `@`. Comments, review lines, hidden Orbit marks, block IDs, queries and local addresses stay out. Below the title and publishing options, expand the groups marked with counts to check what was omitted or changed. Select only the properties and embedded notes you want to include, then read the preview again.

## Publish as a pull request

1. Choose **Pull request** beside the preview controls. Check **Path in repository** and expand **Files to send**. You can include pictures and other attachments here.
2. Orbit creates a new pull request by default. If a list appears, choose **New pull request** or one of your open pull requests. Check the title and description. Select **Replace existing file** only if you mean to replace the file at that path.
3. Read the repository and account on the publish button. Press it to send the files and open or update the pull request.

## Publish as an issue

Choose **Issue** instead. Check the title and read the body in the preview. Attachments don't go with an issue. Press the button that names the repository and your account.

## Publish changes later

Open the note and run the same command. Choose the same repository and form of publication. For an issue, this updates the original. If the text on GitHub has changed, compare it first: publishing replaces the issue body.

If publishing stopped on a branch and the note is unchanged, a line above the preview names the branch and offers **Continue last publish** and **Start anew (keeps {branch})**. If a file would replace one that is already on GitHub, select **Replace existing file** first. Starting anew also closes the interrupted attempt. If the note or the target has changed since, you can only start anew.

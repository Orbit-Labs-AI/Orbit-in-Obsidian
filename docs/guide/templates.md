# Begin notes from a template

English | [简体中文](templates.zh-CN.md)

A template is a note you can use again. For a reading log, keep the headings in the template and leave a blank for the book title.

## Make a note from a template

In the command palette choose **New note from a template…**. Pick a template, check the title and folder, then fill in the blanks. Read the preview and check which tasks are selected before you create the note.

To add the same material to a note you have open, choose **Insert a template…**. The text goes at the end of the note, and Orbit adds only template properties the note does not already have.

If you picked the wrong template — or inserted one into an open note — press **Take back** in the message. Orbit moves the new note to the trash or removes the inserted text, and undoes the tasks it created. A note or task that has been edited since is left as it is and named in the result, so your changes are not lost.

## Make a template of your own

Set **Template folder** under **Writing and export** to the folder where you keep your templates. Leave it empty to use the folder set in Obsidian or Templater. If the list is empty, **Add 5 ready-made templates** gives you examples to edit.

To start from a reading log, open it and choose **Save this note as a template…**. Name the template, enter the book title as the words to replace and give the blank a name. Press **Add blank**, then **Save as template**. Every occurrence of that title in the copy becomes a blank.

You can also write the blanks directly in the template. `{{Book}}` asks for a book, while `{{title}}`, `{{date}}` and `{{time}}` fill themselves in. Use `{{date+7d}}` for a week from today. Date offsets take units `d` (days), `w` (weeks), `m` (months) or `y` (years), with an optional format after a colon, such as `{{date+1w:YYYY-MM-DD}}`.

## Let it make tasks or hold a form

Start a checkbox line with `- [ ] {{task}}` and write the task after it. Each time you use the template, clear the checkboxes for tasks you do not want to create. If tasks are switched off, Orbit writes only the note.

To include a form, put the [table and form](live-parts.md) in the template together.

## Give a folder its template

In this build, folder default templates cannot be set in the Settings window (their setting is not placed on a settings page yet). An agent can set the folder-to-template mapping for you. Once a folder has a template, a new empty note you type by hand in Obsidian in a non-root folder opens the template in the insert dialog with its blanks and task list. Notes arriving through sync, Git or another plugin do not trigger it. Orbit skips folders that Templater already handles, and the closest matching folder wins.

## Use templates written for Templater

Orbit reads expressions such as `<% tp.file.title %>` and `<% tp.date.now() %>` and turns simple prompts into blanks. It never runs scripts. The preview warns you about parts that will be left out of the note.

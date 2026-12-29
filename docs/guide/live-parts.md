# Put live parts into a note

English | [简体中文](live-parts.zh-CN.md)

> [!CAUTION]
> An agent drafted this page. A person has not checked it yet.

Keep a reading log in a table and put a form just below it. Each time you stop reading, you can add the book and page without editing the table.

## Insert a block

Paste this example into a note in source mode. Keep the blank line between the table and the block. Open the note in reading view to use the form.

~~~~markdown
| Book | Page |
| --- | --- |
| Dune | 42 |

```orbit
form: Reading log
into: table above
```
~~~~

## Fill a table or make a task with a form

The column names become the fields. Fill them in and press **Add a row to a table**. The new row goes at the end of the table above the form. If you stop halfway, the draft stays on this device.

To make a task each time you start a new reading log, put the task in a [template](templates.md).

## Let a button do something

Read the action beside the button before you press it. Opening the note does nothing on its own. Adding a row takes one press. If an action asks for confirmation, check what will change before you agree.

If Orbit cannot tell whether it added the row, look in the table first. Choose **Already there** if you see it, or **Not there, add again** if it is missing.

## Change or repair a block

Inside an `orbit` code block, start typing a block name in English or Chinese. For example, type `cha` and choose **Chart**. Add a title after `chart:`. On the next line, type `as: b` and choose Bars to complete `as: bars`. Orbit suggests only keys you haven't used yet.

To change the fields, edit the column names. Give each column a different name so that Orbit knows where to put each answer. If the block shows its lines instead of the form, read the message beside the marked line. Use the suggested correction if it fits, or edit the line in source mode.

## How it looks without Orbit

The rows you added are ordinary Markdown. Without Orbit you can still read and edit the table. The form appears as a code block.

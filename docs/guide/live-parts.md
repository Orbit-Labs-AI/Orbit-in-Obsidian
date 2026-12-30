# Put live parts into a note

English | [简体中文](live-parts.zh-CN.md)

Record the book and page when you stop reading. A form below the table adds a row without making you edit the table by hand.

## Insert a block

Type `/` in the note body to choose a block, or paste this example in Source mode. Keep the blank line. Fill in the form in Reading view or Live Preview.

~~~~markdown
| Book | Page |
| --- | --- |
| Dune | 42 |

```orbit
form: Reading log
into: table above
```
~~~~

## Show numbers and charts

For exact entries, keep the table. To compare pages by book, add this separate block directly below the table:

~~~~markdown
```orbit
chart: Reading progress
show: Page
by: Book
as: bars
```
~~~~

A chart shows up to 120 points as bars, lines or a heatmap and reports omissions. For a count instead, use `numbers: Reading log` followed by `show: rows`. You can display up to six numbers or give one a goal. To link to headings, use `contents: Contents` and set the depth with `depth: 2`.

## Fill a table or make a task with a form

The column names become fields. Give each column a distinct name. Press **Add a row to a table** to append your answers. You can undo the addition. If Orbit can’t identify the table or its columns have changed, nothing is written. Unfinished forms stay on this device.

To create a task instead, replace `into: table above` with `does: task.create`. Never use both. The form asks for the required inputs. To choose fields, list them after `ask:`, separated by commas. For a task created once per new log, use a [template](templates.md).

## Let a button do something

Opening the note doesn’t run a button. Read the action beside it before pressing. Adding a row takes one press. If asked to confirm, check the proposed change first.

If Orbit cannot tell whether it added the row, look in the table first. Choose **Already there** if you see it, or **Not there, add again** if it is missing.

## Change or repair a block

Choose **Edit block** from the block menu, or edit the `orbit` block in Source mode. To change form fields, rename the table columns. **Turn into text** replaces the live block with its current text.

Start a block name in English or Chinese. Type `cha`, choose **Chart**, then add a title after `chart:`. On the next line type `as: b` and choose **Bars** to complete `as: bars`. Orbit suggests unused keys.

If the source lines appear instead of the form, read the message beside the marked line. Accept the suggested correction or edit the line yourself.

## How it looks without Orbit

The rows you added are ordinary Markdown. Without Orbit you can still read and edit the table. The form appears as a code block.

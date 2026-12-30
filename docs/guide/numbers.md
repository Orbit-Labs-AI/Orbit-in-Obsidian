# Read your numbers

English | [简体中文](numbers.zh-CN.md)

Run **Open statistics** from the command palette. Choose a period to see how much you wrote and how many tasks you finished. If a total looks wrong, check the daily figures first.

## Open the statistics

Choose 7, 30, 90 or 365 days. If the preceding period of the same length has complete records, Orbit compares the two.

In the page menu, choose **All numbers** → **Customize**. Move, resize, hide or bring back charts, or restore the original layout on this device. Choose **Done** to finish.

To track several figures together, choose **Metric pages** from the page menu, then **New metric page**. Name the page, choose **Add** beside each metric and press **Save page**. A page saves which questions to ask and where to show each answer. Orbit recalculates the answers when you open it. Personal pages stay on this device and never sync to your other devices. Shared pages exist only in a shared vault; only people who can manage the vault can publish or change them, and anyone with access there can view them.

On the saved page, choose **Explain** beside a figure to see the formula, definition version, numerator, denominator and missing data. Under **Forecast**, set the number of items remaining with the minus and plus buttons and choose 28 or 56 days of past task completions. By the **P50 completion** and **P85 completion** dates, 50% and 85% of simulated runs have finished, respectively. They’re estimates, not deadlines.

## Read a chart

In **All numbers**, select the metric name in the daily chart heading to change it. A gap in the line or a blank cell in **Daily details** means it wasn’t measured. Zero means it was measured but nothing counted.

Select a day on the chart or a row in **Daily details** to focus on it. Clear the date at the top to return to the whole period. Use **Copy as CSV** in the page menu to paste the daily rows and headings into a spreadsheet.

Only known values appear as numbers. Other states distinguish a missing denominator, incomplete data with bounds, a disabled source module and an unknown result. Individual figures are private. Totals for several people are hidden when fewer than four count.

On the chart for the past year, darker days mean more of the selected activity. Check the unit: if word counts are missing, you may see notes instead. **Estimated** uses file dates to count changed notes, not words written.

## What is counted, and what isn't

Opening or restarting a vault without editing doesn’t add an empty day to the log.

- Added words include pasted text. Net change subtracts deletions. Replacing a paragraph with one of equal length can add words without increasing the net count. Chinese counts by character. Properties, formatting marks and moved passages don’t count.
- **Writing sources** separates your edits, agent writing and outside changes. Typing in a note created by an agent still counts as your writing. An outside edit alone doesn’t prove an agent wrote it.
- An outside edit from an unknown source that changes more than 200 words in one note at once counts as a bulk change. Smaller changes found in Git history are credited to the author by inference, unless a label or other evidence points to an agent.
- A task counts on its completion date. Reopening it removes it from that day’s total. Archiving it doesn’t.

## See where you work most

**Active folders** ranks up to twelve folders by distinct notes edited. The bars show words added by source. Select a bar to open the folder in the file list.

**Keywords** counts distinct notes on this device, even if a word occurs on several days in one note. A word can qualify in at least three notes or, when you work alone, in a title. Common words are excluded.

# Let something happen by itself

English | [简体中文](automate.zh-CN.md)

Each time you create a task, AlphainO can look through your notes and leave a comment on the task. Set this up on the device where you want the rule to run.

## Make a rule

1. Open **Agents** in Orbit settings. First [connect an API account or your own model server and choose a model](models.md). A Pi subscription can’t run automations. Choose **Add** beside **Automations**.
2. Keep the example or replace it with a request such as “Find my notes about this task and suggest a first step.”
3. Check the model and the account that will pay for the requests, then choose **Turn on**.
4. [Create a task](tasks.md) such as “Plan the next reading session”. Look in its comments for the answer.

## Let work go through fixed steps

Each rule runs in the same order: you create a task, one request starts, AlphainO reads and replies. If you asked for a first step, you decide whether to take it. The reply doesn’t set off another rule.

Private tasks, undoing a change, and tasks made by an agent or another automation don’t start a request. Each rule can start at most 20 requests in 24 hours. A request that can’t start within a day is skipped.

### Set up project approvals

In **Agents**, choose **New** beside **Flow templates**. Name the template and each step. For each step, choose what counts: a direct approval, an approved review or a concluded decision. Use **Add stage** for steps that run in order. In a team workspace, **Add parallel step** puts steps in the same stage. Each approval in that stage needs a different person. Choose **Save template**.

Open **Project approvals** from the list or the project itself. Choose a template and press **Use template**. Editing the template leaves this project on its current version until you choose to upgrade.

For a direct approval, eligible people can select **Approve** or **Send back**. Sending a step back restarts approvals in that stage and the stages after it. If the template lets you grant an exception, choose **Emergency exception**, select a guarded action and enter a reason and an expiry. Orbit creates a follow-up task. An exception cannot override a review, a decision, a step marked **Never allow an exception** or an open conflict.

### Post a project message

First [create a project](projects.md) if you have none. Choose **New message rule** beside **Automatic rules**. Pick a project and an event, enter a title and message, then choose **Create rule**. Each event posts one message. You can also set a reminder. It never approves a step.

## Keep a yes for yourself

An agent can draft a rule, but only you can turn it on. That gives permission for repeated requests without asking you each time. If you change the wording, choose **Turn on** to approve the new request. If the model or account no longer matches, check the new terms and turn the rule on again.

## Stop it, and see what it did

The list shows why a rule skipped its last run. To pause a rule, choose **Change**, leave the text as it is and choose **Turn off**. If you edit the text, the button reads **Turn on** and approves the new request instead. Turning a rule off keeps pending requests from starting. It doesn’t cancel work already handed to AlphainO.

**Delete automation** removes the rule but leaves earlier answers in place. **Undo** brings the rule back turned off.

# Let something happen by itself

English | [简体中文](automate.zh-CN.md)

> [!CAUTION]
> An agent drafted this page. A person has not checked it yet.

Each time you create a task, AlphainO can look through your notes and leave a comment on the task. Set this up on the device where you want the rule to run.

## Make a rule

1. In Orbit settings, open **Agents** and find **Automations**. Choose **Add the first one**, or **Add an automation** if you already have one.
2. Keep the example or replace it with a request such as “Find my notes about this task and suggest a first step.”
3. Check the model and the account that will pay for the requests, then choose **Turn on**.
4. [Create a task](tasks.md) such as “Plan the next reading session”. Look in its comments for the answer.

## Let work go through fixed steps

The sequence is fixed: creating a task starts one request per rule. AlphainO reads and replies. If you asked for a first step, you decide whether to take it. The reply doesn’t set off another rule.

Private tasks, undoing a change, and tasks made by an agent or another automation don’t start a request. Each rule can start at most 20 requests in 24 hours. A request that can’t start within a day is skipped.

## Keep a yes for yourself

An agent can draft a rule, but only you can turn it on. That gives permission for repeated requests without asking you each time. If you change the wording, choose **Turn on** to approve the new request. If the model or account no longer matches, check the new terms and turn the rule on again.

## Stop it, and see what it did

The list shows why a rule skipped its last run. To pause it, choose **Change**, then **Turn off**. This keeps the wording and prevents pending requests from starting. It doesn’t cancel work already handed to AlphainO.

**Delete automation** removes the rule but leaves earlier answers in place. **Undo** brings the rule back turned off.

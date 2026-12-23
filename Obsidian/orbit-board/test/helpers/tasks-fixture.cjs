"use strict";

const { createBoardFixture } = require("./board-test-env.cjs");

const STATUS_CYCLE = Object.freeze(["backlog", "todo", "in-progress", "in-review", "done", "canceled"]);
const PRIORITY_CYCLE = Object.freeze(["none", "low", "medium", "high", "urgent"]);

function syntheticTasks(fixture, count, { owner = "alice" } = {}) {
  const tasks = [];
  for (let index = 0; index < count; index++) {
    const values = {
      title: `Task ${index}`,
      status: STATUS_CYCLE[index % STATUS_CYCLE.length],
      priority: PRIORITY_CYCLE[index % PRIORITY_CYCLE.length],
      owner,
      assignee: index % 3 ? "alice" : "bob",
      rank: (index + 1) * 1024,
      labels: index % 4 ? [] : [`label-${index % 7}`],
      project: index % 5 ? "" : `Project ${index % 3}`,
      parentId: index > 10 && index % 9 === 0 ? `task-${index - 9}` : "",
      blockedBy: index > 10 && index % 13 === 0 ? [`task-${index - 13}`] : [],
      related: index > 10 && index % 17 === 0 ? [`task-${index - 17}`] : [],
      createdAt: new Date(Date.UTC(2026, 9, 1) + index * 3600e3).toISOString(),
    };
    const record = fixture.makeRecord("task", `task-${index}`, values, { heads: [`h-${index}`] });
    record.assignees = [values.assignee];
    tasks.push(record);
  }
  return tasks;
}

function countingTasks(tasks) {
  const counter = { reads: 0 };
  const proxy = new Proxy(tasks, {
    get(target, property, receiver) {
      if (typeof property === "string" && /^\d+$/.test(property)) counter.reads += 1;
      return Reflect.get(target, property, receiver);
    },
  });
  return { proxy, counter };
}

async function tasksFixture(options = {}) {
  return createBoardFixture({ snapshot: { tasks: [] }, ...options });
}

function countCalls(target, name) {
  const counter = { calls: 0 };
  const original = target[name];
  target[name] = function counted(...args) {
    counter.calls += 1;
    return original.apply(this, args);
  };
  counter.restore = () => { target[name] = original; };
  return counter;
}

module.exports = { syntheticTasks, countingTasks, tasksFixture, countCalls };

"use strict";

const field = list => Object.freeze(["operation", ...list]);

const NOTIFY_REQUEST_FIELDS = Object.freeze({
  "notify.review": field(["summary", "paths", "decisions", "tasks", "key", "to", "title", "body", "days", "agent"]),
  "notify.notice": field(["agent", "body", "to", "with", "title", "paths", "decisions", "tasks", "key", "days"]),
  "notify.withdraw": field(["notice"]),
  "notify.list": field([]),
  "notify.stats": field(["days", "refresh", "series", "keywords"]),
  "notify.resend": field(["path"]),
  "notify.read": field(["ids", "read"]),
  "notify.archive": field(["ids"]),
  "notify.restore": field(["ids"]),
  "notify.board": field(["agent", "scope", "kind", "unread", "path", "thread", "order", "limit", "cursor"]),
  "notify.get": field(["agent", "id"]),
  "notify.ack": field(["agent", "ids", "read"]),
  "notify.identities": field(["agent"]),
});

module.exports = { NOTIFY_REQUEST_FIELDS };

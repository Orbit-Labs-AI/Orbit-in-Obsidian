"use strict";

const ERROR_NAME_MAX_CHARS = 60;
const ERROR_CODE_MAX_CHARS = 60;
const ERROR_MESSAGE_MAX_CHARS = 500;
const ERROR_STACK_MAX_CHARS = 2000;

const cut = (value, limit) => (value.length > limit ? `${value.slice(0, limit - 1)}…` : value);

function errorFields(error) {
  if (!error || typeof error !== "object") return { message: cut(String(error), ERROR_MESSAGE_MAX_CHARS) };
  const fields = {
    name: cut(String(error.name || "Error"), ERROR_NAME_MAX_CHARS),
    message: cut(String(error.message || ""), ERROR_MESSAGE_MAX_CHARS),
  };
  if (error.code !== undefined) fields.code = cut(String(error.code), ERROR_CODE_MAX_CHARS);
  if (typeof error.stack === "string") fields.stack = cut(error.stack, ERROR_STACK_MAX_CHARS);
  return fields;
}

module.exports = {
  ERROR_NAME_MAX_CHARS,
  ERROR_CODE_MAX_CHARS,
  ERROR_MESSAGE_MAX_CHARS,
  ERROR_STACK_MAX_CHARS,
  errorFields,
};

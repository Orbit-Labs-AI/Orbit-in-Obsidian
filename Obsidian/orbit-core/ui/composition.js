"use strict";

const INPUT_METHOD_KEY_CODE = 229;

const composingKey = event => Boolean(event?.isComposing || event?.keyCode === INPUT_METHOD_KEY_CODE);

const typingModal = Modal => class TypingModal extends Modal {
  onEscapeKey(event) { if (!composingKey(event)) super.onEscapeKey(event); }
};

module.exports = { composingKey, typingModal };

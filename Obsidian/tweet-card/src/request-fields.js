'use strict';

const field = (list) => Object.freeze(['operation', ...list]);

const CARDS_REQUEST_FIELDS = Object.freeze({
  'cards.switch': field(['path', 'line', 'card']),
  'cards.resize': field(['path', 'line', 'width']),
  'cards.refresh': field(['path']),
});

module.exports = { CARDS_REQUEST_FIELDS };

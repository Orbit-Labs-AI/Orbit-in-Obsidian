'use strict';

const fields = (list) => Object.freeze(['operation', ...list]);

const CARDS_REQUEST_FIELDS = Object.freeze({
  'cards.switch': fields(['path', 'line', 'card']),
  'cards.resize': fields(['path', 'line', 'width']),
  'cards.refresh': fields(['path']),
});

module.exports = { CARDS_REQUEST_FIELDS };

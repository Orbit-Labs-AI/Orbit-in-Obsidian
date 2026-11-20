"use strict";
// Compatibility i18n facade for Orbit PDF (whose src/ remains untouched).
const i18n = require("../../orbit-core/runtime/i18n");
const common = require("../../orbit-core/locales/personal/common");
const uiDialogs = require("../../orbit-core/locales/personal/ui-dialogs");
const pdf = require("../../orbit-core/locales/personal/pdf");

i18n.registerCatalogs([common, uiDialogs, pdf]);

module.exports = i18n;

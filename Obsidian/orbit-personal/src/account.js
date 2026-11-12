"use strict";
// Orbit Personal: the account. The upstream suite reads a GitHub login from the vault's Git repository; a personal vault
// has one person and no repository, so every record carries the same fixed name on every device. Nothing derives it
// from the machine (two devices of one person would otherwise become two people), and nothing asks for it.
const { t } = require("@upstream/orbit-collab-core/i18n");

const ACCOUNT = "me";
// The name the account shows when the record service first registers it: "Me" in the interface language of that moment.
const label = () => t("Me");

module.exports = { ACCOUNT, label };

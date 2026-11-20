"use strict";

/**
 * Shared suite-agnostic store path helpers (month bucketing and state file naming).
 */

const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const STATE_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const DEVICE_SEG = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
const EXTENSION = /^[a-z]+$/;
const STATE_FILE = /^([a-z][a-z0-9]*(?:-[a-z0-9]+)*)--([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)\.([a-z]+)$/;

function withinFolder(path, folder) {
  return typeof path === "string" && typeof folder === "string" && folder !== "" && (path === folder || path.startsWith(`${folder}/`));
}

function monthOf(at) {
  const time = at instanceof Date ? at.getTime() : typeof at === "number" ? at : typeof at === "string" ? Date.parse(at) : NaN;
  if (!Number.isFinite(time)) return "";
  try {
    const month = new Date(time).toISOString().slice(0, 7);
    return MONTH.test(month) ? month : "";
  } catch {
    return "";
  }
}

function monthFolder(name) {
  return MONTH.test(String(name || ""));
}

function validStateName(name) {
  return typeof name === "string" && name.length <= 32 && STATE_NAME.test(name);
}

function validDeviceId(device) {
  return typeof device === "string" && device.length <= 64 && DEVICE_SEG.test(device);
}

function stateFileIn(folder, name, device, extension = "json") {
  if (!validStateName(name)) throw new Error(`Invalid state file name ${name}.`);
  if (!validDeviceId(device)) throw new Error(`Invalid device ID ${device}.`);
  if (typeof extension !== "string" || !EXTENSION.test(extension)) throw new Error(`Invalid state file extension ${extension}.`);
  return `${folder}/${name}--${device}.${extension}`;
}

function parseStateFile(fileName) {
  const match = STATE_FILE.exec(String(fileName || ""));
  if (!match || match[1].length > 32 || match[2].length > 64) return null;
  return { name: match[1], device: match[2], extension: match[3] };
}

module.exports = {
  MONTH,
  withinFolder,
  monthOf,
  monthFolder,
  validStateName,
  validDeviceId,
  stateFileIn,
  parseStateFile,
};

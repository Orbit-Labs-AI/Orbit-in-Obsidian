"use strict";

const textBytes = (text) => {
  const value = text.endsWith("\r\n") ? `${text.slice(0, -2)}\n` : text;
  if (typeof Buffer !== "undefined") return Buffer.byteLength(value, "utf8");
  return new TextEncoder().encode(value).length;
};

function packedIds({ file, index, body }) {
  try {
    const head = JSON.parse(index), pack = JSON.parse(body), records = pack.events || pack.records;
    const whole = file.endsWith(`/${pack.id}.json`) && head.id === pack.id && head.count === records.length && head.bytes === textBytes(body);
    return whole ? records.map(record => record.id) : [];
  } catch { return []; }
}

module.exports = { packedIds, textBytes };

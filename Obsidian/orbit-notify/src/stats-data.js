"use strict";
const requestErrors = () => require("../../orbit-core/runtime/request-errors");
const RANGES = Object.freeze([7, 30, 90, 365]);
const unloading = () => Object.assign(new Error("Orbit Notify is unloading."), { code: "ORBIT_STATS_STOPPED" });

class Stats {
  statsEngine() {
    if (!this.statsRuntime) this.statsRuntime = new (require("./stats-engine").StatsEngine)(this, this.statsOptions || {});
    return this.statsRuntime;
  }
  statsData(options = {}) { return this.active ? this.statsEngine().load(options) : Promise.reject(unloading()); }
  statsBackfill(options = {}) { return this.active ? this.statsEngine().backfill(options) : Promise.reject(unloading()); }
  dropStats() {
    const engine = this.statsRuntime;
    this.statsRuntime = null;
    if (!engine) return;
    engine.dispose();
    require("../../orbit-collab-core/stats").releaseTermIndexes();
  }
  async statsRequest(input) {
    const { validLogin } = require("../../orbit-core/runtime/login"), refuse = msg => requestErrors().requestRefusal(msg, "INVALID_ARGUMENT");
    const days = input.days === undefined ? 30 : input.days;
    if (!RANGES.includes(days)) throw refuse("days must be 7, 30, 90 or 365.");
    if (input.refresh !== undefined && typeof input.refresh !== "boolean") throw refuse("refresh must be true or false.");
    if (input.keywords !== undefined && typeof input.keywords !== "boolean") throw refuse("keywords must be true or false.");
    if (input.series !== undefined && (typeof input.series !== "string" || (input.series !== "" && !validLogin(input.series)))) throw refuse("series must be a member's login.");
    const result = await this.statsData({ days, refresh: input.refresh === true });
    return require("./stats-build").statsView(result, { series: input.series === undefined ? null : input.series, keywords: input.keywords !== false });
  }
}
module.exports = { Stats };

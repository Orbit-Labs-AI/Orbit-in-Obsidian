"use strict";

const requestErrors = () => require("../../orbit-core/runtime/request-errors");

const STATS_FIELDS = Object.freeze(["operation", "days", "refresh", "series", "keywords"]);
const STATS_REQUEST_RANGES = Object.freeze([7, 30, 90, 365]);

const unloadingError = () => Object.assign(new Error("Orbit Notify is unloading."), { code: "ORBIT_STATS_STOPPED" });

class Stats {
  statsEngine() {
    if (!this.statsRuntime) {
      const { StatsEngine } = require("./stats-engine");
      this.statsRuntime = new StatsEngine(this, this.statsOptions || {});
    }
    return this.statsRuntime;
  }

  statsData(options = {}) {
    if (!this.active) return Promise.reject(unloadingError());
    return this.statsEngine().load(options);
  }

  statsBackfill(options = {}) {
    if (!this.active) return Promise.reject(unloadingError());
    return this.statsEngine().backfill(options);
  }

  dropStats() {
    const engine = this.statsRuntime;
    this.statsRuntime = null;
    if (!engine) return;
    engine.dispose();
    require("../../orbit-collab-core/stats").releaseTermIndexes();
  }

  async statsRequest(input) {
    const { validLogin } = require("../../orbit-core/runtime/login");
    const days = input.days === undefined ? 30 : input.days;
    if (!STATS_REQUEST_RANGES.includes(days)) throw requestErrors().requestRefusal("days must be 7, 30, 90 or 365.", "INVALID_ARGUMENT");
    if (input.refresh !== undefined && typeof input.refresh !== "boolean") throw requestErrors().requestRefusal("refresh must be true or false.", "INVALID_ARGUMENT");
    if (input.keywords !== undefined && typeof input.keywords !== "boolean") throw requestErrors().requestRefusal("keywords must be true or false.", "INVALID_ARGUMENT");
    if (input.series !== undefined && (typeof input.series !== "string" || (input.series !== "" && !validLogin(input.series)))) throw requestErrors().requestRefusal("series must be a member's login.", "INVALID_ARGUMENT");
    const result = await this.statsData({ days, refresh: input.refresh === true });
    const { statsView } = require("./stats-build");
    return statsView(result, { series: input.series === undefined ? null : input.series, keywords: input.keywords !== false });
  }
}

module.exports = { Stats, STATS_FIELDS };

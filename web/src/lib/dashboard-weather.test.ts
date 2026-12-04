import test from "node:test";
import assert from "node:assert/strict";
import { selectDashboardWeatherJob } from "./dashboard-weather.ts";

const job = {
  kind: "job",
  start: "2026-12-02T09:00:00-05:00",
  siteAddress: "101 Jobsite Lane, Terre Haute, IN 47802",
} as const;

test("selects the earliest addressed job by instant, independent of other work and input order", () => {
  const sameHourLater = { ...job, start: "2026-12-02T09:00:00-06:00" };
  assert.equal(selectDashboardWeatherJob([
    sameHourLater,
    { ...job, start: "2026-12-02T04:00:00-05:00", kind: "visit" },
    { ...job, start: "2026-12-02T07:00:00-05:00", siteAddress: " " },
    { ...job, start: "invalid" },
    job,
  ]), job);
});

test("does not choose a site without an addressed scheduled job", () => {
  assert.equal(selectDashboardWeatherJob([{ ...job, start: null }, { ...job, siteAddress: null }]), null);
});

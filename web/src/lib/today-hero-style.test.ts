import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  TODAY_HERO_STYLES,
  isTodayHeroStyle,
  parseTodayHeroStyle,
  resolveTodayHeroStyle,
} from "./today-hero-style.ts";

describe("today hero style preference", () => {
  it("defaults to plain (canonical frame) for missing or invalid values", () => {
    assert.equal(parseTodayHeroStyle(null), "plain");
    assert.equal(parseTodayHeroStyle(undefined), "plain");
    assert.equal(parseTodayHeroStyle(""), "plain");
    assert.equal(parseTodayHeroStyle("neon-gradient"), "plain");
  });

  it("accepts exactly the four Settings options", () => {
    assert.deepEqual(
      TODAY_HERO_STYLES.map((style) => style.id),
      ["plain", "job-photo", "photo-strip", "status"],
    );
    for (const style of TODAY_HERO_STYLES) assert.equal(isTodayHeroStyle(style.id), true);
    assert.equal(isTodayHeroStyle("PLAIN"), false);
    assert.equal(parseTodayHeroStyle("job-photo"), "job-photo");
    assert.equal(parseTodayHeroStyle("status"), "status");
  });

  it("photo styles fall back to plain without a real job photo", () => {
    assert.equal(resolveTodayHeroStyle("job-photo", false), "plain");
    assert.equal(resolveTodayHeroStyle("photo-strip", false), "plain");
    assert.equal(resolveTodayHeroStyle("job-photo", true), "job-photo");
    assert.equal(resolveTodayHeroStyle("photo-strip", true), "photo-strip");
  });

  it("plain and status never need a photo", () => {
    assert.equal(resolveTodayHeroStyle("plain", false), "plain");
    assert.equal(resolveTodayHeroStyle("status", false), "status");
  });
});

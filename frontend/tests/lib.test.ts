// Unit tests for the pure UI helpers in src/lib. Run with Node's built-in
// runner (no extra deps): `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";

import { WR_MIN_GAMES, wrArrow, wrStatus } from "../src/lib/winrate.ts";
import { kdaRatio, kpPct, mmss, perMin, teamLabel } from "../src/lib/format.ts";
import { daysAgoISO, effectiveSince } from "../src/lib/date.ts";

test("wrStatus: small samples never read as a trend", () => {
  assert.equal(wrStatus(100, WR_MIN_GAMES - 1), "neutral");
  assert.equal(wrStatus(0, 1), "neutral");
  assert.equal(wrStatus(null, 50), "neutral");
});

test("wrStatus: thresholds once the sample is credible", () => {
  assert.equal(wrStatus(55, WR_MIN_GAMES), "pos");
  assert.equal(wrStatus(45, WR_MIN_GAMES), "neg");
  assert.equal(wrStatus(50, 40), "neutral");
});

test("wrArrow follows wrStatus", () => {
  assert.equal(wrArrow(70, 10), "▲");
  assert.equal(wrArrow(30, 10), "▼");
  assert.equal(wrArrow(70, 1), "");
});

test("kdaRatio", () => {
  assert.equal(kdaRatio(3, 0, 5), "Perfect");
  assert.equal(kdaRatio(3, 2, 5), "4.00");
});

test("kpPct", () => {
  assert.equal(kpPct(2, 3, 10), "50%");
  assert.equal(kpPct(2, 3, 0), "—");
});

test("mmss pads seconds", () => {
  assert.equal(mmss(65), "1:05");
  assert.equal(mmss(0), "0:00");
});

test("perMin", () => {
  assert.equal(perMin(300, 1200), "15.0");
  assert.equal(perMin(undefined, 1200), "—");
  assert.equal(perMin(300, 0), "—");
});

test("teamLabel", () => {
  assert.equal(teamLabel(null), "(unknown)");
  assert.equal(teamLabel({ name: "G2 Esports", tag: "G2" }), "G2 Esports (G2)");
  assert.equal(teamLabel({ name: "G2 Esports", tag: null }), "G2 Esports");
});

test("effectiveSince keeps the narrower window", () => {
  const floor = daysAgoISO(30);
  assert.equal(effectiveSince(undefined, 30), floor);
  assert.equal(effectiveSince("2000-01-01", 30), floor);
  assert.equal(effectiveSince("2999-01-01", 30), "2999-01-01");
});

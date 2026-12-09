import test from "node:test";
import assert from "node:assert/strict";
import {
  DEMO_AS_OF,
  DEMO_PREVIOUS_DAY,
  FEED_IDLE_MS,
  describeFeed,
} from "../src/shared/feed.js";
import { makeSampleQuotes } from "../src/server/sample.js";
import {
  startWebSocket,
  getFeedStatus,
  getTopGainersLosers,
  getMarketBreadth,
} from "../src/server/smartapi/stream.js";

process.env.TICKRADAR_DEMO = "1";
test("feed clock tracks provider receipt, not reads or exchange time", () => {
  for (const source of ["ANGEL", "FYERS"] as const) {
    assert.deepEqual(describeFeed(source, null, 500), {
      source,
      state: "waiting",
      asOf: null,
    });
    assert.equal(
      describeFeed(source, 10, 10 + FEED_IDLE_MS - 1).state,
      "receiving",
    );
    const stale = describeFeed(source, 10, 10 + FEED_IDLE_MS);
    assert.equal(stale.state, "stale");
    assert.equal(stale.asOf, new Date(10).toISOString());
  }
  assert.deepEqual(describeFeed("SAMPLE", 1000), {
    source: "SAMPLE",
    state: "demo",
    asOf: DEMO_AS_OF,
  });
});

test("parallel starts and reads reproduce the same 30 invented daily quotes", async () => {
  await Promise.all(Array.from({ length: 12 }, () => startWebSocket()));
  const a = getTopGainersLosers(0);
  assert.equal(a.totalTracked, 30);
  const rows = makeSampleQuotes();
  assert.equal(new Set(rows.map((r) => r.symbol)).size, 30);
  assert.deepEqual(getFeedStatus(), a.feed);
  await startWebSocket();
  assert.deepEqual(getTopGainersLosers(0), a);
  assert.ok(a.gainers.length && a.losers.length);
  assert.ok(
    a.gainers.every(
      (r, i) => r.chp > 0 && (!i || a.gainers[i - 1].chp >= r.chp),
    ),
  );
  assert.ok(
    a.losers.every((r, i) => r.chp < 0 && (!i || a.losers[i - 1].chp <= r.chp)),
  );
  assert.equal(a.gainers.length + a.losers.length, 26);
  assert.equal(getTopGainersLosers(1).gainers.length, 1);
  assert.equal(
    getTopGainersLosers(10, { universe: "watchlist", symbols: [] })
      .totalTracked,
    0,
  );
  const single = getTopGainersLosers(10, {
    universe: "watchlist",
    symbols: ["TCS"],
  });
  assert.equal(single.totalTracked, 1);
  assert.equal(single.losers[0].symbol, "TCS-EQ");
  assert.equal(single.gainers.length, 0);
});

test("breadth and history agree with scanner and never invent unavailable sessions", async () => {
  await startWebSocket();
  for (const date of [undefined, DEMO_PREVIOUS_DAY]) {
    const b = getMarketBreadth(date);
    const r = getTopGainersLosers(0, { date });
    assert.equal(b.total, 30);
    assert.equal(b.advances, r.gainers.length);
    assert.equal(b.declines, r.losers.length);
    assert.equal(b.total, b.advances + b.declines + b.unchanged);
    assert.equal(b.ratio, b.advances / b.declines);
    assert.ok(!("pcr" in b));
  }
  assert.notDeepEqual(
    getTopGainersLosers(0).gainers,
    getTopGainersLosers(0, { date: DEMO_PREVIOUS_DAY }).gainers,
  );
  assert.equal(getMarketBreadth("2025-04-06").ratio, null);
  assert.equal(getMarketBreadth("2025-04-06").total, 0);
  assert.equal(getTopGainersLosers(10, { date: "2025-04-06" }).totalTracked, 0);
  assert.equal(getTopGainersLosers(10, {}, "weekly").totalTracked, 0);
});

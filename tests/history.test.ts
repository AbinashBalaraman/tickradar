import test from "node:test";
import assert from "node:assert/strict";
import { parseDailyHistory } from "../src/server/history.js";
const withBars = (bars: unknown[]) =>
  JSON.stringify({ version: 1, series: [{ symbol: "TCS-EQ", bars }] });
test("accepts chronological snapshots, rejects malformed data atomically", () => {
  const ok = [
    ["2025-04-01", 100],
    ["2025-04-02", 101],
  ];
  assert.deepEqual(parseDailyHistory(withBars(ok)).get("TCS-EQ"), [
    { date: "2025-04-01", close: 100 },
    { date: "2025-04-02", close: 101 },
  ]);
  for (const bad of [
    [ok[1], ok[0]],
    [ok[0], ok[0]],
    [ok[0], ["2025-04-31", 100]],
    [ok[0], ["2025-04-02", -3]],
    [ok[0], ["2025-04-02", "101"]],
    [ok[0]],
  ])
    assert.throws(() => parseDailyHistory(withBars(bad)));
  assert.throws(() => parseDailyHistory('{"version":4,"series":[]}'));
});

import test from "node:test";
import assert from "node:assert/strict";
import { demoWarmup, ema, rsi } from "../src/server/technicals.js";
test("EMA seeds at the SMA and requires a complete period", () => {
  assert.equal(ema([2, 4], 3), null);
  assert.equal(ema([2, 4, 6, 10], 3), 7);
  assert.equal(ema(Array(200).fill(15), 200), 15);
});
test("Wilder RSI warmup, neutral, monotone and a smoothed reversal", () => {
  assert.equal(rsi(Array(14).fill(1)), null);
  assert.equal(rsi(Array(15).fill(1)), 50);
  assert.equal(rsi([1, 2, 3], 2), 100);
  assert.equal(rsi([3, 2, 1], 2), 0);
  assert.ok(Math.abs(rsi([1, 2, 3, 1], 2)! - 100 / 3) < 1e-9);
});
test("teaching series reproduce positive warmup prices independently per symbol", () => {
  const a = demoWarmup("SYN-A", 100);
  assert.equal(a.length, 220);
  assert.ok(a.every((n) => n > 0));
  assert.deepEqual(a, demoWarmup("SYN-A", 100));
  assert.notDeepEqual(a, demoWarmup("SYN-B", 100));
});

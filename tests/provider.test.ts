import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import {
  getFeedStatus,
  getQuantitativeScreenerData,
  startWebSocket,
  getTopGainersLosers,
} from "../src/server/smartapi/stream.js";

// No live network or credentials. The provider adapter sees synthetic HTTP
// responses, exercising the real polling/startup/generation isolation code.
test("provider failure, success, and source switch do not invent or mix quotes", async (t) => {
  delete process.env.ANGEL_API_KEY;
  process.env.FYERS_ACCESS_TOKEN = "local-test-placeholder";
  let next: () => Promise<Response>;
  let calls = 0;
  t.mock.method(globalThis, "fetch", () => {
    calls++;
    return next();
  });
  const demo = async () => {
    process.env.TICKRADAR_DEMO = "1";
    await startWebSocket();
  };
  const provider = async () => {
    delete process.env.TICKRADAR_DEMO;
    await startWebSocket();
  };
  t.after(demo);

  next = async () => new Response("unavailable", { status: 503 });
  await provider();
  await turn();
  assert.equal(getFeedStatus().state, "waiting");
  assert.equal(getTopGainersLosers(0).totalTracked, 0);
  await provider(); // UI poll must not restart the provider timer or fabricate data
  assert.equal(calls, 1);
  await demo();
  assert.equal(getTopGainersLosers(0).totalTracked, 30);

  const tmp = await mkdtemp(join(tmpdir(), "tickradar-history-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const file = join(tmp, "owned-history.json");
  await writeFile(
    file,
    JSON.stringify({
      version: 1,
      series: [
        {
          symbol: "TCS-EQ",
          bars: [
            ["2025-04-01", 99],
            ["2025-04-02", 101],
            ["2099-01-01", 999],
          ],
        },
      ],
    }),
  );
  process.env.TICKRADAR_DAILY_HISTORY_FILE = file;
  next = async () =>
    Response.json({
      s: "ok",
      d: [
        { n: "NSE:TCS-EQ", v: { lp: 102, pc: 100 } },
        { n: "NSE:SBIN-EQ", v: { lp: -10, pc: 100 } },
        { n: "NSE:INFY-EQ", v: {} },
      ],
    });
  await provider();
  await turn();
  assert.equal(getFeedStatus().state, "receiving");
  assert.ok(getFeedStatus().asOf);
  const r = getTopGainersLosers(0);
  assert.equal(r.totalTracked, 1);
  assert.equal(r.gainers[0].chp, 2);
  let historical = getTopGainersLosers(0, { date: "2025-04-02" });
  for (let i = 0; i < 100 && !historical.totalTracked; i++) {
    await sleep(5);
    historical = getTopGainersLosers(0, { date: "2025-04-02" });
  }
  const [technical] = getQuantitativeScreenerData({});
  assert.equal(technical.indicatorSource, "local daily closes");
  assert.equal(technical.indicatorAsOf, "2025-04-02");
  assert.equal(technical.indicatorBars, 2);
  assert.equal(technical.rsi, null);
  assert.equal(technical.ema200, null);
  assert.equal(technical.isAboveEma20, null);
  assert.equal(getQuantitativeScreenerData({ rsiMin: 0 }).length, 0);
  assert.equal(historical.gainers[0].ltp, 101);
  assert.equal(historical.historySource, "operator reference file");
  assert.equal(
    getTopGainersLosers(0).gainers[0].ltp,
    102,
    "history must not overwrite the quote",
  );
  assert.equal(getTopGainersLosers(0, {}, "weekly").totalTracked, 0);
  await demo();

  let finish!: (res: Response) => void;
  next = () => new Promise((resolve) => (finish = resolve));
  await provider();
  assert.equal(getFeedStatus().state, "waiting");
  await demo();
  finish(
    Response.json({
      s: "ok",
      d: [{ n: "NSE:OUTDATED-EQ", v: { lp: 200, pc: 100 } }],
    }),
  );
  await turn();
  assert.equal(getFeedStatus().state, "demo");
  const snap = getTopGainersLosers(0);
  assert.equal(snap.totalTracked, 30);
  assert.ok(!snap.gainers.some((r) => r.symbol === "OUTDATED-EQ"));
});

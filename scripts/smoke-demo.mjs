// npm run build && npm run test:smoke. No broker calls or fixed port required.
import { smokeUI } from "./smoke-ui.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
const child = spawn(process.execPath, ["build/server.cjs", "--serve"], {
  env: { ...process.env, HOST: "127.0.0.1", PORT: "0", TICKRADAR_DEMO: "1" },
  stdio: ["ignore", "pipe", "inherit"],
});
const closed = once(child, "exit");
const controller = new AbortController();
const timeout = setTimeout(() => {
  controller.abort();
  child.kill();
}, 15000);
try {
  let port;
  for await (const line of createInterface({ input: child.stdout })) {
    const match = line.match(/listening on port (\d+)/);
    if (match) {
      port = match[1];
      break;
    }
  }
  assert.ok(port, "Server must bind a loopback port");
  const base = "http://127.0.0.1:" + port;
  const read = async (path) => {
    const res = await fetch(base + path, { signal: controller.signal });
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get("cache-control"), "no-store");
    return res.json();
  };
  const feed = await read("/api/status/data-source");
  assert.deepEqual(feed, {
    source: "SAMPLE",
    state: "demo",
    asOf: "2025-04-03T10:00:00.000Z",
  });
  const movers = await read("/api/smartapi/live-gainers-losers?limit=0");
  const breadth = await read("/api/smartapi/market-breadth");
  assert.equal(movers.gainers.length, breadth.advances);
  assert.equal(movers.losers.length, breadth.declines);
  assert.equal(breadth.total, 30);
  assert.deepEqual(movers.feed, feed);
  const screened = await read("/api/smartapi/screener");
  assert.equal(screened.length, 30);
  assert.ok(screened.every(s => s.indicatorSource === "synthetic demo" && s.indicatorAsOf === "2025-04-03" &&
    s.indicatorBars === 223 && s.rsi >= 0 && s.rsi <= 100 && s.ema200 > 0));
  assert.deepEqual(await read("/api/smartapi/screener?rsi_min=65"), screened.filter(s => s.rsi >= 65));
  assert.equal((await fetch(base + "/api/smartapi/screener?rsi_min=102")).status, 400);
  assert.equal((await read("/api/fyers/status")).reachable, false);
  assert.equal((await read("/api/smartapi/status")).reachable, false);
  assert.equal(
    (
      await fetch(base + "/api/smartapi/sync-symbols", {
        method: "POST",
        signal: controller.signal,
      })
    ).status,
    409,
  );
  const html = await (
    await fetch(base + "/live", { signal: controller.signal })
  ).text();
  const asset = html.match(/<script[^>]+src="(\/assets\/[^"]+)"/)?.[1];
  assert.ok(asset, "Deep route returns built HTML");
  assert.equal(
    (await fetch(base + asset, { signal: controller.signal })).status,
    200,
  );
  const clientBundle = await (await fetch(base + asset)).text();
  await smokeUI(base, html, clientBundle);
  console.log(
    `Built demo: ${breadth.total} stocks, ${breadth.advances} up / ${breadth.declines} down / ${breadth.unchanged} unchanged. Local SPA, assets and API OK.`,
  );
} finally {
  clearTimeout(timeout);
  child.kill();
  await closed;
}

// Exercises the shipped React bundle with a DOM and the real local HTTP server.
// jsdom is not a layout engine: this deliberately does not assert pixels.
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { JSDOM, VirtualConsole } from "jsdom";

export async function smokeUI(base, html, bundle) {
  const errors = [];
  let failStatus = false,
    failBreadth = false;
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => errors.push(e.message));
  const mount = () => {
    const dom = new JSDOM(html, {
      url: base,
      runScripts: "outside-only",
      pretendToBeVisual: true,
      virtualConsole: vc,
      beforeParse(w) {
        w.localStorage.setItem("tickradar_watchlist", "[]");
        Object.assign(w, {
          TextEncoder,
          TextDecoder,
          Request,
          Response,
          Headers,
          AbortController,
          AbortSignal,
        });
        w.fetch = (input, options) => {
          const url = new URL(
            typeof input === "string" ? input : input.url,
            base,
          );
          assert.equal(url.origin, base, "No external requests in demo");
          if (
            (failStatus && url.pathname === "/api/status/data-source") ||
            (failBreadth && url.pathname === "/api/smartapi/market-breadth")
          ) {
            return Promise.resolve(
              new Response("unavailable", { status: 503 }),
            );
          }
          return fetch(url, options);
        };
      },
    });
    dom.window.eval(bundle);
    return dom;
  };
  const until = async (fn, label) => {
    for (let i = 0; i < 200; i++) {
      if (fn()) return;
      await pause(10);
    }
    assert.fail("Timeout: " + label + "; errors: " + errors.join("; "));
  };
  const dom = mount();
  try {
    const doc = dom.window.document;
    const body = () => doc.body.textContent;
    const btn = (name) =>
      [...doc.querySelectorAll("button")].find(
        (b) => b.textContent.trim() === name,
      );
    await until(
      () => body().includes("13 Adv") && body().includes("4 unchanged"),
      "homepage breadth",
    );
    assert.ok(
      body().includes("Prices are invented") &&
        body().includes("Demo · not live"),
    );
    doc.querySelector('a[href="/live"]').click();
    await until(() => btn("Previous demo session"), "rendered scanner");
    assert.equal(btn("weekly").disabled, true);
    btn("Previous demo session").click();
    await until(
      () => body().includes("Historical data for 2025-04-02"),
      "historical scanner",
    );
    btn("Return to latest snapshot").click();
    await until(
      () =>
        btn("Previous demo session") &&
        !body().includes("Historical data for 2025-04-02"),
      "latest snapshot",
    );
    const universe = doc
      .querySelector('option[value="watchlist"]')
      .closest("select");
    universe.value = "watchlist";
    universe.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    await until(
      () => body().includes("No gainers tracked for this selection."),
      "empty watchlist",
    );
  } finally {
    dom.window.close();
  }

  failStatus = true;
  failBreadth = true;
  const unavailable = mount();
  try {
    const body = () => unavailable.window.document.body.textContent;
    await until(
      () =>
        body().includes("Market breadth unavailable.") &&
        body().includes("Feed status unavailable"),
      "503 fallback",
    );
    assert.ok(!body().includes("13 Adv"));
    assert.ok(!body().includes("Demo · not live"));
  } finally {
    unavailable.window.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    "Built React UI: pulse → scanner → prior session → latest → empty watchlist; failed status and breadth do not claim live observations.",
  );
}

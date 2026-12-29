# TickRadar: ship a trustworthy scanner first

**Baseline:** [public source at bfdb963](https://github.com/AbinashBalaraman/tickradar/tree/bfdb963b3ca0e289f9c60cdbae4fdfe741bf292d). This is a repository/code-path review and offline product test, **not** customer research or a certification of a broker connection.

## User and proposed release boundary

A student, developer, or portfolio reviewer should be able to open the app without an account and explain a sector move: “How many tracked prices rose? Relative to which session? Was it a real observation?” An operator evaluating authorized feeds needs to tell a working connection from cached, fictional, or absent prices. The repo currently has six screens but only one sufficiently grounded product loop: explore breadth → narrow the universe → inspect movers → compare sessions → export. This branch makes that loop reliable. It does **not** launch a trading terminal.

## Architecture and evidence

| Path at baseline | Failure and user impact | Implemented boundary |
| --- | --- | --- |
| Express request → stream startup → source timers and shared global map | Normal UI reads stopped fallback timers, regenerated random prices and could race startup. Angel's pre-seed published fabricated positive last prices before a real tick; FYERS invented historical reference values. Quote source by itself was not evidence of receipt. | Source generation IDs, single-flight startup and guarded callbacks. Reset data on transition; accept validated price/close pairs; local synthetic generator used only in demo. Exercise late provider results and provider failure using intercepted HTTP. |
| Symbol discovery → background third-party candles → live map | Startup fetched history for the entire symbol list from a third-party website, blending reference closes and quote values. No entitlement check or bounded user-selected universe. | Remove the implicit third-party crawl. Optional validated, size-limited local JSON archive; fail closed on malformed input and ignore late loads. Fetch legacy broker intraday reference data only when explicitly enabled. Archive never substitutes for a current quote. |
| Quotes → rankings and breadth → React | Sorting and slicing both ends of a short list produced duplicates and mislabeled positive or flat rows as losers. An empty watchlist yielded the whole universe. A/D was labeled put/call ratio; a missing trading date silently reused an older close. | Aggregate only observed quotes; partition by sign before limiting; exact-date history only; no made-up PCR and no finite A/D ratio with zero declines. Use one request for the home breadth card and sector grid. |
| Backend status → React → CSV | The sidebar fetched once. A successful poll was labeled as a recent quote; exported sample rows were named “Live.” Institutional and chart previews looked measured; fictional deals named real institutions. | Shared typed status with a fixture clock or feed-level receipt time, explicit waiting/stale/unavailable UI, poll cleanup, timestamp/source in CSV, and clear simulated feature boundaries. Demo deal dates are fixed and institutions fictional. |
| Vite and Express packaging | A server bundle and map lived beside client assets in the static directory. Install/start scripts rebuilt unnecessarily. No executable regression suite. | Keep server-only build separate from public `dist/`; explicit build once; repeatable logic, provider, reference-file and built-app checks. |

## Acceptance evidence

- On the fixed snapshot: **30 = 13 advancing + 13 declining + 4 unchanged**. Full lists are disjoint; a single losing symbol never appears among gainers. Repeated concurrent initialization remains the same dataset.
- Blank key path and forced-demo overrides require no account. Explicit demo blocks broker status and symbol sync. A 503 produces no manufactured broker quotes. After an accepted quote a stale clock is distinguishable from a waiting source; late old-provider results cannot alter a later demo.
- Historical selection uses its own prior close. A weekend with no exact bar has no observations. The synthetic broker test loads an operator-provided file and verifies its older close does not replace the current quote.
- Full production build, loopback HTTP shell/assets/API and **actual built React bundle in jsdom**: home → scanner → previous session → latest → empty watchlist. Simulated failed requests show “unavailable” rather than healthy figures. See `npm test` and `npm run test:smoke`.
- A visual Chromium pass was attempted, but this review environment lacked a working browser binary and its official download was unavailable. jsdom does not verify layout, touch input, CSS or pixels. No actual broker credentials, data calls or trades were used.

## Remaining priorities, with ship gates

1. **Before any credential-enabled deployment:** independent review of authentication, legacy SDK/transitive dependency advisories, broker-mandated client metadata and operator-only route access; verify a supported provider API and subscription entitlements. Do not expose the current symbol-sync/status handlers publicly with credentials. The demo is the supported release target.
2. **Before a “live” data-quality claim:** record exchange-event timestamps and per-symbol age, market/session calendars, split adjustments and gaps; test real provider payloads with consent. Current status measures last receipt across the feed, not traded time. Reference files assume consecutive trading sessions. The checked-in index memberships are snapshots, not a maintained constituent service.
3. **Before marketing technicals/F&O/volume:** ingest instrument-specific authorized candles/volumes/OI, define formulas against independent fixtures, gate controls by field availability, and expose per-metric provenance. The screener now calculates daily Wilder RSI and SMA-seeded EMAs from dated local closing prices, or from clearly identified fictional demo history. RVOL, circuit flags, open interest and several sparklines remain illustrations or heuristics. Do not use them as exchange measurements.
4. **Before mobile release:** browser screenshot and touch/accessibility checks, keyboard navigation/focus in drawers, robust blocked/corrupt local storage handling, and provider-disconnect rehearsals. Production load/reconnect and change-of-session behavior remain unbenchmarked.

## Primary references used

[React effects and fetch cleanup](https://react.dev/reference/react/useEffect), [Node's test runner](https://nodejs.org/api/test.html), [Vite's backend integration](https://vite.dev/guide/backend-integration), [Angel One SDK examples](https://github.com/angel-one/smartapi-javascript), [jsdom's documented scope](https://github.com/jsdom/jsdom). The upstream source, not its marketing copy or a deployed demo, is the evidence for the findings above.

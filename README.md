# TickRadar

An educational NSE equity scanner built with React, TypeScript, Vite, Tailwind CSS and Express. Its default, **no-key demo** lets you explore a fixed example universe: 30 symbols, 13 advances, 13 declines and 4 unchanged prices. The symbols are familiar; the prices and transactions are invented. No account or broker connection is needed.

## Run the demo

Use Node.js 22.14+ and npm. Install the locked dependencies once. From a fresh checkout with no credentials:

```sh
npm ci
npm run dev
```

Open **http://localhost:3100**. If the machine already has broker credentials, set `TICKRADAR_DEMO=1` in a local `.env` to force the demo. The scanner, its bundled UI and its local API do not need an internet connection after installation; following an external chart link does.

1. Start on **Market Pulse**. Breadth counts only the selected feed’s observed equities, not the whole exchange. The A/D ratio is unavailable when nobody declined; it is not an options put/call ratio.
2. Open **Live Movers**. Gainers and losers are disjoint, sorted for the selected metric. Use price tiers, symbol search, a universe or a watchlist. An empty watchlist has no matches.
3. Select **Previous demo session** to compare against the previous fictional daily close. The sample contains reportable sessions for 2 and 3 April 2025 (IST), not a historical market archive. Other dates and unsupported timeframes do not borrow a daily result and relabel it.
4. Export CSV from the scanner. Each row includes its source, the feed timestamp and the requested historical date, if any.

## Data contract and limits

| What you see | What it means |
| --- | --- |
| Demo · not live | A fixed synthetic snapshot, timestamped 3 April 2025 at 15:30 IST. Refreshing does not move prices or advance this time. |
| Waiting | A broker source has not delivered a valid quote yet. |
| Receiving | The server received a valid quote from this provider within the last 60 seconds. This is **not** the exchange trade time; individual symbols may be older. |
| Stale | No valid provider quote received for at least 60 seconds. Cached observations are not proof that the market is open. |
| Feed unavailable | The UI could not verify the feed. Do not assume displayed values are current. |

For separate quote access, the existing Angel One and FYERS adapters use server-side configuration (see `.env.example`). Their live availability, entitlement and rate limits must be checked with the relevant provider. The demo and automated tests require no secrets and do not verify those integrations. Do not publish a credential-enabled instance without a separate access-control, dependency and data-licensing review.

**Illustrations, not measured market signals:** RVOL estimates, approximate circuit bands, F&O open interest/classifications, whale deals and generated chart previews are educational examples. None should be treated as verified exchange disclosures, broker-grade indicators or recommendations. A broker source badge describes the equity feed, not these demonstrations.

### Optional local daily history, no web scraping

The server does not crawl a finance website in the background. For **broker-mode** historical comparisons you may point `TICKRADAR_DAILY_HISTORY_FILE` at a local UTF-8 JSON file containing daily closes you are entitled to use (8 MiB maximum). Each symbol must have strictly increasing dates and positive finite prices, e.g. `{"version":1,"series":[{"symbol":"TCS-EQ","bars":[["2025-04-01",100],["2025-04-02",103]]}]}`. Use consecutive trading sessions; the app does not validate an exchange holiday calendar. Quotes and reference data stay separate. A missing date, insufficient look-back or invalid file does not generate a price. Historical comparisons only include symbols with observations in the active feed. Weekly/monthly views additionally require the file to include the current IST session. The built-in demo ignores this file.

Legacy Angel session-open comparisons can optionally request minute candles with `TICKRADAR_INTRADAY_HISTORY=1` after verifying your broker entitlement; they are **not rolling-window returns**. FYERS does not have those candles in this adapter. Without appropriate history, those views may return no rows.

## Check and serve the build

```sh
npm run lint       # TypeScript
npm test           # Feed states, deterministic data, historical sessions, rankings
npm run build      # Public frontend in dist/; server bundle separately in build/
npm run test:smoke # Starts the built app briefly on loopback in demo mode
npm start          # Serves the existing build (run build first)
```

The server accepts `PORT` (default 3100) and optional `HOST`; use `HOST=127.0.0.1` to bind only to your computer. Changes are local until you choose to publish.

## Core read endpoints

- `GET /api/status/data-source`: `source`, `state` and `asOf` (ISO UTC or null).
- `GET /api/smartapi/market-breadth`: observed counts, nullable A/D ratio, sector aggregates and quote-feed provenance.
- `GET /api/smartapi/live-gainers-losers`: ranked lists, matched universe size and feed provenance. Supports date, symbol, universe, timeframe, limit and price filters.
- `GET /api/smartapi/screener`: Wilder RSI(14) and SMA-seeded EMA20/50/200 on closed sessions. Each row reports the indicator source, last date and number of closes. Demo uses 220 synthetic warm-up closes plus the three fixed closes, not exchange history. Broker mode uses only supplied daily closes strictly before the current IST date, never live or future bars. Metrics without enough bars are null; bounded RSI rules exclude them.
- `GET /api/smartapi/fno-buildup`: educational illustration, not measured positioning.

See [product and architecture audit](docs/PRODUCT-AUDIT.md) for baseline evidence, verified paths and release gates.

## Implementation references

- [React: effect cleanup and avoiding fetch races](https://react.dev/reference/react/useEffect)
- [Angel One’s official JavaScript SDK](https://github.com/angel-one/smartapi-javascript)
- [jsdom project and its limitations](https://github.com/jsdom/jsdom)
- [Node.js test runner](https://nodejs.org/api/test.html)
- [Vite backend integration](https://vite.dev/guide/backend-integration)

[MIT license](LICENSE). Educational use only; not investment advice.

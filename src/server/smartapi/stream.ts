import { demoWarmup, ema, rsi as dailyRSI } from "../technicals.js";
import { loadDailyHistory, type DailyBar } from "../history.js";
import {
  DEMO_AS_OF,
  DEMO_PREVIOUS_DAY,
  describeFeed,
  type QuoteSource,
} from "../../shared/feed.js";
import { makeSampleQuotes } from "../sample.js";
import { WebSocketV2 } from "smartapi-javascript";
import { getSession, readCreds } from "./client.js";
import { loadSmartApiSymbols, type SmartApiSymbol } from "./symbols.js";
import { fetchQuotes } from "../fyers/client.js";
import { isSymbolInUniverse, type UniverseType } from "../indices.js";
import { computeFnoIntelligence } from "./fno.js";
import { NIFTY_50_TICKERS } from "../constants.js";

interface TickerState {
  symbol: string;
  token: string;
  ltp: number;
  close: number; // previous day close (from WebSocket)
  chp: number; // daily % change
  weeklyBase?: number; // close price ~5 trading days ago
  monthlyBase?: number; // close price ~22 trading days ago
  chp_weekly?: number;
  chp_monthly?: number;
  base1m?: number; // first 1-min bar close of today (session open)
  base5m?: number;
  base15m?: number;
  base30m?: number;
  base1h?: number;
  baseYtd?: number; // first close of the calendar year
  chp1m?: number;
  chp5m?: number;
  chp15m?: number;
  chp30m?: number;
  chp1h?: number;
  chp_ytd?: number;
}

const liveState = new Map<string, TickerState>();

// Map token -> symbol for quick lookup
const tokenToSymbol = new Map<string, string>();

// All NSE equity tokens loaded from Scrip Master
let allEquityTokens: SmartApiSymbol[] = [];

export let activeLiveSource: QuoteSource = "SAMPLE";
let receivedAt: number | null = null;
let generation = 0;
let initialized = false;
let connecting: Promise<void> | null = null;
export const getFeedStatus = () => describeFeed(activeLiveSource, receivedAt);
function beginFeed(source: QuoteSource) {
  generation++;
  initialized = true;
  activeLiveSource = source;
  receivedAt = null;
  liveState.clear();
  historicalBarsMap.clear();
  if (source !== "SAMPLE" && process.env.TICKRADAR_DAILY_HISTORY_FILE) {
    void installHistory(process.env.TICKRADAR_DAILY_HISTORY_FILE, generation);
  }
  if (intradayBaseTimer) {
    clearInterval(intradayBaseTimer);
    intradayBaseTimer = null;
  }
  if (fyersInterval) {
    clearInterval(fyersInterval);
    fyersInterval = null;
  }
  return generation;
}
let webSocket: any = null;
let wsFailedRecently = false;
let fyersInterval: ReturnType<typeof setInterval> | null = null;
let intradayBaseTimer: ReturnType<typeof setInterval> | null = null;

// Timeframe → change field + required base field
type NumericTickerKey = Exclude<keyof TickerState, "symbol" | "token">;
const TF_CHP: Record<string, NumericTickerKey> = {
  "1m": "chp1m",
  "5m": "chp5m",
  "15m": "chp15m",
  "30m": "chp30m",
  "1h": "chp1h",
  daily: "chp",
  weekly: "chp_weekly",
  monthly: "chp_monthly",
  ytd: "chp_ytd",
};

const TF_BASE: Record<string, NumericTickerKey> = {
  "1m": "base1m",
  "5m": "base5m",
  "15m": "base15m",
  "30m": "base30m",
  "1h": "base1h",
  daily: "close",
  weekly: "weeklyBase",
  monthly: "monthlyBase",
  ytd: "baseYtd",
};

// NSE circuit limit bands (per-stock band is published daily by NSE; we
// approximate by snapping |chp| to the nearest standard band).
const CIRCUIT_LIMITS = [2, 5, 10, 20];

function detectCircuit(
  chp: number,
): { limit: number; direction: "upper" | "lower"; locked: boolean } | null {
  const abs = Math.abs(chp);
  for (const limit of CIRCUIT_LIMITS) {
    if (abs >= limit - 0.4 && abs <= limit + 0.6) {
      return {
        limit,
        direction: chp > 0 ? "upper" : "lower",
        locked: Math.abs(abs - limit) < 0.06,
      };
    }
  }
  return null;
}

// ─── Load All NSE Equity Tokens ──────────────────────────────────────────────
async function loadAllEquityTokens(): Promise<SmartApiSymbol[]> {
  const masterMap = await loadSmartApiSymbols();
  const master = Array.from(masterMap.values());
  const equities = master.filter(
    (item) => item.exch_seg === "NSE" && item.symbol.endsWith("-EQ"),
  );

  // Sort Nifty 50 to the front so they get fetched in the first batch
  const niftySet = new Set(NIFTY_50_TICKERS);
  equities.sort((a, b) => {
    const aTick = a.symbol.replace("-EQ", "");
    const bTick = b.symbol.replace("-EQ", "");
    const aNifty = niftySet.has(aTick);
    const bNifty = niftySet.has(bTick);
    if (aNifty && !bNifty) return -1;
    if (!aNifty && bNifty) return 1;
    return 0;
  });

  console.log(
    `[stream] Loaded ${equities.length} NSE equity tokens from Scrip Master (Nifty 50 prioritized)`,
  );

  return equities;
}

// Reference history is explicit operator input, never an automatic third-party crawl.
const historicalBarsMap = new Map<string, DailyBar[]>();
async function installHistory(filename: string, current: number) {
  try {
    const history = await loadDailyHistory(filename);
    if (current !== generation) return;
    for (const [symbol, bars] of history) historicalBarsMap.set(symbol, bars);
  } catch {
    if (current === generation)
      console.warn(
        "[history] Reference file unavailable or invalid; serving quotes without history.",
      );
  }
}

async function fetchIntradayBases(): Promise<void> {
  if (activeLiveSource !== "ANGEL") return;
  const { fetchHistory } = await import("./client.js");
  const today = new Date().toISOString().slice(0, 10);
  const current = generation;
  const targets = allEquityTokens.slice(0, 60); // Nifty 50 + buffer
  console.log(
    `[stream] Fetching intraday bases (1m/5m/15m/30m/1h) for ${targets.length} symbols with rate limiting (3 req/s)...`,
  );

  let ok = 0;
  for (const sym of targets) {
    try {
      if (current !== generation) return;
      // Fetch ONE_MINUTE bars for today (single call returns all minute candles for the day)
      const bars = await fetchHistory("NSE", sym.token, today, today, "1M");
      if (current !== generation) return;
      const prev = liveState.get(sym.token);
      if (prev && bars && bars.length > 0) {
        prev.base1m = bars[0].close;
        if (bars.length >= 5) prev.base5m = bars[4].close;
        if (bars.length >= 15) prev.base15m = bars[14].close;
        if (bars.length >= 30) prev.base30m = bars[29].close;
        if (bars.length >= 60) prev.base1h = bars[59].close;
      }
      ok++;
    } catch {
      // Skip failed symbols quietly
    }
    // 350ms delay strictly adheres to SmartAPI's 3 requests/sec rate limit
    await new Promise((r) => setTimeout(r, 350));
  }

  console.log(
    `[stream] ✓ Intraday bases fetched for ${ok}/${targets.length} symbols within rate limits`,
  );
}

// ─── Mock Market Data ────────────────────────────────────────────────────────
function startMockMarketData() {
  if (initialized && activeLiveSource === "SAMPLE") return;
  beginFeed("SAMPLE");
  for (const [i, quote] of makeSampleQuotes().entries()) {
    liveState.set(quote.token, quote);
    historicalBarsMap.set(quote.symbol, [
      {
        date: "2025-04-01",
        close: Math.round(quote.close * (1 + ((i % 5) - 2) / 100) * 100) / 100,
      },
      { date: DEMO_PREVIOUS_DAY, close: quote.close },
      { date: DEMO_AS_OF.slice(0, 10), close: quote.ltp },
    ]);
  }
  console.log(
    "[stream] Loaded fixed educational sample. No live market prices.",
  );
}

// ─── Fyers Polling ───────────────────────────────────────────────────────────
function startFyersPolling() {
  if (fyersInterval) return;
  console.log("[stream] Starting Fyers polling feed for live scanner...");
  const current = beginFeed("FYERS");

  const symbols = [
    "RELIANCE",
    "TCS",
    "INFY",
    "HDFCBANK",
    "ICICIBANK",
    "SBIN",
    "BHARTIARTL",
    "ITC",
    "LT",
    "KOTAKBANK",
    "HCLTECH",
    "AXISBANK",
    "ASIAPAINT",
    "MARUTI",
    "SUNPHARMA",
    "TATASTEEL",
    "ULTRACEMCO",
    "WIPRO",
    "TITAN",
    "ADANIENT",
    "NTPC",
    "POWERGRID",
    "BAJFINANCE",
    "M&M",
    "TATAELXSI",
    "ONGC",
    "JSWSTEEL",
    "COALINDIA",
    "HINDALCO",
    "TATAMOTORS",
  ];
  const fyersSymbols = symbols.map((sym) => `NSE:${sym}-EQ`);

  let polling = false;
  const poll = async () => {
    if (polling || generation !== current) return;
    polling = true;
    try {
      const res = await fetchQuotes(fyersSymbols);
      if (generation !== current || res?.s !== "ok" || !Array.isArray(res.d))
        return;
      for (const quote of res.d) {
        if (typeof quote?.n !== "string") continue;
        const symbol = quote.n.replace(/^NSE:/, "");
        const ltp = quote.v?.lp,
          close = quote.v?.pc;
        if (
          !Number.isFinite(ltp) ||
          !Number.isFinite(close) ||
          ltp <= 0 ||
          close <= 0
        )
          continue;
        liveState.set(symbol, {
          symbol,
          token: symbol,
          ltp,
          close,
          chp: (100 * (ltp - close)) / close,
        });
        receivedAt = Date.now();
      }
    } catch (err) {
      console.error("[stream] Fyers live polling error:", err);
    } finally {
      polling = false;
    }
  };

  poll();
  fyersInterval = setInterval(poll, 3000);
}

// ─── Fallback ────────────────────────────────────────────────────────────────
function startFallback() {
  if (process.env.FYERS_ACCESS_TOKEN) {
    startFyersPolling();
  } else {
    startMockMarketData();
  }
}

// ─── WebSocket for ALL 2000+ Stocks ──────────────────────────────────────────
export async function startWebSocket() {
  if (process.env.TICKRADAR_DEMO === "1") {
    startMockMarketData();
    return;
  }
  if (!process.env.ANGEL_API_KEY?.trim() || wsFailedRecently) {
    startFallback();
    return;
  }
  if (connecting) return connecting;
  if (webSocket) return;
  connecting = connectAngel().finally(() => {
    connecting = null;
  });
  return connecting;
}

async function connectAngel() {
  let session: any = null;
  try {
    session = await getSession();
  } catch (err) {
    console.error(
      "[stream] Cannot start WebSocket: getSession error. Falling back.",
    );
    startFallback();
    wsFailedRecently = true;
    setTimeout(() => {
      wsFailedRecently = false;
    }, 60_000);
    return;
  }

  if (!session) {
    console.error(
      "[stream] Cannot start WebSocket: No active session. Falling back.",
    );
    startFallback();
    wsFailedRecently = true;
    setTimeout(() => {
      wsFailedRecently = false;
    }, 60_000);
    return;
  }
  const { apiKey, clientCode } = readCreds();

  if (!clientCode || !session.jwtToken || !session.feedToken) {
    console.error(
      "[stream] Missing credentials or tokens for WebSocket. Falling back.",
    );
    startFallback();
    wsFailedRecently = true;
    setTimeout(() => {
      wsFailedRecently = false;
    }, 60_000);
    return;
  }

  try {
    // Load ALL NSE equity tokens
    allEquityTokens = await loadAllEquityTokens();
    const tokens: string[] = [];

    for (const item of allEquityTokens) {
      tokens.push(item.token);
      tokenToSymbol.set(item.token, item.symbol);
    }

    console.log(
      `[stream] Starting WebSocket for ${tokens.length} NSE EQ symbols...`,
    );

    webSocket = new WebSocketV2({
      jwttoken: session.jwtToken,
      apikey: apiKey,
      clientcode: clientCode,
      feedtype: session.feedToken,
    });

    await webSocket.connect();
    console.log("[stream] ✓ SmartAPI WebSocketV2 Connected.");
    const current = beginFeed("ANGEL");

    // Subscribe in chunks (Angel allows up to ~1000 tokens per subscribe call)
    const CHUNK_SIZE = 800;
    for (let i = 0; i < tokens.length; i += CHUNK_SIZE) {
      const chunk = tokens.slice(i, i + CHUNK_SIZE);
      const req = {
        correlationID: `sub_${i}`,
        action: 1, // Subscribe
        mode: 2, // Quote Mode (LTP + close_price)
        exchangeType: 1, // NSE
        tokens: chunk,
      };
      webSocket.fetchData(req);
      console.log(
        `[stream] Subscribed to chunk ${i / CHUNK_SIZE + 1}: ${chunk.length} tokens`,
      );
    }

    webSocket.on("tick", (receiveData: any[]) => {
      if (generation !== current) return;
      if (Array.isArray(receiveData)) {
        for (const data of receiveData) {
          const token = String(data.token);
          const symbol = tokenToSymbol.get(token) || token;
          const prev = liveState.get(token) || {
            symbol,
            token,
            ltp: 0,
            close: 0,
            chp: 0,
          };

          // Angel WebSocket sends prices multiplied by 100
          const ltp =
            data.last_traded_price !== undefined
              ? data.last_traded_price / 100
              : prev.ltp;
          const close =
            data.closed_price !== undefined
              ? data.closed_price / 100
              : prev.close;

          if (
            data.last_traded_price === undefined ||
            !Number.isFinite(ltp) ||
            !Number.isFinite(close) ||
            ltp <= 0 ||
            close <= 0
          )
            continue;
          receivedAt = Date.now();
          let chp = prev.chp;
          if (ltp > 0 && close > 0) {
            chp = ((ltp - close) / close) * 100;
          }

          liveState.set(token, { ...prev, symbol, ltp, close, chp });
        }
      }
    });

    webSocket.on("error", (err: any) => {
      console.error("[stream] WebSocket Error:", err);
    });

    webSocket.on("close", () => {
      console.log("[stream] WebSocket closed. Reconnecting in 30s...");
      webSocket = null;
      wsFailedRecently = true;
      startFallback();
      setTimeout(() => {
        wsFailedRecently = false;
        startWebSocket();
      }, 30_000);
    });

    // Optional broker history is off by default; daily reference files are local.
    if (process.env.TICKRADAR_INTRADAY_HISTORY !== "1") return;
    // Fetch intraday session-open bases (1m/5m/15m/30m/1h + YTD), refresh hourly
    fetchIntradayBases().catch((err) => {
      console.error("[stream] Failed to fetch intraday bases:", err);
    });
    if (!intradayBaseTimer) {
      intradayBaseTimer = setInterval(
        () => {
          fetchIntradayBases().catch((err) => {
            console.error("[stream] Intraday base refresh failed:", err);
          });
        },
        60 * 60 * 1000,
      );
    }
  } catch (err: any) {
    console.error("[stream] WebSocket setup error:", err?.message || err);
    webSocket = null;
    wsFailedRecently = true;
    startFallback();
    setTimeout(() => {
      wsFailedRecently = false;
    }, 60_000);
  }
}

// ─── Public API: Get Top Gainers/Losers ──────────────────────────────────────
export interface LiveScanFilters {
  rsi_min?: number;
  rsi_max?: number;
  volume_min?: number;
  price_min?: number;
  price_max?: number;
  sort?: "percent" | "value";
  circuit?: "upper" | "lower" | "none";
  universe?: UniverseType | "watchlist" | "all";
  symbols?: string[];
  date?: string; // YYYY-MM-DD for historical scan
  rvol?: "2x" | "5x" | "10x" | "none";
  gap?: "gap_up" | "gap_down" | "none";
}

/** A date without a stored candle is unavailable, not the prior session relabelled. */
function forSession(rows: TickerState[], date?: string): TickerState[] {
  if (!date) return rows;
  return rows.flatMap((s) => {
    const bars = historicalBarsMap.get(s.symbol);
    const idx = bars?.findIndex((bar) => bar.date === date) ?? -1;
    if (!bars || idx < 1) return [];
    const ltp = bars[idx].close,
      close = bars[idx - 1].close;
    return [{ ...s, ltp, close, chp: (100 * (ltp - close)) / close }];
  });
}

export function getMarketBreadth(date?: string) {
  const all = forSession(
    Array.from(liveState.values()).filter((x) => x.ltp > 0 && x.close > 0),
    date,
  );

  let advances = 0;
  let declines = 0;
  let unchanged = 0;

  for (const s of all) {
    if (s.chp > 0) advances++;
    else if (s.chp < 0) declines++;
    else unchanged++;
  }

  const sectorsDef: { id: UniverseType; name: string }[] = [
    { id: "nifty50", name: "Nifty 50" },
    { id: "banknifty", name: "Bank Nifty" },
    { id: "niftyit", name: "Nifty IT" },
    { id: "niftyauto", name: "Nifty Auto" },
    { id: "niftypharma", name: "Nifty Pharma" },
    { id: "niftymetal", name: "Nifty Metal" },
    { id: "fno", name: "F&O Only" },
  ];

  const sectors = sectorsDef.map((sec) => {
    const secStocks = all.filter((s) => isSymbolInUniverse(s.symbol, sec.id));
    let sumChp = 0;
    let secAdv = 0;
    let secDec = 0;

    for (const s of secStocks) {
      sumChp += s.chp;
      if (s.chp > 0) secAdv++;
      else if (s.chp < 0) secDec++;
    }

    const total = secStocks.length;
    const avgChp = total > 0 ? sumChp / total : 0;
    return {
      id: sec.id,
      name: sec.name,
      avgChp,
      advances: secAdv,
      declines: secDec,
      total,
    };
  });

  return {
    total: all.length,
    advances,
    declines,
    unchanged,
    ratio: declines > 0 ? advances / declines : null,
    feed: getFeedStatus(),
    sectors,
    isHistorical: Boolean(date),
    historicalDate: date,
  };
}

export function getTopGainersLosers(
  limit: number = 10,
  filters: LiveScanFilters = {},
  timeframe: string = "daily",
) {
  // Filter out illiquid/untracked stocks (must have LTP and close > 0)
  let all = Array.from(liveState.values()).filter(
    (x) => x.ltp > 0 && x.close > 0.5 && Math.abs(x.chp) <= 500,
  );

  all = forSession(all, filters.date);

  // Custom Symbols or Watchlist Filter
  if (
    filters.universe === "watchlist" ||
    (filters.symbols && filters.symbols.length > 0)
  ) {
    const symSet = new Set(
      (filters.symbols || []).map((s) =>
        s.replace("-EQ", "").trim().toUpperCase(),
      ),
    );
    all = all.filter((stock) =>
      symSet.has(stock.symbol.replace("-EQ", "").trim().toUpperCase()),
    );
  } else {
    // Apply Universe Filter (Nifty 50, Bank Nifty, IT, Auto, F&O, etc.)
    const universe = filters.universe || "all";
    if (universe !== "all") {
      all = all.filter((stock) =>
        isSymbolInUniverse(stock.symbol, universe as UniverseType),
      );
    }
  }

  // RVOL Filter (Relative Volume simulation)
  if (filters.rvol && filters.rvol !== "none") {
    const minMult = filters.rvol === "10x" ? 10 : filters.rvol === "5x" ? 5 : 2;
    all = all.filter((s) => Math.abs(s.chp) * 0.8 >= minMult * 0.5);
  }

  // Gap Up / Gap Down Filter
  if (filters.gap && filters.gap !== "none") {
    if (filters.gap === "gap_up") {
      all = all.filter((s) => (s.base1m || s.ltp) > s.close * 1.01);
    } else if (filters.gap === "gap_down") {
      all = all.filter((s) => (s.base1m || s.ltp) < s.close * 0.99);
    }
  }

  // An imported history is a dated archive. Without the current trading session
  // the look-back would describe the wrong period, so leave it unavailable.
  const tf =
    !filters.date && Object.hasOwn(TF_CHP, timeframe) ? timeframe : "daily";
  const baseKey = TF_BASE[tf];
  if (tf === "weekly" || tf === "monthly") {
    const offset = tf === "weekly" ? 5 : 22;
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    all = all.flatMap((row) => {
      const bars = historicalBarsMap.get(row.symbol);
      if (!bars?.length || bars.at(-1)?.date !== today) return [];
      const base = bars.at(-offset - 1)?.close;
      return base ? [{ ...row, [baseKey]: base }] : [];
    });
  }
  const chpFor = (x: TickerState): number => {
    if (filters.date || tf === "daily") return x.chp;
    const base = x[baseKey] as number | undefined;
    return base ? (100 * (x.ltp - base)) / base : 0;
  };

  // Only include stocks with a valid base for the selected timeframe
  if (!filters.date) {
    if (tf === "weekly") {
      all = all.filter((x) => x.weeklyBase && x.weeklyBase > 0);
    } else if (tf === "monthly") {
      all = all.filter((x) => x.monthlyBase && x.monthlyBase > 0);
    } else if (tf !== "daily") {
      all = all.filter((x) => (x[baseKey] as number | undefined) !== undefined);
    }
  }

  // Apply price filters
  if (filters.price_min || filters.price_max) {
    all = all.filter((stock) => {
      if (filters.price_min && stock.ltp < filters.price_min) return false;
      if (filters.price_max && stock.ltp > filters.price_max) return false;
      return true;
    });
  }

  // Circuit filter (based on daily % change)
  if (filters.circuit && filters.circuit !== "none") {
    all = all.filter(
      (s) => detectCircuit(s.chp)?.direction === filters.circuit,
    );
  }

  // Sort by % change or ₹ value change
  const sortKey = (x: TickerState) =>
    filters.sort === "value"
      ? x.ltp -
        (filters.date ? x.close : (x[baseKey] as number | undefined) || x.close)
      : chpFor(x);
  all.sort((a, b) => sortKey(b) - sortKey(a));

  const mapStock = (stock: TickerState) => {
    const change = chpFor(stock);
    const base =
      tf === "daily" || filters.date
        ? stock.close
        : (stock[baseKey] as number | undefined) || stock.close;
    const changeValue = stock.ltp - base;

    const bars = historicalBarsMap
      .get(stock.symbol)
      ?.filter((b) => !filters.date || b.date <= filters.date);
    const sparkline =
      bars && bars.length >= 2
        ? bars.slice(-8).map((b) => b.close)
        : [
            base,
            base * (1 + change * 0.003),
            base * (1 + change * 0.006),
            stock.ltp,
          ];

    return {
      symbol: stock.symbol,
      ltp: stock.ltp,
      close: base,
      chp: change,
      changeValue,
      circuit: detectCircuit(stock.chp),
      sparkline,
    };
  };

  const actualLimit = limit <= 0 ? all.length : limit;
  const gainers = all
    .filter((x) => chpFor(x) > 0)
    .slice(0, actualLimit)
    .map(mapStock);
  const losers = all
    .filter((x) => chpFor(x) < 0)
    .reverse()
    .slice(0, actualLimit)
    .map(mapStock);

  return {
    gainers,
    losers,
    totalTracked: all.length,
    filtersApplied: filters,
    universe: filters.universe || "all",
    isMock: activeLiveSource === "SAMPLE",
    activeSource: activeLiveSource,
    feed: getFeedStatus(),
    timeframe: tf,
    sortBy: filters.sort || "percent",
    historicalDate: filters.date,
    historySource: filters.date
      ? activeLiveSource === "SAMPLE"
        ? "demo fixture"
        : "operator reference file"
      : null,
  };
}

export function getFnoIntelligenceData() {
  const fnoStocks = Array.from(liveState.values())
    .filter((s) => s.ltp > 0 && isSymbolInUniverse(s.symbol, "fno"))
    .map((s) => ({
      symbol: s.symbol,
      ltp: s.ltp,
      chp: s.chp,
      close: s.close > 0 ? s.close : s.ltp,
    }));

  return computeFnoIntelligence(fnoStocks);
}

export function getQuantitativeScreenerData(params: {
  rsiMin?: number;
  rsiMax?: number;
  priceMin?: number;
  priceMax?: number;
  emaCross?: "above_20" | "above_50" | "above_200" | "none";
  universe?: string;
}) {
  let all = Array.from(liveState.values()).filter(
    (x) => x.ltp > 0 && Math.abs(x.chp) <= 500,
  );

  if (params.universe && params.universe !== "all") {
    all = all.filter((s) =>
      isSymbolInUniverse(s.symbol, params.universe as any),
    );
  }

  if (params.priceMin !== undefined) all = all.filter((s) => s.ltp >= params.priceMin!);
  if (params.priceMax !== undefined) all = all.filter((s) => s.ltp <= params.priceMax!);

  const demo = activeLiveSource === "SAMPLE";
  const todayIST = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  return all.map((s) => {
    const bars = (historicalBarsMap.get(s.symbol) || []).filter(b => demo || b.date < todayIST);
    const actual = bars.map(b => b.close);
    const closes = demo && actual.length ? [...demoWarmup(s.symbol, actual[0]), ...actual] : actual;
    const rsi = dailyRSI(closes), ema20 = ema(closes, 20), ema50 = ema(closes, 50), ema200 = ema(closes, 200);
    return { symbol: s.symbol, ltp: s.ltp, close: s.close, chp: s.chp, changeValue: s.ltp - s.close,
      rsi, ema20, ema50, ema200,
      isAboveEma20: ema20 === null ? null : s.ltp > ema20,
      isAboveEma50: ema50 === null ? null : s.ltp > ema50,
      isAboveEma200: ema200 === null ? null : s.ltp > ema200,
      indicatorBars: closes.length,
      indicatorAsOf: bars.at(-1)?.date ?? null,
      indicatorSource: demo ? "synthetic demo" : (bars.length ? "local daily closes" : "no history"),
      circuit: detectCircuit(s.chp),
    };
  }).filter(s =>
    (params.rsiMin === undefined || (s.rsi !== null && s.rsi >= params.rsiMin)) &&
    (params.rsiMax === undefined || (s.rsi !== null && s.rsi <= params.rsiMax)) &&
    (!params.emaCross || params.emaCross === "none" ||
      (params.emaCross === "above_20" ? s.isAboveEma20 :
       params.emaCross === "above_50" ? s.isAboveEma50 : s.isAboveEma200)));
}

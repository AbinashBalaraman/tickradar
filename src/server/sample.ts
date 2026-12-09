/** Invented teaching data; not an exchange capture. Changes are integer basis points. */
const sampleRows: ReadonlyArray<readonly [string, number, number]> = [
  ["RELIANCE", 2450.5, 140],
  ["TCS", 3380, -121],
  ["INFY", 1490.2, 85],
  ["HDFCBANK", 1610.1, 0],
  ["ICICIBANK", 945.3, -205],
  ["SBIN", 582.4, 190],
  ["BHARTIARTL", 890, -30],
  ["ITC", 445.5, 55],
  ["LT", 2620, 0],
  ["KOTAKBANK", 1780, -56],
  ["HCLTECH", 1170, 98],
  ["AXISBANK", 975, 110],
  ["ASIANPAINT", 3150, -35],
  ["MARUTI", 9200, 118],
  ["SUNPHARMA", 1020, -97],
  ["TATASTEEL", 120.5, 215],
  ["ULTRACEMCO", 8200, -230],
  ["WIPRO", 395, 70],
  ["TITAN", 2950, -90],
  ["ADANIENT", 2400, -82],
  ["NTPC", 210, 45],
  ["POWERGRID", 240, 0],
  ["BAJFINANCE", 7100, -123],
  ["M&M", 1550, 31],
  ["TATAELXSI", 7200, -115],
  ["ONGC", 175, 0],
  ["JSWSTEEL", 780, 87],
  ["COALINDIA", 230, -74],
  ["HINDALCO", 460, -40],
  ["TATAMOTORS", 610, 130],
];
export function makeSampleQuotes() {
  return sampleRows.map(([ticker, close, bps]) => {
    const symbol = ticker + "-EQ";
    const ltp = Math.round(close * (1 + bps / 10_000) * 100) / 100;
    return {
      symbol,
      token: symbol,
      ltp,
      close,
      chp: (100 * (ltp - close)) / close,
    };
  });
}

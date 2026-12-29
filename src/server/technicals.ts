// End-of-session indicators use only ordered closes. No quote-derived proxies.
export function ema(closes: number[], period: number): number | null {
  if (!Number.isInteger(period) || period <= 0 || closes.length < period)
    return null;
  let value = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
  const alpha = 2 / (period + 1);
  for (let i = period; i < closes.length; i++)
    value += alpha * (closes[i] - value);
  return value;
}

export function rsi(closes: number[], period = 14): number | null {
  if (!Number.isInteger(period) || period <= 0 || closes.length <= period)
    return null;
  let gain = 0,
    loss = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    const up = Math.max(d, 0),
      down = Math.max(-d, 0);
    if (i <= period) {
      gain += up / period;
      loss += down / period;
    } else {
      gain += (up - gain) / period;
      loss += (down - loss) / period;
    }
  }
  // A flat series has neither buying nor selling pressure; show neutral.
  return loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
}

/** Synthetic indicator warm-up only. Actual demo snapshot closes remain the final bars. */
export function demoWarmup(symbol: string, first: number): number[] {
  const seed = Array.from(symbol).reduce(
    (s, c) => (31 * s + c.charCodeAt(0)) >>> 0,
    7,
  );
  const bias = ((seed % 17) - 8) / 24000;
  const v = (i: number) => 1 + bias * i + 0.018 * Math.sin(i / 6 + (seed % 31));
  return Array.from(
    { length: 220 },
    (_, i) => Math.round((100 * first * v(i)) / v(220)) / 100,
  );
}

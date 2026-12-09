import { open } from "node:fs/promises";
export interface DailyBar {
  date: string;
  close: number;
}
const maxBytes = 8 * 1024 * 1024;

/** Owner-provided, lawfully held exchange-session closing prices. No network. */
export function parseDailyHistory(text: string): Map<string, DailyBar[]> {
  const input = JSON.parse(text);
  if (input?.version !== 1 || !Array.isArray(input.series))
    throw Error("Invalid history format");
  const result = new Map<string, DailyBar[]>();
  for (const entry of input.series) {
    if (
      typeof entry?.symbol !== "string" ||
      !/^[A-Z0-9&.-]{1,30}-EQ$/.test(entry.symbol) ||
      result.has(entry.symbol) ||
      !Array.isArray(entry.bars)
    )
      throw Error("Invalid or repeated series");
    let previous = "";
    const bars: DailyBar[] = [];
    for (const row of entry.bars) {
      if (!Array.isArray(row) || row.length !== 2)
        throw Error("Invalid candle");
      const [date, close] = row;
      if (
        typeof date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date ||
        date <= previous ||
        !Number.isFinite(close) ||
        close <= 0
      )
        throw Error("Invalid date, order or closing price");
      previous = date;
      bars.push({ date, close });
    }
    if (bars.length < 2)
      throw Error("Two or more sessions required per symbol");
    result.set(entry.symbol, bars);
  }
  return result;
}

export async function loadDailyHistory(
  filename: string,
): Promise<Map<string, DailyBar[]>> {
  const file = await open(filename, "r");
  try {
    const meta = await file.stat();
    if (!meta.isFile() || meta.size > maxBytes)
      throw Error("Not a regular file within the 8 MiB limit");
    const buf = Buffer.alloc(meta.size + 1);
    let n = 0;
    while (n < buf.length) {
      const part = await file.read(buf, n, buf.length - n, null);
      if (!part.bytesRead) break;
      n += part.bytesRead;
    }
    if (n !== meta.size) throw Error("History file changed during read");
    return parseDailyHistory(buf.subarray(0, n).toString("utf8"));
  } finally {
    await file.close();
  }
}

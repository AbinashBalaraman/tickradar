export type QuoteSource = "ANGEL" | "FYERS" | "SAMPLE";
export const DEMO_AS_OF = "2025-04-03T10:00:00.000Z";
export const DEMO_PREVIOUS_DAY = "2025-04-02";
export const FEED_IDLE_MS = 60_000;

export interface FeedStatus {
  source: QuoteSource;
  state: "demo" | "waiting" | "receiving" | "stale";
  /** Fixture time in demo; otherwise last valid quote received by this server,
   * NOT its exchange timestamp or a claim that every symbol is current. */
  asOf: string | null;
}

export function describeFeed(
  source: QuoteSource,
  receivedAt: number | null,
  now = Date.now(),
): FeedStatus {
  if (source === "SAMPLE") return { source, state: "demo", asOf: DEMO_AS_OF };
  if (receivedAt === null) return { source, state: "waiting", asOf: null };
  return {
    source,
    state: now - receivedAt >= FEED_IDLE_MS ? "stale" : "receiving",
    asOf: new Date(receivedAt).toISOString(),
  };
}

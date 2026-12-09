import type { FeedStatus } from "../../shared/feed";

export function DataBadge({ feed }: { feed: FeedStatus | null }) {
  const state = feed?.state;
  const label = !feed
    ? "Feed unavailable"
    : state === "demo"
      ? "Demo · not live"
      : state === "waiting"
        ? `${feed.source} · waiting`
        : state === "stale"
          ? `${feed.source} · stale`
          : `${feed.source} · receiving`;
  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-bold tracking-wide ${state === "receiving" ? "border-cyan-500/30 text-cyan-600 dark:text-cyan-300" : "border-amber-500/35 text-amber-700 dark:text-amber-300"}`}
    >
      {label}
    </span>
  );
}

const ist = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  dateStyle: "medium",
  timeStyle: "short",
});

export function feedCaption(feed: FeedStatus | null): string {
  if (!feed)
    return "Feed status unavailable. Displayed values may be out of date.";
  if (!feed.asOf) return "Waiting for the first broker quote.";
  const timestamp = ist.format(new Date(feed.asOf)) + " IST";
  if (feed.state === "demo")
    return `Fixed example from ${timestamp}. Prices are invented, not market quotes.`;
  return `${feed.state === "stale" ? "No recent broker updates. " : ""}Last quote received by this server: ${timestamp}. Individual quotes may be older.`;
}

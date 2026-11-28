function round1(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** 3_564_288 -> "3.6M", 45_300 -> "45K". */
export function formatCompact(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 1_000_000_000) return `${round1(value / 1_000_000_000)}B`;
  if (value >= 1_000_000) return `${round1(value / 1_000_000)}M`;
  if (value >= 1_000) return `${round1(value / 1_000)}K`;
  return String(Math.round(value));
}

/** 3_564_288 -> "3,564,288". */
export function formatInt(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  return Math.round(value).toLocaleString("en-US");
}

/** 0.986 -> "98.6%". */
export function formatPercent(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio < 0) return "–";
  const pct = Math.round(ratio * 1000) / 10;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

/** 0.112 -> "$0.11", 0.0021 -> "$0.0021". */
export function formatCost(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "–";
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}

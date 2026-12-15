/**
 * A USD amount as shown to the user - display only, never parse it back or do math on it.
 *
 * Always in dollars: 2 decimals from $1, and below $1 up to 3 ($0.014). An amount that 3 decimals would show as zero
 * gets up to 5 ($0.00012), and is never shown smaller than $0.00001.
 */
export function formatModelsCost(usd: number): string {
  if (usd === 0) return '$0.00'; // -0 too
  const sign = usd < 0 ? '-$' : '$';
  const abs = usd < 0 ? -usd : usd;
  // the range is chosen on the amount as 3 decimals round it: 0.9995 is the first double shown as 1.000, and 0.0005 the
  // first not shown as 0.000
  if (abs >= 0.9995) return sign + abs.toFixed(2);
  if (abs >= 0.0005) {
    const mills = abs.toFixed(3);
    return sign + (mills.charCodeAt(4) === 48 /* 0 */ ? mills.slice(0, 4) : mills); // $0.25, not $0.250
  }
  return sign + (abs < 0.00001 ? 0.00001 : abs).toFixed(5).replace(/0+$/, '');
}

/** USD -> cents, 4 decimals (the metrics' $c unit) */
export function usdToCents(usd: number): number {
  return Math.round(usd * 100 * 10000) / 10000;
}

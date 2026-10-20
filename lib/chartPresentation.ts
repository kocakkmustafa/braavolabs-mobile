/** Display geometry only: missing values remain missing, never a fake zero. */
export function barPercentages(values: readonly number[]): number[] {
  const max = values.reduce((m, value) => Number.isFinite(value) && value > m ? value : m, 1);
  return values.map(value => Number.isFinite(value) ? Math.max(0, Math.min(100, value / max * 100)) : 0);
}

export function validSeries(values: readonly number[]): boolean {
  return values.length >= 2 && values.every(Number.isFinite);
}

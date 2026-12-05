/** Test-boundary helper only. Product code must not import this fixture. */

export type TimingRatioResult = { ok: boolean; ratio: number; rounds: number };

/**
 * Compare the cost of a hostile input against a control of the same size, as a
 * guard against super-linear (e.g. quadratic) parsing.
 *
 * Wall-clock timing on a busy machine is noisy, so: warm both functions up,
 * interleave hostile/control runs inside a round (they share the same load),
 * take the minimum of each (scheduler noise only ever adds time), and accept as
 * soon as ANY round is within budget. Genuinely super-linear work is slower in
 * every round, so retrying does not hide it. The control is floored at 1 ms so
 * sub-millisecond runs cannot blow the ratio up.
 */
export function withinTimingRatio(
  hostile: () => void,
  control: () => void,
  options: { budget: number; rounds?: number; samples?: number },
): TimingRatioResult {
  const { budget, rounds = 4, samples = 5 } = options;
  hostile();
  control();
  let bestRatio = Infinity;
  for (let round = 1; round <= rounds; round++) {
    let hostileBest = Infinity;
    let controlBest = Infinity;
    for (let sample = 0; sample < samples; sample++) {
      let start = performance.now();
      hostile();
      hostileBest = Math.min(hostileBest, performance.now() - start);
      start = performance.now();
      control();
      controlBest = Math.min(controlBest, performance.now() - start);
    }
    const ratio = hostileBest / Math.max(controlBest, 1);
    bestRatio = Math.min(bestRatio, ratio);
    if (ratio < budget) return { ok: true, ratio: bestRatio, rounds: round };
  }
  return { ok: false, ratio: bestRatio, rounds };
}

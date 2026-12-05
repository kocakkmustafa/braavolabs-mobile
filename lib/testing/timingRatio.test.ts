import { describe, expect, it } from "vitest";
import { withinTimingRatio } from "./timingRatio";

// Busy-wait for a fixed time: deterministic cost without depending on a parser.
const spin = (ms: number) => {
  const end = performance.now() + ms;
  while (performance.now() < end) { /* wait */ }
};

// BRA-284: the selector "linear time" guards compared two wall-clock minimums
// once and failed under machine load. The comparison stays strict about real
// super-linear work but tolerates scheduler noise.
describe("BRA-284 · withinTimingRatio", () => {
  it("passes when hostile and control cost the same", () => {
    expect(withinTimingRatio(() => spin(3), () => spin(3), { budget: 2 }).ok).toBe(true);
  });

  it("fails every round when the hostile input is really much slower (quadratic-like)", () => {
    const result = withinTimingRatio(() => spin(150), () => spin(2), { budget: 2, rounds: 3, samples: 3 });
    expect(result.ok).toBe(false);
    expect(result.ratio).toBeGreaterThan(5); // control would need >= 75 ms in every sample to pass
  });

  it("tolerates a burst of machine load that hits the first hostile runs only", () => {
    let hostileCalls = 0;
    const hostile = () => {
      hostileCalls += 1;
      spin(hostileCalls <= 8 ? 40 : 3); // slow while the machine is busy, then normal
    };
    expect(withinTimingRatio(hostile, () => spin(3), { budget: 2, rounds: 4, samples: 3 }).ok).toBe(true);
  });

  it("never divides by a sub-millisecond control", () => {
    const result = withinTimingRatio(() => spin(0.2), () => spin(0.01), { budget: 2 });
    expect(Number.isFinite(result.ratio)).toBe(true);
    expect(result.ok).toBe(true);
  });
});

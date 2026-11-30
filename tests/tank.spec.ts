// LC tank 10 µF ‖ 10 mH ‖ 1 kΩ, capacitor charged to 5 V at t = 0 (tank.py, tank2.py).
// Parallel RLC, underdamped: v(t) = V0 e^(-αt) (cos ωd t - α/ωd sin ωd t)
// with α = 1/(2RC) = 50 /s (τ = 2RC = 20 ms), ω0 = 1/√(LC), ωd = √(ω0² - α²) ≈ 2π·503 Hz.
import { test, expect, expectNear, setCircuit, recordFromReset, frequency, peaks, fitLine, sampleAt, dump } from "./fixtures";
import { TANK, TANK_VALUES } from "./circuits";

const { C, L, R, V0 } = TANK_VALUES;
const alpha = 1 / (2 * R * C);
const tau = 1 / alpha;
const wd = Math.sqrt(1 / (L * C) - alpha * alpha);
const fd = wd / (2 * Math.PI);
const vAnalytic = (t: number) => V0 * Math.exp(-alpha * t) * (Math.cos(wd * t) - (alpha / wd) * Math.sin(wd * t));

test("LC tank rings at 1/(2π√LC) and decays with τ = 2RC", async ({ agentPage: page }) => {
  test.setTimeout(120_000);
  expect((await setCircuit(page, TANK, "LC tank", { fit: true })).ok).toBe(true);
  // 24 ms at 1 µs steps: every step is a sample, so peaks and crossings are exact to 1 µs
  const rec = await recordFromReset(page, ["V(tank)", "I(#1)"], 0.024, { maxPoints: 30_000 });
  expect(rec.error).toBeUndefined();
  const { t, v } = rec.signals["V(tank)"];
  expect(t.length).toBeGreaterThan(23_000);
  expect(v[0]).toBeCloseTo(V0, 2);

  // Frequency from the zero crossings of the tank voltage (the oscillation is centered on 0 V).
  // Expected ≈ 503 Hz. ±2 %: 1 µs steps are ~2000 per period, so the integration error is far
  // below that; a wrong L or C by even 5 % would show as a 2.5 % shift.
  expectNear(frequency(t, v), fd, 0.02, "tank frequency (Hz)");
  // the inductor current rings at the same frequency
  const iTrace = rec.signals["I(#1)"];
  expectNear(frequency(iTrace.t, iTrace.v), fd, 0.02, "inductor current frequency (Hz)");

  // Decay: fit ln(peak) against time; the slope is -1/τ. ±5 %: peaks are found to within one
  // 1 µs sample, which moves the fitted slope by much less than that.
  const pk = peaks(t, v);
  expect(pk.length).toBeGreaterThanOrEqual(10);
  const fit = fitLine(pk.map((p) => p[0]), pk.map((p) => Math.log(p[1])));
  expectNear(-1 / fit.b, tau, 0.05, "decay time constant τ (s)");

  // Amplitude after 20 ms (one τ): the analytic v(20 ms) is ≈ 1.68 V. ±10 %: at 20 ms the
  // phase is ~63 rad, so a 0.1 % frequency error already moves this sample by ~2.5 %.
  expectNear(sampleAt(t, v, 0.02), vAnalytic(0.02), 0.1, "v(20 ms) (V)");
  // and the envelope there: the peak nearest 20 ms against V0 e^(-t/τ), ±3 %
  const p20 = pk.reduce((a, b) => (Math.abs(b[0] - 0.02) < Math.abs(a[0] - 0.02) ? b : a));
  expectNear(p20[1], V0 * Math.exp(-p20[0] / tau), 0.03, `peak at ${p20[0]} s (V)`);
});

test("record() runs at full speed whatever the speed slider says, and leaves the slider alone", async ({ agentPage: page }) => {
  expect((await setCircuit(page, TANK, "LC tank")).ok).toBe(true);
  // the slider at CircuitJS's default (117): about 165 time steps per second of real time, so
  // these 20 ms at 1 µs (20,000 steps) took about two minutes before record() ran flat out
  await page.evaluate(() => (window as any).__app.ui.speedBar.setValue(117));
  const before = await dump(page);
  const r = await page.evaluate(async () => {
    const a = (window as any).agent, app = (window as any).__app;
    a.pause(); a.reset(); a.pause();
    const t0 = performance.now();
    const rec = await a.record(["V(tank)"], 0.02, { maxPoints: 0 });
    return { ms: performance.now() - t0, steps: rec.steps, freq: rec.signals["V(tank)"].stats.freq, slider: app.ui.speedBar.getValue(), own: Object.prototype.hasOwnProperty.call(app, "getIterCount") };
  });
  test.info().annotations.push({ type: "measured", description: `${r.steps} steps in ${r.ms.toFixed(0)} ms` });
  expect(r.steps).toBeGreaterThan(19_000);
  expect(r.ms, "20,000 steps of real time (ms)").toBeLessThan(15_000);   // ~1 s here; 2 min before
  expect(r.slider).toBe(117);
  expect(r.own, "the full-speed override is removed afterwards").toBe(false);
  expect(await dump(page), "the stored speed (ic) is unchanged").toBe(before);
  // stats.freq: crossings of the mean, interpolated. The MCP run read 500.8 Hz here before (−0.5 %)
  expectNear(r.freq, fd, 0.002, "record() stats.freq on the tank (Hz)");
});

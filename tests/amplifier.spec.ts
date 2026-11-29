// Common-emitter amplifier from the cheat sheet (t4.py): bias point and small-signal gain.
import { test, expect, expectNear, setCircuit, recordFromReset, parts } from "./fixtures";
import { CE_AMP } from "./circuits";

const VCC = 12, RC = 4700, VIN_PEAK = 0.01;
const VT = 0.025865;   // thermal voltage kT/q at 27 °C, what CircuitJS's default transistor model uses

test("common-emitter amplifier: collector ≈ 5.5 V, gain ≈ 246", async ({ agentPage: page }) => {
  test.setTimeout(180_000);
  expect((await setCircuit(page, CE_AMP, "CE amp", { fit: true })).ok).toBe(true);

  const q = (await parts(page)).find((p) => p.id === 5)!;
  expect(q.type).toBe("Transistor");

  // 0.5 s settle lets the 10 µF coupling and 100 µF bypass capacitors charge, then 10 ms
  // (ten periods of the 1 kHz input), every 5 µs step kept as a sample
  const rec = await recordFromReset(page, ["V(out)", "V(#13)", { part: 5, post: 0 }, { part: 5, post: 2 }], 0.01, { settle: 0.5, maxPoints: 5000 });
  expect(rec.error).toBeUndefined();
  const out = rec.signals["V(out)"].v, vin = rec.signals["V(#13)"].v;
  const vb = rec.signals['{"part":5,"post":0}'].v, ve = rec.signals['{"part":5,"post":2}'].v;
  const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
  const pp = (a: number[]) => Math.max(...a) - Math.min(...a);

  // Bias: by hand, Vth = 12·10k/57k = 2.1 V, Rth = 8.2k, IE ≈ (2.1 - 0.65)/(1k + 8.2k/101) ≈ 1.3 mA,
  // VC ≈ 12 - 4.7k·1.3 mA ≈ 5.7 V. The simulation gives 5.5 V; ±10 % covers the spread of
  // VBE in the hand estimate and still fails if the transistor saturates or cuts off.
  const vc = mean(out);
  expectNear(vc, 5.5, 0.1, "collector DC voltage (V)");
  // forward active, judged from voltages (the info text is localized): VBE ≈ 0.6–0.75 V, VCE well above saturation
  const vbe = mean(vb) - mean(ve);
  expect(vbe).toBeGreaterThan(0.55);
  expect(vbe).toBeLessThan(0.8);
  expect(vc - mean(ve)).toBeGreaterThan(1);

  // Gain as peak-to-peak out / peak-to-peak in (the 10 mV input gives ~2.5 V swing, slightly
  // asymmetric, so this is the large-signal ratio). ±10 % as for the bias point.
  expectNear(pp(vin), 2 * VIN_PEAK, 0.01, "input peak-to-peak (V)");
  const gain = pp(out) / pp(vin);
  expectNear(gain, 246, 0.1, "voltage gain");
  // The textbook small-signal gain gm·RC with gm = IC/VT, IC from the measured bias:
  // (12 - VC)/VT ≈ 250. Same ±10 %: the emitter is fully bypassed at 1 kHz, so this should hold.
  expectNear(gain, ((VCC - vc) / RC / VT) * RC, 0.1, "gain vs gm·RC");
});

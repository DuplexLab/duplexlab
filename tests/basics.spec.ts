// Reading, measuring and showing (t1.py, the probes and error cases of t3.py).
import { test, expect, expectNear, setCircuit, parts, recordFromReset, frequency, nextFrame } from "./fixtures";
import { RC_CLASSIC, RC_VALUES } from "./circuits";

test("parts() lists the LRC example, wires only on request", async ({ agentPage: page }) => {
  const list = await parts(page);
  expect(list.map((p) => p.type)).toEqual(["Resistor", "Switch", "Capacitor", "Inductor", "Voltage", "Resistor"]);
  expect(list.map((p) => p.id)).toEqual([0, 1, 3, 4, 5, 6]);             // id 2 is the wire
  const withWires = await parts(page, { wires: true });
  expect(withWires.map((p) => p.type)[2]).toBe("Wire");
  for (const p of withWires) {
    expect(p.posts.length).toBeGreaterThan(0);
    for (const q of p.posts) { expect(Number.isInteger(q.net)).toBe(true); expect(typeof q.v).toBe("number"); }
  }
  // the capacitor's info text has its current in it (the label word is localized, the unit isn't)
  expect(list.find((p) => p.type === "Capacitor")!.info.join(" ")).toMatch(/A\b/);
});

test("record() on the LRC example: series LC rings at 1/(2π√LC) ≈ 41 Hz", async ({ agentPage: page }) => {
  // lrc.txt: 15 µF charged to -10 V, 1 H, 10 Ω in series (the switch is open)
  const L = 1, C = 15e-6, R = 10;
  const alpha = R / (2 * L), f = Math.sqrt(1 / (L * C) - alpha * alpha) / (2 * Math.PI);
  const rec = await recordFromReset(page, ["V(#3)", "I(#4)"], 0.2, { maxPoints: 40_000 });
  expect(rec.steps).toBeGreaterThan(39_000);                               // 0.2 s at 5 µs
  const vc = rec.signals["V(#3)"], il = rec.signals["I(#4)"];
  // ±2 %: 5 µs steps are ~4900 per period, so integration error is negligible
  expectNear(frequency(vc.t, vc.v), f, 0.02, "LRC capacitor voltage frequency (Hz)");
  expectNear(frequency(il.t, il.v), f, 0.02, "LRC inductor current frequency (Hz)");
  // agent.js's own estimate (interpolated crossings of the mean) agrees with ours to 0.2 %
  // (it used midpoint crossings with hysteresis, which read 0.5 % low on a decaying signal)
  expectNear(vc.stats.freq!, frequency(vc.t, vc.v), 0.002, "record() stats.freq vs. crossings (Hz)");
  expectNear(vc.stats.freq!, f, 0.02, "record() stats.freq (Hz)");
  expect(vc.stats.pp).toBeGreaterThan(15);
});

test("setCircuit with classic text: RC low-pass of a 500 Hz square wave", async ({ agentPage: page }) => {
  const r = await setCircuit(page, RC_CLASSIC, "RC low-pass test");
  expect(r).toEqual({ ok: true, error: null, parts: 6 });
  expect((await parts(page)).map((p) => p.type)).toEqual(["Rail", "Resistor", "Capacitor", "Ground", "LabeledNode"]);
  // read back as XML
  const xml: string = await page.evaluate(() => (window as any).agent.getCircuit());
  expect(xml).toMatch(/^<cir /);
  expect(xml).toContain('<r x="96 176 256 176" f="0" r="1000"/>');
  expect(xml).toMatch(/<ln x="368 176 416 176" f="4" te="out"/);

  // Steady state after 10 ms (10 τ): the output ripples around the square wave's mean with
  // peak-to-peak (Vh - Vl)·(1 - e^(-T/2τ))/(1 + e^(-T/2τ)), T/2 = 1 ms = τ here.
  const { R, C, f, vLow, vHigh } = RC_VALUES, tau = R * C, k = Math.exp(-1 / (2 * f) / tau);
  const rec = await recordFromReset(page, ["V(out)"], 0.01, { settle: 0.01, maxPoints: 5000 });
  const out = rec.signals["V(out)"];
  const pp = Math.max(...out.v) - Math.min(...out.v), mean = out.v.reduce((s, x) => s + x, 0) / out.v.length;
  // ±3 %: the 5 µs step limits how exactly the switching edges and the extremes are hit
  expectNear(pp, (vHigh - vLow) * (1 - k) / (1 + k), 0.03, "RC ripple peak-to-peak (V)");
  expectNear(mean, (vHigh + vLow) / 2, 0.03, "RC output mean (V)");
  expectNear(frequency(out.t, out.v, mean), f, 0.02, "RC output frequency (Hz)");
});

test("probes by label, net and point agree; bad ids and signals are errors", async ({ agentPage: page }) => {
  expect((await setCircuit(page, RC_CLASSIC)).ok).toBe(true);
  await recordFromReset(page, ["V(out)"], 0.0013, { maxPoints: 0 });        // stops paused, mid-charge
  const cap = (await parts(page)).find((p) => p.type === "Capacitor")!;
  const top = cap.posts[0];                                                 // (256,176), the "out" net
  expect([top.x, top.y]).toEqual([256, 176]);
  expect(top.v!).toBeGreaterThan(0.5);
  expect(top.v!).toBeLessThan(4.5);
  const probes = await page.evaluate((net) => {
    const a = (window as any).agent;
    return { label: a.probe("out"), net: a.probe(`net ${net}`), xy: a.probe({ x: 256, y: 176 }), part: a.probe(2) };
  }, top.net);
  expect(probes.label.v).toBeCloseTo(top.v!, 5);
  expect(probes.net.v).toBeCloseTo(top.v!, 5);
  expect(probes.xy.v).toBeCloseTo(top.v!, 5);
  expect(probes.part.type).toBe("Capacitor");
  expect(probes.part.vdiff).toBeCloseTo(top.v!, 5);                        // post 0 - post 1, post 1 grounded

  // step(n) runs exactly n time steps and stays paused
  const t0: number = await page.evaluate(() => (window as any).agent.status().time);
  const s = await page.evaluate(() => (window as any).agent.step(10));
  expect(s.steps).toBe(10);
  expect(s.time - t0).toBeCloseTo(10 * 5e-6, 9);
  expect(await page.evaluate(() => (window as any).agent.status().running)).toBe(false);

  await expect(page.evaluate(() => (window as any).agent.probe(99))).rejects.toThrow(/no part with id 99/);
  await expect(page.evaluate(() => (window as any).agent.record(["Q(x)"], 0.01))).rejects.toThrow(/unknown signal/);
});

test("labels, net numbers, highlight and note are shown", async ({ agentPage: page }) => {
  expect((await setCircuit(page, RC_CLASSIC)).ok).toBe(true);
  const overlayInk = () => page.evaluate(() => {
    const o = [...document.querySelectorAll("canvas")].find((c) => c.style.pointerEvents === "none" && c.style.position === "fixed");
    if (!o || o.style.display === "none") return 0;
    const d = o.getContext("2d")!.getImageData(0, 0, o.width, o.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
    return n;
  });
  expect(await overlayInk()).toBe(0);
  const s = await page.evaluate(() => (window as any).agent.showLabels(true, { nets: true }));
  expect(s).toEqual({ labels: true, nets: true });
  await nextFrame(page);
  const st = await page.evaluate(() => (window as any).agent.status());
  expect([st.labelsShown, st.netsShown]).toEqual([true, true]);
  expect(await overlayInk()).toBeGreaterThan(500);                          // tags actually drawn
  await page.evaluate(() => (window as any).agent.showLabels(false));
  await nextFrame(page);
  expect(await overlayInk()).toBe(0);

  expect(await page.evaluate(() => (window as any).agent.highlight([1]))).toEqual([1]);
  const selected = await page.evaluate(() => (window as any).__app.elmList.map((e: any) => e.isSelected()));
  expect(selected).toEqual([false, true, false, false, false, false]);
  await page.evaluate(() => (window as any).agent.clearHighlight());
  expect(await page.evaluate(() => (window as any).__app.elmList.some((e: any) => e.isSelected()))).toBe(false);

  await page.evaluate(() => (window as any).agent.say("This is the 1k resistor."));
  await expect(page.getByText("Claude: This is the 1k resistor.")).toBeVisible();
  await page.evaluate(() => (window as any).agent.unsay());
  await expect(page.getByText("Claude: This is the 1k resistor.")).toBeHidden();
  const act = await page.evaluate(() => (window as any).agent.activity(3).map((a: any) => a.what));
  expect(act).toContain("highlighted #1");
  expect(act.at(-1)).toBe("said: This is the 1k resistor.");
});

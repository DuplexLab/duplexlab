// Shared helpers for the specs: open the agent page, drive it through window.agent, and
// analyze recorded waveforms in the test (so the numbers we assert on are computed here,
// independent of agent.js's own stats).
import { test as base, expect, type Page } from "@playwright/test";

export { expect };

// Types for what window.agent returns (only the fields the tests use).
export type Post = { x: number; y: number; net: number | null; v: number | null };
export type Part = { id: number; type: string; x: number; y: number; x2: number; y2: number; posts: Post[]; info: string[]; label?: string };
export type Stats = { min: number; max: number; mean: number; pp: number; rms: number; first: number; last: number; freq: number | null };
export type Trace = { stats: Stats; t: number[]; v: number[] };
export type Recording = { seconds: number; steps: number; signals: Record<string, Trace>; error?: string };
export type Signal = string | { x: number; y: number } | { part: number; post?: number };

/** `page` with the agent page loaded and `agent.ready` resolved; fails the test on page errors. */
export const test = base.extend<{ agentPage: Page }>({
  agentPage: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await openAgentPage(page);
    await use(page);
    expect(errors, "uncaught errors in the page").toEqual([]);
  },
});

export async function openAgentPage(page: Page, startCircuit = "lrc.txt") {
  await page.goto(`index.html?startCircuit=${startCircuit}`);
  await page.waitForFunction(() => (window as any).agent && (window as any).__app, null, { timeout: 30_000 });
  await page.evaluate(() => (window as any).agent.ready);
  await nextFrame(page);
}

/** Resolves after the page has drawn `n` more frames (text parts resize on their first draw). */
export async function nextFrame(page: Page, n = 2) {
  await page.evaluate(
    (n) => new Promise<void>((resolve) => {
      const tick = (k: number) => (k <= 0 ? resolve() : requestAnimationFrame(() => tick(k - 1)));
      tick(n);
    }),
    n,
  );
}

export async function setCircuit(page: Page, text: string, note?: string, opts: { fit?: boolean } = {}) {
  const r = await page.evaluate(([t, n, o]) => (window as any).agent.setCircuit(t, n, o), [text, note, opts] as const);
  await nextFrame(page);
  return r as { ok: boolean; error: string | null; parts: number };
}

export async function parts(page: Page, opts: { wires?: boolean } = {}): Promise<Part[]> {
  return page.evaluate((o) => (window as any).agent.parts(o), opts);
}

/** The circuit without simulation state, straight from CircuitJS (for before/after comparisons). */
export async function dump(page: Page): Promise<string> {
  return page.evaluate(() => (window as any).__app.dumpCircuit(false));
}

/**
 * Restarts the simulation at t = 0 and records `seconds` of simulated time. Pause, reset and
 * the start of the recording run in one synchronous block, so no time step slips in between:
 * the samples are the same on every run, however fast the machine is.
 * It also turns the speed slider all the way up: that only changes how many time steps run
 * per frame (wall-clock speed), not the simulated waveform.
 */
export async function recordFromReset(page: Page, signals: Signal[], seconds: number, opts: { settle?: number; maxPoints?: number } = {}): Promise<Recording> {
  return page.evaluate(([s, sec, o]) => {
    const a = (window as any).agent;
    (window as any).__app.ui.speedBar.setValue(260);
    a.pause(); a.reset(); a.pause();          // reset() starts the simulation when t is already 0
    return a.record(s, sec, o);
  }, [signals, seconds, opts] as const);
}

// ---------- waveform analysis ----------

/** Times at which v crosses `level` upwards, linearly interpolated between samples. */
export function risingCrossings(t: number[], v: number[], level = 0): number[] {
  const out: number[] = [];
  for (let i = 1; i < v.length; i++)
    if (v[i - 1] < level && v[i] >= level) out.push(t[i - 1] + ((level - v[i - 1]) / (v[i] - v[i - 1])) * (t[i] - t[i - 1]));
  return out;
}

/** Frequency from the rising crossings of `level`: (crossings - 1) periods between first and last. */
export function frequency(t: number[], v: number[], level = 0): number {
  const c = risingCrossings(t, v, level);
  if (c.length < 2) throw new Error(`only ${c.length} crossings of ${level}`);
  return (c.length - 1) / (c[c.length - 1] - c[0]);
}

/** Positive local maxima as [t, v] pairs. */
export function peaks(t: number[], v: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 1; i < v.length - 1; i++) if (v[i] > 0 && v[i] >= v[i - 1] && v[i] > v[i + 1]) out.push([t[i], v[i]]);
  return out;
}

/** Least-squares line y = a + b x. */
export function fitLine(x: number[], y: number[]): { a: number; b: number } {
  const n = x.length, mx = x.reduce((s, q) => s + q, 0) / n, my = y.reduce((s, q) => s + q, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; }
  const b = sxy / sxx;
  return { a: my - b * mx, b };
}

/** Sample of v at the time closest to `at`. */
export function sampleAt(t: number[], v: number[], at: number): number {
  let best = 0;
  for (let i = 1; i < t.length; i++) if (Math.abs(t[i] - at) < Math.abs(t[best] - at)) best = i;
  return v[best];
}

/** expect(actual) within ±relTol (fraction) of expected, with a readable message. */
export function expectNear(actual: number, expected: number, relTol: number, what: string) {
  const msg = `${what}: measured ${actual.toPrecision(5)}, expected ${expected.toPrecision(5)} ±${(relTol * 100).toFixed(1)} %`;
  base.info().annotations.push({ type: "measured", description: msg });   // shows in the report
  expect(Math.abs(actual - expected), msg).toBeLessThanOrEqual(Math.abs(expected) * relTol);
}

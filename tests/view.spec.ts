// What the human sees: the note box stays in the circuit area, above the scopes (tank2.py).
import type { Page } from "@playwright/test";
import { test, expect, setCircuit, nextFrame } from "./fixtures";
import { TANK } from "./circuits";

/** Note box, canvas and circuit-area geometry in CSS pixels. */
function layout(page: Page) {
  return page.evaluate(() => {
    const app = (window as any).__app;
    const note = [...document.querySelectorAll("div")].find((d) => (d as any)._body && d.style.display !== "none");
    const c = app.ui.cv.getBoundingClientRect();
    const n = note?.getBoundingClientRect();
    return {
      note: n ? { top: n.top, bottom: n.bottom, left: n.left, right: n.right } : null,
      canvas: { top: c.top, bottom: c.bottom, left: c.left, right: c.right },
      areaBottom: c.top + app.circuitArea.height,
      scopes: app.scopeManager.scopeCount as number,
    };
  });
}

for (const viewport of [{ width: 1400, height: 900 }, { width: 800, height: 919 }]) {
  test(`note box sits above the scopes, inside the circuit area (${viewport.width}×${viewport.height})`, async ({ agentPage: page }) => {
    await page.setViewportSize(viewport);
    expect((await setCircuit(page, TANK, "LC tank", { fit: true })).ok).toBe(true);
    await page.evaluate(() => {
      const a = (window as any).agent;
      a.clearScopes(); a.scope(0); a.scope(1); a.fit();
      a.say("LC tank: 10 µF ‖ 10 mH ‖ 1 kΩ. Rings at ~500 Hz and decays with τ ≈ 20 ms. Press Reset to ring it again.");
    });
    await nextFrame(page, 3);
    const l = await layout(page);
    expect(l.scopes).toBe(2);
    expect(l.note).not.toBeNull();
    // the scopes take the bottom of the canvas, so the circuit area ends above the canvas bottom
    expect(l.areaBottom).toBeLessThan(l.canvas.bottom - 50);
    // the note: bottom edge just above the scopes (placeNote leaves 10 px), within the canvas
    expect(l.note!.bottom).toBeLessThanOrEqual(l.areaBottom);
    expect(l.note!.bottom).toBeGreaterThan(l.areaBottom - 20);
    expect(l.note!.top).toBeGreaterThanOrEqual(l.canvas.top);
    expect(l.note!.left).toBeGreaterThanOrEqual(l.canvas.left);
    expect(l.note!.right).toBeLessThanOrEqual(l.canvas.right);
  });
}

test("scopes added by the agent don't count as unseen human changes", async ({ agentPage: page }) => {
  expect((await setCircuit(page, TANK, "LC tank", { fit: true })).ok).toBe(true);
  await page.evaluate(() => { const a = (window as any).agent; a.scope(0); a.scope(1); });
  await nextFrame(page);
  expect(await page.evaluate(() => (window as any).agent.status().unseenChanges)).toBe(0);
});

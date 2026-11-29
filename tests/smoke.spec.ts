import { test, expect } from "@playwright/test";

// The built page loads CircuitJS with the agent layer and the app object exposed.
test("page loads with window.agent and window.__app", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("index.html?startCircuit=lrc.txt");
  await page.waitForFunction(() => (window as any).agent && (window as any).__app, null, { timeout: 30_000 });
  await page.evaluate(() => (window as any).agent.ready);
  const status = await page.evaluate(() => (window as any).agent.status());
  const parts = await page.evaluate(() => (window as any).agent.parts());
  expect(parts.length).toBeGreaterThan(3);
  expect(status).toBeTruthy();
  expect(errors).toEqual([]);
});

// Plain CircuitJS stays plain: no app object without the flag.
test("circuitjs.html does not expose __app", async ({ page }) => {
  await page.goto("circuitjs.html");
  await page.waitForFunction(() => (window as any).CircuitJS1 != null, null, { timeout: 30_000 });
  await page.waitForTimeout(500); // __app would be set right after init
  expect(await page.evaluate(() => typeof (window as any).__app)).toBe("undefined");
});

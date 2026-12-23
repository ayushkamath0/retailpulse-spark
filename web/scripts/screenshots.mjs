import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1200 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(response.url());
  });
  page.on("request", (request) => {
    if (request.url().startsWith("https:"))
      errors.push("Unexpected external request " + request.url().split("?")[0]);
  });
  await page.goto("http://127.0.0.1:4173/");
  await page
    .locator("footer")
    .filter({ hasText: /DuckDB-Wasm/ })
    .waitFor({ timeout: 45000 });
  await page.locator("canvas").nth(1).waitFor();
  await page.evaluate(() => document.fonts.ready);
  for (const [device, width, height] of [
    ["desktop", 1440, 1200],
    ["mobile", 390, 844],
  ]) {
    if (device === "mobile") await page.getByLabel("Use dark theme").click();
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(550);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
    await page.screenshot({
      path: "../docs/dashboard-" + device + ".png",
      fullPage: device === "desktop",
    });
  }
  await page.setViewportSize({ width: 1350, height: 880 });
  for (const [path, heading] of [
    ["stores", "Store analytics"],
    ["quality", "Data quality"],
    ["performance", "Performance"],
    ["pipeline", "Pipeline architecture"],
    ["sql", "SQL explorer"],
  ]) {
    await page.locator('nav a[href="/' + path + '/"]').click();
    await page.getByRole("heading", { level: 1, name: heading }).waitFor();
    await page.reload();
    await page.getByRole("heading", { level: 1, name: heading }).waitFor();
    await page.waitForTimeout(400);
    console.log(path, "navigation and refresh OK");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}

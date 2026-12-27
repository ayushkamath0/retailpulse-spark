import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
const ready = async (page: Page) =>
  expect(page.locator("footer")).toContainText("DuckDB-Wasm");
const metric = (page: Page, n: number) => page.locator(".metric strong").nth(n);
const selectStore = async (page: Page, n: string, label = "Store") => {
  await page.getByLabel(label + " filter").click();
  await page.getByLabel("Find store").fill(n);
  await page
    .locator(".choices")
    .getByText("Store " + n)
    .click();
};
test("Gold, time boundaries, region and store filters", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  if (process.env.RP_REVIEW)
    await page.screenshot({ path: "../../evidence/retail-desktop.png" });
  await expect(metric(page, 0)).toHaveText("$10,007,295,965.56");
  await expect(metric(page, 1)).toHaveText("10,000,000");
  await expect(metric(page, 2)).toHaveText("$1,000.73");
  await expect(metric(page, 3)).toHaveText("500");
  await page.getByRole("button", { name: /Date and time range/ }).click();
  await page
    .getByRole("combobox", { name: "End", exact: true })
    .selectOption("1");
  await page.getByText("Apply range").click();
  await expect(metric(page, 1)).toHaveText("104,314");
  await expect(metric(page, 0)).toHaveText("$103,962,263.26");
  await page.getByLabel("Clear filters").click();
  await ready(page);
  await page.getByLabel("Region filter").click();
  await page.locator(".choices").getByText("Region 00").click();
  await expect(metric(page, 3)).toHaveText("50");
  await selectStore(page, "000");
  await expect(metric(page, 1)).toHaveText("385,174");
  await expect(metric(page, 0)).toHaveText("$385,493,263.02");
  await page.getByRole("button", { name: "Transactions", exact: true }).click();
  await page.getByLabel("Trend interval").selectOption("0");
  await expect(
    page.getByRole("img", { name: /Transactions by UTC time. 96/ }),
  ).toBeVisible();
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Export CSV/ }).click();
  expect((await dl).suggestedFilename()).toMatch(/csv$/);
});
test("rankings, empty search, detail and peer", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  await page
    .getByRole("link", { name: /Store 000/ })
    .first()
    .click();
  await expect(page.locator("main h2").first()).toContainText("Store 000");
  await selectStore(page, "001", "Comparison");
  await expect(page.locator("tbody")).toContainText("19,157");
  await page.getByText("Rankings", { exact: true }).click();
  await page.getByLabel("Search rankings").fill("999");
  await expect(page.getByText("No stores match this search.")).toBeVisible();
  await page.getByLabel("Search rankings").fill("");
  await page.getByRole("button", { name: "Revenue", exact: true }).click();
  await expect(page.locator("tr").nth(1)).not.toContainText("Store 000");
  await page.getByLabel("Next page").click();
  await expect(page.getByText("13–24 of 500")).toBeVisible();
});
test("direct links, theme, chart switching, SQL and limits", async ({
  page,
}) => {
  await page.goto("/performance/");
  await expect(page.getByText("1.81× speedup")).toBeVisible();
  await page.getByLabel("Use dark theme").click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByLabel("Experiment").selectOption("7");
  await expect(page.getByText("Fail", { exact: true })).toHaveCount(4);
  await page.goto("/pipeline/");
  await page.getByRole("button", { name: "Streaming" }).click();
  await expect(page.getByText(/its own Parquet/)).toBeVisible();
  await page.goto("/quality/");
  await expect(
    page.getByRole("cell", { name: "Retained", exact: true }),
  ).toBeVisible();
  await page.goto("/sql/");
  await page.getByText("Reconcile").click();
  await page.getByText("Run query").click();
  for (const value of ["48000", "10000000", "1000729596556"])
    await expect(
      page.getByRole("cell", { name: value, exact: true }),
    ).toBeVisible();
  await page.getByLabel("SQL query").fill("SELECT * FROM gold");
  await page.getByText("Run query").click();
  await expect(page.locator("tbody tr")).toHaveCount(100);
  await page.getByLabel("SQL query").fill("DROP TABLE gold");
  await page.getByText("Run query").click();
  await expect(page.getByText(/Enter one short SELECT/)).toBeVisible();
});
test("verified fallback and retry when assets fail", async ({ page }) => {
  await page.route("**/duckdb.wasm.gz", (route) => route.abort());
  await page.goto("/");
  await expect(page.locator("footer")).toContainText("Verified grid");
  await selectStore(page, "000");
  await expect(metric(page, 1)).toHaveText("385,174");
  await page.route("**/grid.bin", (route) => route.abort());
  await page.getByLabel("Clear filters").click();
  await expect(page.getByText(/Filtered data unavailable/)).toBeVisible();
  await page.unrouteAll();
  await page.getByText("Retry").click();
  await ready(page);
});
test("mobile, keyboard navigation and axe checks", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await ready(page);
  if (process.env.RP_REVIEW)
    await page.screenshot({ path: "../../evidence/retail-mobile.png" });
  await expect(page.locator("canvas")).toHaveCount(2);
  for (const mode of ["light", "dark"]) {
    if (mode === "dark") await page.getByLabel("Use dark theme").click();
    const result = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(
      result.violations.map((v) => [v.id, ...v.nodes.map((n) => n.target)]),
    ).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(390);
  }
  await page.getByLabel("Open navigation").click();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Open navigation")).toBeFocused();
});

test("saved first view stays usable during a cold start", async ({
  page,
  baseURL,
}) => {
  const external: string[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.protocol === "https:" && url.origin !== new URL(baseURL!).origin)
      external.push(url.origin);
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/duckdb.wasm.gz", async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto("/");
  await expect(metric(page, 1)).toHaveText("10,000,000");
  await expect(page.locator("footer")).toContainText("Snapshot");
  await selectStore(page, "001");
  await expect(page.getByText(/Querying Gold windows/)).toBeVisible();
  release();
  await ready(page);
  await expect(metric(page, 1)).toHaveText("19,157");
  expect(external).toEqual([]);
});

test("delayed Gold and navigation never export an obsolete selection", async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/gold.parquet", async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto("/");
  const csv = page.getByLabel("Export CSV of filtered store totals");
  await selectStore(page, "001");
  await expect(csv).toBeDisabled();
  await page.getByRole("link", { name: "Data quality" }).click();
  await page.getByRole("link", { name: "Overview" }).click();
  await selectStore(page, "000");
  await expect(csv).toBeDisabled();
  release();
  await ready(page);
  await expect(metric(page, 1)).toHaveText("385,174");
  const download = page.waitForEvent("download");
  await csv.click();
  const rows = readFileSync(await (await download).path(), "utf8")
    .trim()
    .split("\n");
  expect(rows.slice(1)).toEqual(["0,0,385174,38549326302,0,96"]);
});

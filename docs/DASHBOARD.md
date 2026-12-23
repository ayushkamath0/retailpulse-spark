# RetailPulse dashboard

The [dashboard source](../web/) is separate from the Spark jobs. It runs as static HTML and browser JavaScript. The only data day is **January 1, 2025 UTC**. Earlier and later dates have no observations. Select any contiguous range within that day in 15-minute steps. The end is exclusive, including 24:00 for the final interval.

## Run and verify

Use Node.js 24 and npm. From the project root run the following commands.

```bash
cd web
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). For a production check, stop the dev server and run the following from `web/`.

```bash
npm test
npm run build
npx playwright install firefox
npm run test:browser
```

The Playwright suite uses installed Google Chrome and Playwright Firefox. It starts a loopback static server if one is not running. It checks the Gold totals, filtering, comparisons, keyboard navigation, theme switching, both analytics engines, error recovery and a mobile axe scan. An automated check cannot certify accessibility or cover every device.

To view the export yourself, run `node scripts/serve.mjs` from `web/` and open [the local preview](http://127.0.0.1:4173/). While it runs, `node scripts/screenshots.mjs` updates the [desktop](dashboard-desktop.png) and [mobile](dashboard-mobile.png) README captures using Chrome. The [pipeline test instructions](../README.md#run-the-pyspark-pipeline-tests) require Python and Java separately.

## Data path

1. [Preparation](../web/scripts/prepare.mjs) reads the archived Spark [Gold Parquet](../results/historical/batch-gold.parquet) and selected [historical](BENCHMARKS.md) and [repeat](REVIEW.md) evidence. `npm run data` runs this step alone. Dev, test and build commands also run it. It validates all 500 × 96 store-window keys, UTC endpoints, regions, positive counts and manifest totals. The build fails on inconsistent inputs.
2. The script copies the 464,402-byte Gold file and a gzip-compressed single-thread DuckDB-Wasm module and worker into ignored `public/generated/`. It writes dashboard summaries and selected benchmark fields under ignored `src/generated/`. On the first build the script fetches the [Parquet extension](https://duckdb.org/docs/stable/clients/wasm/extensions) matching DuckDB v1.5.4 from the official registry and verifies its pinned SHA-256 digest. The extension loads from the same origin as the worker. When upgrading DuckDB, verify the extension version and digest together. The static export includes no raw event files, credentials, checkpoints, Spark logs or server functions.
3. A verified full-day snapshot populates the first view. [DuckDB-Wasm](../web/src/lib/db.ts) loads lazily on analytical pages. The browser decompresses the module with DecompressionStream and passes a temporary blob URL to the worker. The app revokes this URL after initialization and checks totals after projecting Spark's nested window starts into slots 0–95. Two grouped SQL queries return store and time series for the same predicate. The worker runs the database. React combines the small result sets by region or hour. Partial hours only include selected quarters.
4. When the database cannot load, [a separate worker](../web/public/grid.worker.js) reads a 384,000-byte derived grid of unsigned 32-bit sales and cents per store-window. The build checks range on write. All aggregate integers in this dataset fit safely below the JavaScript exact-integer limit. The fallback is labeled, has a retry control and does not run arbitrary SQL.
5. Revenue sums integer cents. Transaction count sums deduplicated sales. Average transaction value is revenue divided by sales, rounded half up to a cent for display. Regional shares use unrounded revenue. Active stores count distinct stores with matching transactions. The CSV export contains selected store totals in cents and UTC slot bounds. The dashboard assumes USD for presentation. No currency conversion occurs.

The optional SQL explorer reads the full Gold table independently of dashboard filters. It accepts a restricted single-table SELECT with numeric predicates, selected aggregate functions and aliases. Inputs are capped at 1,200 characters. Results are capped at 100 rows. The engine has a 128 MB memory setting and a 35-second timeout that terminates the worker. This is an interface for a small public synthetic dataset, not an authorization boundary for sensitive data. Browsers may still use more memory for compilation and chart rendering.

The data quality and performance pages present recorded evidence. The [audit](AUDIT.md) explains the independent financial comparison, WSL clock discrepancy and restart limitations. Changing a filter never launches Spark or updates experimental outcomes.

## Static deployment on Vercel Hobby

[Open the deployed dashboard](https://retailpulse-spark.vercel.app/). The initial release used a clean staging directory with the verified contents of `web/out/` under `public/`. Its Vercel settings copied the repository headers and trailing-slash rule, set the output directory to `public`, and left install and build commands empty. Only static files were uploaded. The deployment is independent of GitHub pushes.

The repository root contains [vercel.json](../vercel.json). Next.js generates [static HTML per route](https://nextjs.org/docs/app/guides/static-exports). For a source build, use the **repository root** so the preparation step can read `results/`. The GitHub repository remains private. The demo URL and the synthetic data in the export are public.

1. If switching to Git integration, select a personal Hobby workspace and import the private repository after approval. Confirm eligibility under the [Hobby plan](https://vercel.com/docs/plans/hobby) and [fair use guidelines](https://vercel.com/docs/limits/fair-use-guidelines).
2. Use Node 24 and the Other framework preset. Confirm the [build settings](https://vercel.com/docs/deployments/configure-a-build) use `npm ci --prefix web`, `npm run build --prefix web` and output directory `web/out`. No environment variables, API keys, databases or Vercel functions are required. Review automatic deployments before enabling the integration.
3. After deployment, verify the production domain opens in a signed-out browser without Vercel Authentication. Refresh all six routes, including `/stores/` and `/sql/`. Confirm the worker, Wasm and Parquet requests return 200, check the DuckDB-Wasm footer, execute Reconcile and compare the totals. Check the charts and both themes at desktop and mobile widths.
4. Monitor usage. The [documented limits](https://vercel.com/docs/limits) include 45 minutes per build and a 100 MB Hobby CLI source upload cap. Deploy from source and exclude generated directories. The prepared export is about 16.33 MB. The main Wasm module transfers as a 9.22 MB gzip file and expands to 41.33 MB. Serve the file as application/gzip and let the application decompress it. Avoid an extra Content-Encoding header for the stored gzip layer. The [Hobby allowances](https://vercel.com/docs/plans/hobby) include 100 GB fast data transfer and 10 GB fast origin transfer. Traffic and cache misses can exhaust these limits. No paid upgrades are needed for the intended small portfolio demo.

Browser emulation cannot establish memory limits on physical phones. Cache hits and transfer use depend on the network and the deployment.

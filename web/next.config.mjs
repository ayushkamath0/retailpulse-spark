export default {
  output: "export",
  outputFileTracingRoot: process.cwd(),
  trailingSlash: true,
  devIndicators: false,
  webpack(config, { isServer }) {
    // This worker-only library has no server-side responsibilities.
    if (isServer) config.resolve.alias["@duckdb/duckdb-wasm"] = false;
    return config;
  },
  images: { unoptimized: true },
};

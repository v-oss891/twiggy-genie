import type { NextConfig } from "next";

const config: NextConfig = {
  // These load native or wasm files at runtime, so they must not be bundled.
  serverExternalPackages: ["pg", "@electric-sql/pglite"],
};

export default config;

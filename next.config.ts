import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  // Other lockfiles exist higher up this machine's folders; pin the root here.
  turbopack: { root: path.resolve(".") },
  poweredByHeader: false,
};

export default config;

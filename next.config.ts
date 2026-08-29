import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Allow importing WGSL as ShaderSource via @vgpu/wgsl loaders (see skills/vgpu nextjs.docs.md).
  // Turbopack (Next 15.5+): `turbopack.rules`; Webpack: `webpack` hook.
  turbopack: {
    rules: {
      "*.wgsl": {
        loaders: ["@vgpu/wgsl/loader-webpack"],
        as: "*.js",
      },
    },
  },
  webpack(config: { module?: { rules?: unknown[] } }) {
    config.module ??= {};
    config.module.rules ??= [];
    (config.module.rules as unknown[]).push({
      test: /\.wgsl$/,
      loader: "@vgpu/wgsl/loader-webpack",
    });
    return config;
  },
};

export default nextConfig;

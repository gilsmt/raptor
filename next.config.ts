import type { NextConfig } from "next";

const shaderExtension = /\.wgsl$/;

const nextConfig: NextConfig = {
    // Allow importing WGSL as ShaderSource via @vgpu/wgsl loaders (see skills/vgpu nextjs.docs.md).
    // Turbopack (Next 15.5+): `turbopack.rules`; Webpack: `webpack` hook.
    turbopack: {
        rules: {
            "*.wgsl": {
                as: "*.js",
                loaders: ["@vgpu/wgsl/loader-webpack"],
            },
        },
    },
    webpack(config: { module?: { rules?: unknown[] } }) {
        config.module ??= {};
        config.module.rules ??= [];
        (config.module.rules as unknown[]).push({
            loader: "@vgpu/wgsl/loader-webpack",
            test: shaderExtension,
        });
        return config;
    },
};

export default nextConfig;

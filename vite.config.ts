import path from "path";
const __dirname = import.meta.dirname;
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { inspectAttr } from "kimi-plugin-inspect-react";

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    {
      name: "kimi-preview-host",
      config(config) {
        const hosts = config.server?.allowedHosts;
        if (hosts === true || hosts?.includes("3000.proxy.internal")) return;
        return { server: { allowedHosts: ["3000.proxy.internal"] } };
      },
    },
    inspectAttr(),
    react(),
  ],
  server: {
    port: 3000,
    watch: {
      ignored: [
        "**/*.tmpdir/**",
        "**/.*.tmpdir/**",
        "**/.test-shots/**",
        "**/.tmp-models/**",
      ],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    // 使用外部 WASM 胶水（dist/ort.wasm.min.mjs）而不是内联版本：
    // 内联版本在多线程（numThreads>1）时会用 app bundle 的 URL 创建 worker，
    // worker 里没有 document，会报 "document is not defined"。
    conditions: ["onnxruntime-web-use-extern-wasm"],
  },
  envDir: path.resolve(__dirname),
  build: {
    outDir: path.resolve(__dirname, "dist/public"),
    emptyOutDir: true,
  },
});

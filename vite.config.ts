import path from "path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "./",
  build: {
    modulePreload: { polyfill: false },
    outDir: "./docs",
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalizedId = id.replaceAll("\\", "/");
          if (
            normalizedId.includes(
              "/node_modules/@huggingface/transformers/",
            )
          )
            return "transformers";
          if (
            normalizedId.includes("/node_modules/onnxruntime-web/") ||
            normalizedId.includes("/node_modules/onnxruntime-common/")
          )
            return "onnxruntime";
        },
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
});

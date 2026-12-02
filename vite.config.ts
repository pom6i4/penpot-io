import { defineConfig } from "vite";
import { resolve } from "path";

function normalizeBase(raw?: string): string {
  const trimmed = (raw || "/").trim();
  if (!trimmed || trimmed === "/") return "/";
  const withLead = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLead.endsWith("/") ? withLead : `${withLead}/`;
}

const pluginBase = normalizeBase(process.env.PLUGIN_BASE);

// Two separate builds: UI (standard) and Plugin (IIFE sandbox)
export default defineConfig(() => {
  if (process.env.BUILD_TARGET === "plugin") {
    return {
      define: {
        __PLUGIN_BASE__: JSON.stringify(pluginBase),
      },
      build: {
        lib: {
          entry: resolve(__dirname, "src/plugin.ts"),
          name: "PenpotIO",
          fileName: () => "plugin.js",
          formats: ["iife"],
        },
        outDir: "dist",
        emptyOutDir: false,
      },
    };
  }

  return {
    base: "./",
    build: {
      rollupOptions: {
        external: ["@napi-rs/canvas"],
        input: {
          index: "./index.html",
        },
        output: {
          entryFileNames: "[name].js",
        },
      },
    },
    preview: {
      port: 4402,
      cors: true,
    },
  };
});

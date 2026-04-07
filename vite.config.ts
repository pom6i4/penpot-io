import { defineConfig } from "vite";
import { resolve } from "path";

// Two separate builds: UI (standard) and Plugin (lib/iife, no code-splitting)
export default defineConfig(({ mode }) => {
    // Plugin sandbox build — single self-contained file
    if (process.env.BUILD_TARGET === "plugin") {
        return {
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

    // UI build — standard HTML entry
    return {
        base: './',
        build: {
            rollupOptions: {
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

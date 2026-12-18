import { defineConfig } from "vite";
import { mkdirSync, writeFileSync } from "node:fs";
import { declarations, frameworks } from "./declarations.mjs";

const files = Object.assign({}, ...frameworks.map(declarations));
mkdirSync("example/.cache", { recursive: true });
writeFileSync("example/.cache/types.json", JSON.stringify(files));

export default defineConfig({
  base: "./",
  worker: { format: "es" },
  optimizeDeps: {
    include: [
      "monaco-languageclient",
      "monaco-languageclient/vscodeApiWrapper",
      "vscode-jsonrpc/browser",
      "monaco-editor",
      "vscode",
      "vscode/localExtensionHost",
      "@codingame/monaco-vscode-api",
    ],
  },
  build: { target: "esnext", chunkSizeWarningLimit: 6000 },
});

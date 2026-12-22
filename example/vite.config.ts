import { defineConfig } from "vite";
import { writeFileSync } from "node:fs";
import { declarations, frameworks } from "./declarations.mjs";

const files = Object.assign({}, ...frameworks.map(declarations));
writeFileSync("example/types.json", JSON.stringify(files));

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

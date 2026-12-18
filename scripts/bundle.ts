import { build } from "rolldown";

await build({
  input: "src/index.ts",
  platform: "browser",
  external: /^typescript(?:\/|$)/,
  transform: { target: "es2022" },
  output: { file: "dist/index.js", format: "esm" },
});

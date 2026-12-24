import { createLanguageServer } from "@gytx-ai-slops/ts-browser-content-mapper";
import vue from "@gytx-ai-slops/ts-browser-content-mapper/vue";
import mdx from "@gytx-ai-slops/ts-browser-content-mapper/mdx";
import svelte from "@gytx-ai-slops/ts-browser-content-mapper/svelte";
import source wasm from "@gytx-ai-slops/ts-browser-content-mapper/tsc.wasm";
import typeFiles from "./types.json" with { type: "json" };
import { sourceFiles } from "./projects";

export default await createLanguageServer({
  wasm,
  files: { ...typeFiles, ...sourceFiles() },
  mappers: [vue, mdx, svelte],
  enableAPI: true,
  onMapperError: (name, method, error) => console.error(name, method, error),
  postMessage: (message) => self.postMessage(message),
});

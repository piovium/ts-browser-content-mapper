import { createLanguageServer } from "ts-browser-content-mapper";
import vue from "ts-browser-content-mapper/vue";
import mdx from "ts-browser-content-mapper/mdx";
import svelte from "ts-browser-content-mapper/svelte";
import wasm from "ts-browser-content-mapper/tsc.wasm?url";
import declarations from "./.cache/types.json?url";
import { sourceFiles } from "./projects";

const server = fetch(declarations).then(async (response) =>
  createLanguageServer({
    wasm,
    files: { ...(await response.json()), ...sourceFiles() },
    mappers: [vue, mdx, svelte],
    onMapperError: (name, method, error) => console.error(name, method, error),
    postMessage: (message) => self.postMessage(message),
  }),
);
self.onmessage = async ({ data }) => (await server).send(data);

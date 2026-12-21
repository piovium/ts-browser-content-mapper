// @ts-check
// Supplied as the browser preamble of the official server by scripts/adapters.ts.
import path from "path-browserify";
import * as compiler from "svelte/compiler";
import { createTsgoFacade, internalHelpers, svelte2tsx } from "svelte2tsx/tsgo";

/** @typedef {Omit<import('@gytx-ai-slops/ts-browser-content-mapper').MapperConnection, 'dispose'>} Requests */
/** @type {Partial<Requests>} */
const handlers = {};
const connection = {
  /**
   * @template {keyof Requests} K
   * @param {K} method
   * @param {Requests[K]} handler
   */
  onRequest(method, handler) {
    handlers[method] = handler;
  },
};
let closed = false;
const fsSystem = { readFile: host.readFile };
const loadProjectSvelteConfig = async () => ({
  compilerOptions: {},
  identity: "browser",
  watchedFiles: [],
});

async function createProjectContext() {
  const modules = path.join(host.cwd, "node_modules");
  const globalTypes = [
    "svelte2tsx/svelte-shims-v4.d.ts",
    "svelte2tsx/svelte-native-jsx.d.ts",
    host.readFile(path.join(modules, "svelte/svelte-html.d.ts")) === undefined
      ? "svelte2tsx/svelte-jsx-v4.d.ts"
      : "svelte/svelte-html.d.ts",
  ];
  return {
    compiler,
    isSvelte3: false,
    globalTypes: globalTypes.map((file) => path.join(modules, file)),
    typescript: await createTsgoFacade(),
  };
}
export default {
  ...handlers,
  dispose() {
    closed = true;
  },
};

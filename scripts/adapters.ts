import { build, type Plugin } from "rolldown";
import { dirname, resolve, sep } from "node:path";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

const read = (file: string) => readFileSync(file, "utf8");
const replace = (text: string, from: string | RegExp, to: string) => {
  const updated = text.replace(from, to);
  if (updated === text)
    throw new Error("Upstream adapter source changed: " + from);
  return updated;
};

// These versions expose Node stdio servers. Bundle the upstream requests in a
// per-connection closure so project maps and parse caches are never shared.
const packages = {
  vue: "@vue/content-mapper",
  svelte: "@sveltejs/ts-content-mapper",
  mdx: "@mdx-js/content-mapper",
};

const shims: Record<string, string> = {
  "node:fs": "export const readFileSync = host.readFile",
  "node:util": "export const inspect = String",
  "node:url": 'export const pathToFileURL = path => new URL("file://" + path)',
  "node:assert/strict":
    "export default { ok(v, message) { if (!v) throw new Error(message) } }",
  // Only used for config equality. Intern the full signature instead of hashing it.
  "node:crypto": `const ids = new Map()
    export function createHash() {
      return { update(value) {
        if (!ids.has(value)) ids.set(value, String(ids.size))
        return { digest: () => ids.get(value) }
      } }
    }`,
  "import-meta-resolve":
    'export function resolve() { throw new Error("External plugins are unavailable") }',
};

const browserPlugin: Plugin = {
  name: "browser-mappers",
  resolveId(id) {
    if (Object.hasOwn(shims, id)) return "\0" + id;
  },
  load(id) {
    if (id.startsWith("\0")) return shims[id.slice(1)];
  },
  transform(code, id) {
    const path = id.replaceAll("\\", "/");
    // Keep Vue's AST adapter, truncation diagnostics, batching and leases. Use
    // the reactor API in place of its Node package resolver and process.
    if (path.endsWith("/typescript/loadTypeScript.js")) {
      let text = replace(
        code,
        /const fs = [\s\S]*?function loadTypeScript\(packageJsonPath\) \{/,
        `
      const loaded = new Map(), maxLeases = 128, maxIdleTime = 1000
      function resolveTypeScriptPackageJson() {}
      function resolveTypeScriptModule() {}
      function loadTypeScript(packageJsonPath) {`,
      );
      text = replace(
        text,
        /const ast = packageJsonPath[\s\S]*?;/,
        "const ast = tsAst;",
      );
      text = replace(
        text,
        /const \{ API \} = packageJsonPath[\s\S]*?return \{ api, idleRelease \};/,
        `
      const api = host.api
      let timer
      const idleRelease = { refresh() {
        clearTimeout(timer)
        timer = setTimeout(() => {
          try { api.batch(...releaseLeases()) } catch { /* worker closed */ }
        }, maxIdleTime)
      } }
      return { api, idleRelease };`,
      );
      return text;
    }
    if (path.endsWith("/options/compilerOptions.js")) {
      return replace(
        code,
        "require?.resolve(name, { paths: [rootDir] })",
        "undefined",
      );
    }

    // svelte2tsx's TS7 facade consumes the exact same sync API as Vue.
    if (path.endsWith("/svelte2tsx/tsgo.mjs")) {
      let text = replace(code, /^import .* from '(module|path|url)';$/gm, "");
      text = replace(
        text,
        /async function loadTypeScript7[\s\S]*?\n}/,
        `
      async function loadTypeScript7() {
        return { ast: tsAst, sync: { API: class {
          constructor() {
            return { createSourceFile: host.api.createSourceFile, batch: host.api.batch.bind(host.api), close() {} }
          }
        } } }
      }`,
      );
      return text;
    }
    if (path.endsWith("/adapters/svelte.js")) {
      // All four JSON-RPC handlers, including parse recovery, come directly
      // from the installed mapper. Only replace stdio and Node module discovery.
      const server = read(
        "node_modules/@sveltejs/ts-content-mapper/dist/server.js",
      );
      const between = (a: string, b: string) => {
        const start = server.indexOf(a),
          end = server.indexOf(b, start);
        if (start < 0 || end < start)
          throw new Error("Svelte mapper entry changed");
        return server.slice(start, end);
      };
      const handlers =
        between("connection.onRequest('initialize'", "connection.listen()") +
        between("function getOrCreate(", "/** `ts.sys`") +
        server.slice(server.indexOf("const DEFAULT_TYPINGS_NAMESPACE"));
      return replace(code, "export default", handlers + "\nexport default");
    }
  },
};

const inputs = new Set<string>();
for (const id of Object.keys(packages) as (keyof typeof packages)[]) {
  const name = packages[id];
  const { version, typescript } = JSON.parse(
    read("node_modules/" + name + "/package.json"),
  );
  const { exec, ...options } = typescript.contentMapper;
  const files: Record<string, string> = {};
  for (const path of {
    vue: [
      "@vue/content-mapper/types/template-helpers.d.ts",
      "@vue/content-mapper/types/vue-3.4-shims.d.ts",
    ],
    svelte: [
      "svelte2tsx/svelte-shims-v4.d.ts",
      "svelte2tsx/svelte-native-jsx.d.ts",
      "svelte2tsx/svelte-jsx-v4.d.ts",
    ],
    mdx: [],
  }[id])
    files["node_modules/" + path] = read("node_modules/" + path);
  const {
    output: [chunk],
  } = await build({
    input: "adapters/" + id + ".js",
    write: false,
    platform: "browser",
    resolve: {
      conditionNames: ["worker", "module", "browser"],
      alias: {
        "node:path/posix": "path-browserify",
        "node:path": "path-browserify",
        path: "path-browserify",
      },
    },
    transform: {
      target: "es2022",
      define: {
        "process.env.NODE_ENV": '"production"',
        "process.env.SVELTE_TS_CONTENT_MAPPER_EMIT_ON_TEMPLATE_ERROR": '"true"',
        setImmediate: "setTimeout",
        clearImmediate: "clearTimeout",
        "process.cwd": "browserCwd",
        __dirname: "undefined",
      },
    },
    plugins: [browserPlugin],
    output: {
      format: "iife",
      name: "adapter",
      exports: "default",
      codeSplitting: false,
      minify: true,
      comments: { legal: true },
    },
  });
  if (chunk.imports.length)
    throw new Error("External imports: " + chunk.imports.join(", "));
  for (const input of chunk.moduleIds) inputs.add(input);
  writeFileSync(
    "dist/" + id + ".js",
    `
${id === "mdx" ? "" : "import * as tsAst from 'typescript/ast'"}
function create(host) {
  const browserCwd = () => host.cwd
  ${chunk.code}
  return adapter
}
export default { ...${JSON.stringify({ name, version, ...options, files })}, create }
`,
  );
  writeFileSync(
    "dist/" + id + ".d.ts",
    "declare const mapper: import('./index.js').ContentMapper\nexport default mapper\n",
  );
}

// Include the mapper manifests' notices even when the server is inlined, as
// well as the licenses of the npm packages that actually entered the bundles.
const licenses = new Map<string, string>();
// These npm archives give the MIT attribution in README and package.json.
const mit = read("node_modules/@mdx-js/content-mapper/LICENSE").split(
  "Permission is hereby",
)[1];
const attributions = new Map([
  ["locate-character@3.0.0", "Copyright (c) Rich Harris"],
  ["is-reference@3.0.3", "Copyright (c) Rich Harris"],
  ["format@0.2.2", "Copyright 2010 - 2014 Sami Samhuri sami@samhuri.net"],
]);
for (const file of [
  ...inputs,
  ...Object.values(packages).map(
    (name) => "node_modules/" + name + "/package.json",
  ),
]) {
  if (file.startsWith("\0")) continue;
  let root = dirname(resolve(file));
  while (root.includes(sep + "node_modules" + sep)) {
    if (existsSync(root + "/package.json")) {
      const { name, version, license } = JSON.parse(
        read(root + "/package.json"),
      );
      if (name && version) {
        const key = name + "@" + version;
        const texts = readdirSync(root).filter((f) =>
          /^(licen[sc]e|notice|copying)([-.].*)?$/i.test(f),
        );
        if (attributions.has(key)) {
          licenses.set(
            key,
            attributions.get(key) + "\n\nPermission is hereby" + mit,
          );
          break;
        }
        if (!texts.length)
          throw new Error("Missing license for " + key + " (" + license + ")");
        licenses.set(key, texts.map((f) => read(root + "/" + f)).join("\n"));
        break;
      }
    }
    root = dirname(root);
  }
}
writeFileSync(
  "dist/MAPPERS.txt",
  [...licenses.keys()]
    .sort()
    .map((key) => "------- " + key + " -------\n" + licenses.get(key))
    .join("\n\n"),
);

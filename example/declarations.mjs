// @ts-check
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { readFileSync, readdirSync, realpathSync } from "node:fs";

const roots = { vue: "vue", svelte: "svelte", mdx: "@types/react" };
export const frameworks = /** @type {(keyof typeof roots)[]} */ (
  Object.keys(roots)
);

// Mirror the installed declarations under ordinary npm paths in WASI. No
// dependency JavaScript or local absolute paths enter the virtual workspace.
/** @param {keyof typeof roots} language */
export function declarations(language) {
  /** @type {Record<string, string>} */
  const files = {};
  const allowed = [
    "@vue/runtime-dom",
    "@vue/runtime-core",
    "@vue/reactivity",
    "@vue/shared",
    "@vue/compiler-dom",
    "@vue/compiler-core",
    "csstype",
  ];
  /**
   * @param {string} name
   * @param {string} from
   */
  function add(name, from) {
    const prefix = "node_modules/" + name + "/";
    if (prefix + "package.json" in files) return;
    const path = realpathSync(
      createRequire(from).resolve(name + "/package.json"),
    );
    const root = dirname(path);
    const manifest = readFileSync(path, "utf8");
    files[prefix + "package.json"] = manifest;
    /** @param {string} dir */
    function collect(dir) {
      for (const item of readdirSync(join(root, dir), {
        withFileTypes: true,
      })) {
        const rel = dir + item.name;
        if (item.isDirectory() && item.name !== "node_modules")
          collect(rel + "/");
        else if (item.isFile() && /\.d\.[cm]?ts$/.test(rel))
          files[prefix + rel] = readFileSync(join(root, rel), "utf8");
      }
    }
    collect("");
    for (const dep of Object.keys(JSON.parse(manifest).dependencies ?? {})) {
      if (allowed.includes(dep)) add(dep, path);
    }
  }
  add(roots[language], import.meta.url);
  return files;
}

// @ts-check
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createLanguageServer } from "ts-browser-content-mapper";
import { declarations, frameworks } from "../example/declarations.mjs";

const wasm = await WebAssembly.compile(
  readFileSync(
    new URL(import.meta.resolve("ts-browser-content-mapper/tsc.wasm")),
  ),
);
const rootUri = "file:///workspace";

/** @import {CompletionList, Diagnostic, Location, LocationLink} from 'vscode-languageclient/browser' */
/** @import {ContentMapper} from 'ts-browser-content-mapper' */
/**
 * @param {import('node:test').TestContext} t
 * @param {Record<string, string>} files
 * @param {ContentMapper} mapper
 */
async function connect(t, files, mapper) {
  let id = 0;
  const pending = new Map();
  const server = await createLanguageServer({
    files,
    wasm,
    mappers: [mapper],
    postMessage({ id, method, params, result, error }) {
      if (id == null) return;
      if (method) {
        const result =
          method === "workspace/configuration"
            ? params.items.map(() => null)
            : null;
        server.send({ jsonrpc: "2.0", id, result });
      } else {
        const p = pending.get(id);
        pending.delete(id);
        if (error) p.reject(new Error(error.message));
        else p.resolve(result);
      }
    },
  });
  t.after(() => server.dispose());
  /**
   * @param {string} method
   * @param {unknown} [params]
   */
  const notify = (method, params) =>
    server.send({ jsonrpc: "2.0", method, params });
  /**
   * @param {string} method
   * @param {unknown} [params]
   */
  const request = (method, params) =>
    new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject });
      server.send({ jsonrpc: "2.0", method, params, id });
    });
  const init = await request("initialize", {
    rootUri,
    processId: null,
    initializationOptions: { runExternalCode: true },
    capabilities: {
      workspace: { configuration: true },
      textDocument: { diagnostic: {} },
    },
  });
  assert.equal(init.capabilities.positionEncoding, "utf-16");
  notify("initialized", {});
  return { notify, request, server };
}

for (const lang of frameworks) {
  test(
    lang + " official mapper, cross-file LSP and incremental edit",
    { timeout: 15000 },
    async (t) => {
      const { default: mapper } = await import(
        "ts-browser-content-mapper/" + lang
      );
      const dir = "example/projects/" + lang + "/";
      const files = declarations(lang);
      for (const path of readdirSync(dir))
        files[path] = readFileSync(dir + path, "utf8");
      const { notify, request, server } = await connect(t, files, mapper);
      const name = "Product." + lang;
      const uri = rootUri + "/" + name;
      const text = files[name]
        .replace(/^(.*product\.stock)/m, "🎧 $1")
        .replaceAll("\n", "\r\n");
      const lines = text.split("\n");
      const line = lines.findIndex((s) => s.includes("product.stock"));
      const position = { line, character: lines[line].indexOf("stock") };
      const range = {
        start: position,
        end: { line, character: position.character + 5 },
      };
      const textDocument = { uri };
      /**
       * @param {string} method
       * @param {typeof position} [pos]
       */
      const query = (method, pos) =>
        request("textDocument/" + method, { textDocument, position: pos });
      notify("textDocument/didOpen", {
        textDocument: { uri, languageId: lang, text, version: 1 },
      });
      /** @type {Diagnostic[]} */
      const diagnostics = (await query("diagnostic")).items;
      assert.deepEqual(
        diagnostics.map((d) => [d.code, d.range]),
        [[2339, range]],
        JSON.stringify(diagnostics),
      );
      /** @type {CompletionList} */
      const completions = await query("completion", position);
      assert.ok(completions.items.some((i) => i.label === "quantity"));
      const product = { line, character: position.character - 4 };
      assert.match((await query("hover", product)).contents.value, /Product/);
      /** @type {(Location | LocationLink)[]} */
      const locations = await query("definition", product);
      assert.ok(
        locations.some((l) =>
          ("uri" in l ? l.uri : l.targetUri).endsWith("/catalog.ts"),
        ),
        JSON.stringify(locations),
      );
      notify("textDocument/didChange", {
        textDocument: { uri, version: 2 },
        contentChanges: [{ range, text: "quantity" }],
      });
      assert.deepEqual((await query("diagnostic")).items, []);
      server.updateFiles({
        "catalog.ts": files["catalog.ts"].replaceAll("quantity", "stock"),
      });
      assert.equal((await query("diagnostic")).items[0]?.code, 2339);
      notify("textDocument/didClose", { textDocument });
      await request("shutdown");
      notify("exit");
      server.dispose();
      assert.throws(() => server.send({}), /disposed/);
    },
  );
}

test(
  "async third-party mapper translates diagnostics after a DSL prefix",
  { timeout: 10000 },
  async (t) => {
    const text = 'print "hello".missing';
    /** @type {ContentMapper} */
    const mapper = {
      name: "print-content-mapper",
      version: "1.0.0",
      extensions: [".print"],
      create: () => ({
        initialize: () => ({
          positionEncoding: "utf-16",
          diagnosticSource: "print",
        }),
        openProject: () => ({}),
        closeProject() {},
        async transform({ content }) {
          await new Promise((resolve) => setTimeout(resolve, 5));
          const expr = content.slice(6);
          return {
            text: expr,
            extension: ".ts",
            mappings: [[0, expr.length, 6, expr.length, 0]],
          };
        },
      }),
    };
    const { request, notify } = await connect(
      t,
      {
        "tsconfig.json": JSON.stringify({
          contentMappers: [
            { package: mapper.name, extensions: mapper.extensions },
          ],
        }),
        "demo.print": text,
      },
      mapper,
    );
    const uri = rootUri + "/demo.print";
    notify("textDocument/didOpen", {
      textDocument: { uri, text, version: 1, languageId: "print" },
    });
    const { items } = await request("textDocument/diagnostic", {
      textDocument: { uri },
    });
    assert.equal(items.length, 1);
    assert.equal(items[0].code, 2339);
    assert.equal(items[0].range.start.character, text.indexOf("missing"));
  },
);

test("rejects duplicate mappers and non-normalized file names", async () => {
  const options = { wasm, files: {}, mappers: [], postMessage() {} };
  const { default: mapper } = await import("ts-browser-content-mapper/mdx");
  await assert.rejects(
    createLanguageServer({ ...options, mappers: [mapper, mapper] }),
    /Duplicate/,
  );
  await assert.rejects(
    createLanguageServer({ ...options, files: { "../escape": "" } }),
    /POSIX/,
  );
});

import { readFileSync, readdirSync } from "node:fs";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { RequestMessage, ResponseMessage } from "vscode-jsonrpc";
import type {
  CompletionList,
  ConfigurationParams,
  FullDocumentDiagnosticReport,
  InitializeResult,
  Location,
  LocationLink,
  MarkupContent,
  Position,
} from "vscode-languageclient/browser";
import {
  connectAPI,
  createLanguageServer,
  type ContentMapper,
} from "@gytx-ai-slops/ts-browser-content-mapper";
import source wasm from "@gytx-ai-slops/ts-browser-content-mapper/tsc.wasm";
import { declarations, frameworks } from "../example/declarations.mjs";

const rootUri = "file:///workspace";

interface DocumentResults {
  diagnostic: FullDocumentDiagnosticReport;
  completion: CompletionList;
  hover: { contents: MarkupContent };
  definition: (Location | LocationLink)[];
}

async function connect(
  t: TestContext,
  files: Record<string, string>,
  mapper?: ContentMapper,
) {
  let id = 0;
  const pending = new Map<number, PromiseWithResolvers<unknown>>();
  const server = await createLanguageServer({
    files,
    wasm,
    mappers: mapper ? [mapper] : [],
    postMessage(message) {
      const rpc = message as RequestMessage | ResponseMessage;
      if (rpc.id == null) return;
      if ("method" in rpc) {
        const result =
          rpc.method === "workspace/configuration"
            ? (rpc.params as ConfigurationParams).items.map(() => null)
            : null;
        server.send({ jsonrpc: "2.0", id: rpc.id, result });
        return;
      }
      assert.ok(typeof rpc.id === "number");
      const p = pending.get(rpc.id);
      assert.ok(p, "Unexpected LSP response ID " + rpc.id);
      pending.delete(rpc.id);
      if (rpc.error) p.reject(new Error(rpc.error.message));
      else p.resolve(rpc.result);
    },
  });
  t.after(() => server.dispose());
  const notify = (method: string, params?: unknown) =>
    server.send({ jsonrpc: "2.0", method, params });
  function request<T = unknown>(method: string, params?: unknown) {
    const response = Promise.withResolvers<unknown>();
    pending.set(++id, response);
    server.send({ jsonrpc: "2.0", method, params, id });
    return response.promise as Promise<T>;
  }
  const init = await request<InitializeResult>("initialize", {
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
  return { notify, request, server, capabilities: init.capabilities };
}

for (const lang of frameworks) {
  test(
    lang + " official mapper, cross-file LSP and incremental edit",
    { timeout: 15000 },
    async (t) => {
      const { default: mapper } = await import(
        "@gytx-ai-slops/ts-browser-content-mapper/" + lang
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
        .replace(/\r?\n/g, "\r\n");
      const lines = text.split("\n");
      const line = lines.findIndex((s) => s.includes("product.stock"));
      const position = { line, character: lines[line].indexOf("stock") };
      const range = {
        start: position,
        end: { line, character: position.character + 5 },
      };
      const textDocument = { uri };
      const query = <K extends keyof DocumentResults>(
        method: K,
        pos?: Position,
      ) =>
        request<DocumentResults[K]>("textDocument/" + method, {
          textDocument,
          position: pos,
        });
      notify("textDocument/didOpen", {
        textDocument: { uri, languageId: lang, text, version: 1 },
      });
      const diagnostics = (await query("diagnostic")).items;
      assert.deepEqual(
        diagnostics.map((d) => [d.code, d.range]),
        [[2339, range]],
        JSON.stringify(diagnostics),
      );
      const completions = await query("completion", position);
      assert.ok(completions.items.some((i) => i.label === "quantity"));
      const product = { line, character: position.character - 4 };
      assert.match((await query("hover", product)).contents.value, /Product/);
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
    const mapper: ContentMapper = {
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
    const { items } = await request<FullDocumentDiagnosticReport>(
      "textDocument/diagnostic",
      {
        textDocument: { uri },
      },
    );
    assert.equal(items.length, 1);
    assert.equal(items[0].code, 2339);
    assert.equal(items[0].range.start.character, text.indexOf("missing"));
  },
);

test("rejects duplicate mappers and non-normalized file names", async () => {
  const options = { wasm, files: {}, mappers: [], postMessage() {} };
  const { default: mapper } =
    await import("@gytx-ai-slops/ts-browser-content-mapper/mdx");
  await assert.rejects(
    createLanguageServer({ ...options, mappers: [mapper, mapper] }),
    /Duplicate/,
  );
  await assert.rejects(
    createLanguageServer({ ...options, files: { "../escape": "" } }),
    /POSIX/,
  );
});

test("LSP clients cannot open SDK sessions by default", async (t) => {
  const { capabilities, request } = await connect(t, { "tsconfig.json": "{}" });
  assert.partialDeepStrictEqual(capabilities.textDocumentSync, { save: true });
  await assert.rejects(
    request("typescript/initializeAPIConnection"),
    /InvalidRequest/,
  );
});

test("early SDK requests return a JSON-RPC error through postMessage", async (t) => {
  const messages: unknown[] = [];
  const server = await createLanguageServer({
    wasm,
    files: {},
    mappers: [],
    enableAPI: true,
    postMessage: (message) => messages.push(message),
  });
  t.after(() => server.dispose());
  const method = "typescript/initializeAPIConnection";
  server.send({ jsonrpc: "2.0", method });
  assert.deepEqual(messages, []);
  server.send({ jsonrpc: "2.0", method, id: "early" });
  assert.partialDeepStrictEqual(messages, [
    { jsonrpc: "2.0", id: "early", error: { code: -32603 } },
  ]);
});

test("API sessions read the live LSP overlay and can reconnect", async (t) => {
  const { server, notify } = await connect(t, {
    "a.ts": "const disk = 1;",
    "tsconfig.json": "{}",
  });
  const text = "const unsaved = 2;";
  notify("textDocument/didOpen", {
    textDocument: {
      uri: rootUri + "/a.ts",
      languageId: "typescript",
      text,
      version: 1,
    },
  });
  for (let i = 0; i < 2; i++) {
    await using api = connectAPI(server.initializeAPIConnection());
    await using snapshot = await api.getCurrentLanguageServerSnapshot();
    const project = await snapshot.getDefaultProjectForFile("/workspace/a.ts");
    const file = await project?.program.getSourceFile("/workspace/a.ts");
    assert.equal(file?.text, text);
  }
});

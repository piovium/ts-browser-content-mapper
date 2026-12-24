import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Worker } from "node:worker_threads";
import {
  createMessageConnection,
  PortMessageReader,
  PortMessageWriter,
} from "vscode-jsonrpc/node";
import type {
  FullDocumentDiagnosticReport,
  InitializeResult,
} from "vscode-languageclient/browser";
import { connectAPI } from "@gytx-ai-slops/ts-browser-content-mapper";

const rootUri = "file:///workspace";
const init = {
  processId: null,
  rootUri,
  capabilities: { textDocument: { diagnostic: {} } },
};

function start(t: TestContext, files: Record<string, string>) {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), {
    workerData: files,
  });
  const client = createMessageConnection(
    new PortMessageReader(worker),
    new PortMessageWriter(worker),
  );
  t.after(async () => {
    client.dispose();
    await worker.terminate();
  });
  client.onRequest(() => null);
  client.listen();
  return client;
}

test(
  "Worker reports startup failures on initialize",
  { timeout: 10000 },
  async (t) => {
    const client = start(t, { "../escape": "" });
    await assert.rejects(client.sendRequest("initialize", init), /POSIX/);
  },
);

test(
  "Worker opens fresh SDK sessions and persists didSave after close",
  { timeout: 10000 },
  async (t) => {
    const consumer =
      'import { value } from "./a b"; export const check: number = value;';
    const client = start(t, {
      "tsconfig.json": "{}",
      "a b.ts": 'export const value = "old";',
      "consumer.ts": consumer,
    });
    const { capabilities } = await client.sendRequest<InitializeResult>(
      "initialize",
      init,
    );
    assert.partialDeepStrictEqual(capabilities.textDocumentSync, {
      save: { includeText: true },
    });
    await client.sendNotification("initialized", {});
    const uri = rootUri + "/consumer.ts";
    await client.sendNotification("textDocument/didOpen", {
      textDocument: {
        uri,
        languageId: "typescript",
        version: 1,
        text: consumer,
      },
    });
    const diagnostics = () =>
      client.sendRequest<FullDocumentDiagnosticReport>(
        "textDocument/diagnostic",
        { textDocument: { uri } },
      );
    assert.deepEqual(
      (await diagnostics()).items.map((d) => d.code),
      [2322],
    );

    const textDocument = { uri: rootUri + "/a%20b.ts" };
    const text = "export const value = 42;";
    await client.sendNotification("textDocument/didOpen", {
      textDocument: {
        ...textDocument,
        languageId: "typescript",
        version: 1,
        text,
      },
    });
    for (let i = 0; i < 2; i++) {
      const { pipe } = await client.sendRequest<{ pipe: string }>(
        "typescript/initializeAPIConnection",
      );
      await using api = connectAPI(pipe);
      await using snapshot = await api.getCurrentLanguageServerSnapshot();
      const project =
        await snapshot.getDefaultProjectForFile("/workspace/a b.ts");
      const file = await project?.program.getSourceFile("/workspace/a b.ts");
      assert.equal(file?.text, text);
    }
    await client.sendNotification("textDocument/didSave", {
      textDocument,
      text,
    });
    await client.sendNotification("textDocument/didClose", { textDocument });
    assert.deepEqual((await diagnostics()).items, []);
    await client.sendRequest("shutdown");
    await client.sendNotification("exit");
  },
);

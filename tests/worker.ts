import { parentPort, workerData } from "node:worker_threads";
import { createLanguageServer } from "@gytx-ai-slops/ts-browser-content-mapper";
import source wasm from "@gytx-ai-slops/ts-browser-content-mapper/tsc.wasm";

const port = parentPort!;
const postMessage = (message: unknown) => port.postMessage(message);
let server: ReturnType<typeof createLanguageServer> | undefined;

port.on("message", async (data) => {
  try {
    server ??= createLanguageServer({
      wasm,
      files: workerData,
      mappers: [],
      enableAPI: true,
      postMessage,
    });
    (await server).send(data);
  } catch (error) {
    if (!data.method || data.id == null) throw error;
    postMessage({
      jsonrpc: "2.0",
      id: data.id,
      error: { code: -32603, message: String(error) },
    });
  }
});

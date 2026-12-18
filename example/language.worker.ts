// Listen for LSP messages while the server initializes its WASM module.
const serverMod = import("./server");

self.onmessage = async ({ data }) => (await serverMod).default.send(data);

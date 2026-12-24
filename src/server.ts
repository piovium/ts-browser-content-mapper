import { API } from "typescript/sync";
import {
  instantiateWasm,
  WasmTransport,
  type WasmReactorExports,
} from "typescript/wasm";
import type {
  DidSaveTextDocumentParams,
  InitializeResult,
} from "vscode-languageclient/browser";
import type { MapperConnection } from "./protocol.js";

export interface MapperHost {
  cwd: string;
  api: API;
  readFile(path: string): string | undefined;
}

export interface ContentMapper {
  name: string;
  version: string;
  extensions: readonly string[];
  compilerOptions?: readonly string[];
  dynamicConfig?: boolean;
  /** Paths relative to the workspace root, e.g. declaration files. */
  files?: Record<string, string>;
  create(host: MapperHost): MapperConnection;
}

export interface ServerOptions {
  /** Compiled module or URL of this package's tsc.wasm export. */
  wasm: WebAssembly.Module | string | URL;
  /** Absolute POSIX path. Defaults to /workspace. */
  cwd?: string;
  /** Paths can be absolute, or relative to cwd. Include a tsconfig.json. */
  files: Record<string, string>;
  mappers: readonly ContentMapper[];
  /** Allow LSP clients to open SDK connections and sync saved text to the file system. Defaults to false. */
  enableAPI?: boolean;
  /** Deliver outgoing LSP messages to the client, including server requests. */
  postMessage(message: unknown): void;
  onMapperError?(name: string, method: string, error: unknown): void;
  onError?(error: unknown): void;
}

export interface LanguageServer {
  /** After LSP initialization, open a private channel for one connectAPI client. */
  initializeAPIConnection(): string;
  /** Forward a JSON-RPC message from an LSP client. */
  send(message: unknown): void;
  /** Change the backing file system and notify the LSP server. Use didChange for open buffers. */
  updateFiles(changes: Record<string, string | null>): void;
  dispose(): void;
}

interface Reactor extends WasmReactorExports {
  browser_open_api(): number;
  browser_close_api(id: number): void;
  browser_start(length: number): number;
  browser_send(length: number, channel: number): number;
  browser_poll(): number;
}

interface BridgeEvent {
  channel: number;
  package?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Each mapper method accepts different JSON-RPC parameters.
  message?: { id?: string | number; method: string; params: any };
  closed?: boolean;
  error?: string;
}

async function compile(source: ServerOptions["wasm"]) {
  if (source instanceof WebAssembly.Module) return source;
  const response = await fetch(source);
  if (!response.ok)
    throw new Error(`Failed to load TypeScript WASM: HTTP ${response.status}`);
  return response.headers.get("content-type") === "application/wasm"
    ? WebAssembly.compileStreaming(response)
    : WebAssembly.compile(await response.arrayBuffer());
}

function absolute(cwd: string, path: string) {
  const full = path.startsWith("/")
    ? path
    : (cwd === "/" ? "/" : cwd + "/") + path;
  if (
    full !== "/" &&
    full
      .slice(1)
      .split("/")
      .some((s) => !s || s === "." || s === ".." || /[\\\0]/.test(s))
  ) {
    throw new Error("Expected normalized POSIX path: " + path);
  }
  return full;
}

/** Create one isolated TypeScript 7.1 LSP session. */
export async function createLanguageServer(
  options: ServerOptions,
): Promise<LanguageServer> {
  const cwd = options.cwd ?? "/workspace";
  const root = cwd === "/" ? "/" : cwd + "/";
  if (!cwd.startsWith("/")) throw new Error("Expected absolute cwd");
  absolute("/", cwd);
  const instance = await instantiateWasm(await compile(options.wasm));
  const wasm = instance.exports as Reactor;
  if (!wasm.browser_start)
    throw new Error("Expected ts-browser-content-mapper/tsc.wasm");
  const transport = new WasmTransport({ instance, cwd });
  const api = new API({ transport });
  const host: MapperHost = {
    cwd,
    api,
    readFile: (path) => transport.readFile(path),
  };
  const registry = new Map<string, ContentMapper>();
  const connections = new Map<number, MapperConnection>();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let polling = false;
  let delay = 0;

  function write(text: string) {
    const bytes = encoder.encode(text);
    const ptr = wasm.get_request_buffer(bytes.length);
    new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes);
    return bytes.length;
  }
  function read() {
    const ptr = wasm.response_ptr();
    const len = wasm.response_len();
    return decoder.decode(new Uint8Array(wasm.memory.buffer, ptr, len));
  }
  function check(status: number) {
    if (status) throw new Error(read());
  }
  function send(message: unknown, channel = 0) {
    if (disposed) throw new Error("Language server disposed");
    check(wasm.browser_send(write(JSON.stringify(message)), channel));
    delay = 0;
    poll();
  }

  async function dispatch({ channel, message, package: name }: BridgeEvent) {
    if (!message) {
      connections.get(channel)?.dispose?.();
      connections.delete(channel);
      return;
    }
    const { method, id, params } = message;
    let response;
    try {
      let mapper = connections.get(channel);
      if (!mapper) {
        const factory = name && registry.get(name);
        if (!factory) throw new Error("Unknown content mapper: " + name);
        mapper = factory.create(host);
        connections.set(channel, mapper);
      }
      if (
        method !== "initialize" &&
        method !== "openProject" &&
        method !== "transform" &&
        method !== "closeProject"
      ) {
        throw new Error("Unsupported content mapper method: " + method);
      }
      const result = await mapper[method](params);
      response = { jsonrpc: "2.0", id, result: result ?? null };
    } catch (error) {
      options.onMapperError?.(name ?? "", method, error);
      response = {
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message: String(error) },
      };
    }
    if (!disposed && id !== undefined) send(response, channel);
  }

  const sessions = new Map<number, BroadcastChannel>();

  function closeSession(id: number, port: BroadcastChannel) {
    sessions.delete(id);
    port.postMessage(null);
    port.close();
    wasm.browser_close_api(id);
  }

  const apiEnabled = options.enableAPI ?? false;
  function initializeAPIConnection() {
    if (!apiEnabled) {
      throw new Error("API connections are disabled");
    }
    if (disposed) {
      throw new Error("Language server disposed");
    }
    check(wasm.browser_open_api());
    const id = Number(read());
    const port = new BroadcastChannel(crypto.randomUUID());
    sessions.set(id, port);
    port.onmessage = ({ data }) => {
      if (!data) return closeSession(id, port);
      send(data, id);
    };
    return port.name;
  }

  // Only intercept client traffic. Mapper and SDK channels have their own IDs.
  let initializeId: number | string | undefined;
  function sendLSP(message: unknown) {
    if (!apiEnabled) {
      return send(message);
    }
    if (disposed) {
      throw new Error("Language server disposed");
    }
    const { method, id, params } = message as {
      method?: string;
      id?: number | string;
      params?: unknown;
    };
    if (method === "typescript/initializeAPIConnection") {
      if (id == null) return;
      let pipe;
      try {
        pipe = initializeAPIConnection();
      } catch (error) {
        options.postMessage({
          jsonrpc: "2.0",
          id,
          error: { code: -32603, message: String(error) },
        });
        return;
      }
      options.postMessage({ jsonrpc: "2.0", id, result: { pipe } });
      return;
    }
    if (method === "initialize") {
      initializeId = id;
    } else if (method === "textDocument/didSave") {
      const { textDocument, text } = params as DidSaveTextDocumentParams;
      if (text !== undefined && textDocument.uri.startsWith("file:///")) {
        const path = decodeURIComponent(new URL(textDocument.uri).pathname);
        if (path.startsWith(root)) server.updateFiles({ [path]: text });
      }
    }
    send(message);
  }

  function postLSP(message: unknown) {
    const response = message as {
      id?: number | string;
      method?: string;
      result?: InitializeResult;
    };
    if (
      initializeId !== undefined &&
      response.id === initializeId &&
      !response.method
    ) {
      initializeId = undefined;
      const sync = response.result?.capabilities.textDocumentSync;
      if (typeof sync === "object") sync.save = { includeText: true };
    }
    options.postMessage(message);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearTimeout(timer);
    for (const [id, port] of sessions) closeSession(id, port);
    for (const mapper of connections.values()) mapper.dispose?.();
    connections.clear();
    api.close();
  }
  function fatal(error: unknown) {
    dispose();
    if (options.onError) options.onError(error);
    else throw error;
  }
  function poll() {
    if (polling || disposed) return;
    polling = true;
    clearTimeout(timer);
    try {
      check(wasm.browser_poll());
      const events: BridgeEvent[] = wasm.response_len()
        ? JSON.parse(read())
        : [];
      for (const event of events) {
        if (event.closed) return dispose();
        if (event.error) throw new Error(event.error);
        const port = sessions.get(event.channel);
        if (port) {
          if (event.message) port.postMessage(event.message);
          else closeSession(event.channel, port);
        } else if (event.channel) void dispatch(event).catch(fatal);
        else postLSP(event.message);
      }
      // WASI reactor timers (diagnostic debounce, cancellation) need periodic
      // yields even when the client has no further input.
      delay = events.length ? 0 : Math.min(250, 2 * delay + 8);
      if (!disposed) timer = setTimeout(poll, delay);
    } catch (error) {
      fatal(error);
    } finally {
      polling = false;
    }
  }
  function seed(files: Record<string, string>) {
    for (const [path, content] of Object.entries(files))
      transport.setFile(absolute(cwd, path), content);
  }
  try {
    seed(options.files);
    for (const mapper of options.mappers) {
      const { name, version, extensions, compilerOptions, dynamicConfig } =
        mapper;
      if (registry.has(name))
        throw new Error("Duplicate content mapper: " + name);
      registry.set(name, mapper);
      seed(mapper.files ?? {});
      seed({
        [`node_modules/${name}/package.json`]: JSON.stringify({
          name,
          version,
          typescript: {
            contentMapper: {
              extensions,
              compilerOptions,
              dynamicConfig,
              exec: ["browser", name],
            },
          },
        }),
      });
    }
    check(wasm.browser_start(write(cwd)));
  } catch (error) {
    dispose();
    throw error;
  }
  const server: LanguageServer = {
    initializeAPIConnection,
    send: sendLSP,
    updateFiles(changes) {
      if (disposed) throw new Error("Language server disposed");
      const events = Object.entries(changes).map(([path, content]) => {
        const full = absolute(cwd, path);
        const uri =
          "file://" + full.split("/").map(encodeURIComponent).join("/");
        const exists = transport.readFile(full) !== undefined;
        if (content === null) {
          if (exists) transport.removeFile(full);
          return { uri, type: 3 };
        }
        transport.setFile(full, content);
        return { uri, type: exists ? 2 : 1 };
      });
      send({
        jsonrpc: "2.0",
        method: "workspace/didChangeWatchedFiles",
        params: { changes: events },
      });
    },
    dispose,
  };
  return server;
}

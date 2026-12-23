import { API } from "typescript/async";
import type { SourceFileResponse } from "typescript/proto";

interface Reply {
  id: number;
  result?: unknown;
  error?: { message: string };
}

/** Connect one SDK client to the live project of a browser language server. */
export function connectAPI(pipe: string): API<true> {
  const port = new BroadcastChannel(pipe);
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let id = 0;
  let closed = false;
  const pending = new Map<number, (reply?: Reply) => void>();

  function close() {
    if (closed) return;
    closed = true;
    port.postMessage(null);
    port.close();
    for (const finish of pending.values()) finish();
  }
  port.onmessage = ({ data }: MessageEvent<Reply | null>) => {
    if (!data) return close();
    pending.get(data.id)?.(data);
  };
  function request(method: string, payload: string) {
    return new Promise<unknown>((resolve, reject) => {
      if (closed) throw new Error("API connection closed");
      const params = payload ? JSON.parse(payload) : undefined;
      const key = ++id;
      port.postMessage({ jsonrpc: "2.0", id: key, method, params });
      const timeout = setTimeout(close, 30000);
      pending.set(key, (reply) => {
        clearTimeout(timeout);
        pending.delete(key);
        if (!reply || reply.error)
          reject(new Error(reply?.error?.message ?? "API connection closed"));
        else resolve(reply.result);
      });
    });
  }

  return new API<true>({
    transport: {
      async request(method, payload) {
        const value = JSON.stringify(await request(method, payload)) ?? "";
        return {
          value,
          bytesSent: encoder.encode(payload).length,
          bytesReceived: encoder.encode(value).length,
        };
      },
      async requestBinary(method, payload) {
        // Async API sessions return binary results as base64 in JSON-RPC.
        const result = (await request(
          method,
          decoder.decode(payload),
        )) as SourceFileResponse | null;
        const value = Uint8Array.fromBase64(result?.data ?? "");
        return {
          value,
          bytesSent: payload.length,
          bytesReceived: value.length,
        };
      },
      close,
    },
  });
}

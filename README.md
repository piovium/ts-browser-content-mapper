# ts-browser-content-mapper

在浏览器 Worker 中运行 TypeScript 7.1.2 语言服务器 + JS 实现的 Content Mapper Server，从而支持浏览器 DSL 编辑体验。 

## 接入方式

### Server side (Web Worker)

```ts
// language.worker.ts
import defer * as serverMod from "./server"
self.onmessage = async ({ data }) => serverMod.default.send(data);

// server.ts
import { createLanguageServer } from "@gytx-ai-slops/ts-browser-content-mapper";
import vue from "@gytx-ai-slops/ts-browser-content-mapper/vue";
import mdx from "@gytx-ai-slops/ts-browser-content-mapper/mdx";
import svelte from "@gytx-ai-slops/ts-browser-content-mapper/svelte";
import source wasm from "@gytx-ai-slops/ts-browser-content-mapper/tsc.wasm";
import typeFiles from "./types.json" with { type: "json" };
import { sourceFiles } from "./projects";

export default await createLanguageServer({
  wasm,
  files: { ...typeFiles, ...sourceFiles() },
  mappers: [vue, mdx, svelte],
  onMapperError: (name, method, error) => console.error(name, method, error),
  postMessage: (message) => self.postMessage(message),
});
```

`files` 是路径到文本的映射，用以初始化 TypeScript LSP 的文件系统，可存放 tsconfig、DTS 和源文件等：

```json
{
  "tsconfig.json": "{\"compilerOptions\":{\"strict\":true,\"module\":\"preserve\",\"noEmit\":true},\"contentMappers\":[{\"package\":\"@vue/content-mapper\",\"extensions\":[\".vue\"]}]}",
  "App.vue": "<script setup lang=\"ts\">const n = 1</script>\n<template>{{ n.toUpperCase() }}</template>"
}
```

### Client side

以 Monaco Editor Client （`monaco-languageclient`）为例：

```ts
const client = new MonacoLanguageClient({
  name: "TypeScript WASI",
  clientOptions: {
    documentSelector: ["vue", "mdx", "svelte", "typescript"],
    initializationOptions: { runExternalCode: true },
  },
  messageTransports: {
    reader: new BrowserMessageReader(worker),
    writer: new BrowserMessageWriter(worker),
  },
});
client.registerFeature({
  fillClientCapabilities(caps) {
    caps.textDocument!.synchronization!.dynamicRegistration = false;
  },
  initialize() {},
  clear() {},
  getState: () => ({ kind: "static" }),
});
await client.start();
```

## 在另一个 Worker 中访问语言服务器的 SDK

LSP 初始化后，在 TS Worker 调用 `server.initializeAPIConnection()`，把返回的通道名传给同源的另一个 Worker。每个客户端独占一个通道，断开后重新申请。下面的例子读取编辑器里尚未保存的内容。

```ts
import { connectAPI } from "@gytx-ai-slops/ts-browser-content-mapper";

async function readSource(pipe: string, path: string) {
  await using api = connectAPI(pipe);
  await using snapshot = await api.getCurrentLanguageServerSnapshot({
    ensurePrograms: true,
  });
  const project = await snapshot.getDefaultProjectForFile(path);
  const file = await project?.program.getSourceFile(path);
  return file?.originalText ?? file?.text;
}
```

多次查询可以复用同一个 `api`，每次用完快照调用 `snapshot.dispose()`，客户端退出时调用 `api.close()`。这里使用 `typescript/async` 的 LSP 会话。Mapper 内的 `host.api` 仍是独立的同步 Reactor 会话。JS 和 WASM 需要来自同一版本的包。

## 接入自定义 DSL

导出符合 `ContentMapper` 的对象，把它加入 `mappers`，并在项目的顶层 `contentMappers` 配置中填写对应包名与扩展名。下面的例子把以 `print ` 开头的单行表达式映射成 TypeScript。

```ts
import type { ContentMapper } from "@gytx-ai-slops/ts-browser-content-mapper";

const print: ContentMapper = {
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
    transform({ content }) {
      const start = content.startsWith("print ") ? 6 : 0;
      const text = content.slice(start);
      return {
        text,
        extension: ".ts",
        mappings: [[0, text.length, start, text.length, 0]],
      };
    },
  }),
};
```

ContentMapper 完整协议见 [TypeScript 文档](https://www.typescriptlang.org/docs/handbook/content-mappers/implementation.html)。

## 开发说明

构建需要 Go 1.27 （需要给 TsGo 打补丁）。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

## 链路描述

![链路](docs/browser-content-mapper.svg)

<details>

<summary>对比官方 Playground v2</summary>

![Playground 链路](docs/playground-v2.svg)

</details>

## 示例 Mapper 基线

| 入口      | 官方 Mapper                   | 版本           |
| --------- | ----------------------------- | -------------- |
| `/vue`    | `@vue/content-mapper`         | 4.0.0-alpha.13 |
| `/mdx`    | `@mdx-js/content-mapper`      | 0.1.0          |
| `/svelte` | `@sveltejs/ts-content-mapper` | 0.2.1          |

## License

Apache-2.0
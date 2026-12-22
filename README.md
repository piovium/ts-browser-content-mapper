# ts-browser-content-mapper

在浏览器的专用 Worker 中运行 TypeScript 7.1.2 语言服务器。客户端通过 JSON-RPC 收发 LSP 消息，直接使用原始 DSL 文档的 URI、行和列。无需后台语言服务器、Node 运行时或 SharedArrayBuffer。

## 运行示例

从源码构建需要 Node 26（含 npm）、pnpm 11、Go 1.27（或允许自动下载工具链的 Go）。pnpm 安装时会拉取锁定提交的 `@typescript/repo` 并应用补丁，首次构建时 Go 会下载所需依赖。使用已打包的 npm 文件时无需 Go。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Rolldown 负责打包 `src` 和三个官方 Content Mapper 的浏览器适配器。`tsconfig.src.json` 允许完整的 TypeScript 语法，`tsc` 仅检查类型并生成声明文件。`tsconfig.scripts.json` 对脚本和测试启用 `erasableSyntaxOnly`，可直接用 Node 26 运行。

打开 Vite 打印的地址。Vue、MDX、Svelte 各有独立的项目、tsconfig 和 catalog.ts。示例故意访问不存在的 `product.stock`，触发 TS2339。可尝试以下操作。

1. 在 `product` 上悬停，或用 **Go to definition** 跳到 catalog.ts。
2. 点击 Problems 中的错误选中 `stock`，删除后按 Ctrl+Space，从 Monaco 补全菜单选择 `quantity`。红线与诊断应同时消失。
3. 点击 **Reset files**，也可以直接点击 Inspector 中的 `quantity` 修复。切换项目会保留本次页面会话内的修改。

```sh
pnpm test                   # WASI + LSP 集成测试，需要先 build
pnpm exec playwright install chromium
pnpm test:browser           # 构建静态示例，启动本地预览，断网测试三个项目
pnpm typecheck              # 检查源码、脚本、测试、JS 和示例，需要先 build
pnpm format                 # 使用默认 Prettier 格式化项目
pnpm format:check           # 检查格式，不写入文件
pnpm check                  # 从构建到浏览器测试
pnpm pack                   # 生成 .tgz，不执行发布
```

已有 Chromium 时可设置 `CHROMIUM_PATH` 指向可执行文件。示例的静态产物在 `example/dist/`。

## 接入浏览器

以下代码适合 Vite 的 module Worker，使用 `?url` 单独加载约 50 MiB 的 WASM。静态服务器建议为它开启压缩并设置 `Content-Type: application/wasm`。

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
import typeFiles from "./.cache/types.json" with { type: "json" };
import { sourceFiles } from "./projects";

export default await createLanguageServer({
  wasm,
  files: { ...typeFiles, ...sourceFiles() },
  mappers: [vue, mdx, svelte],
  onMapperError: (name, method, error) => console.error(name, method, error),
  postMessage: (message) => self.postMessage(message),
});
```

`files` 是路径到文本的映射。可以传入相对 cwd 的路径或绝对 POSIX 路径。键名使用普通文件路径，LSP 文档使用对应的 `file:///` URI。下面是单个 Vue 项目的最小结构，实际使用时还要提供 Vue 及其依赖的声明文件和 package.json。

```json
{
  "tsconfig.json": "{\"compilerOptions\":{\"strict\":true,\"module\":\"preserve\",\"noEmit\":true},\"contentMappers\":[{\"package\":\"@vue/content-mapper\",\"extensions\":[\".vue\"]}]}",
  "App.vue": "<script setup lang=\"ts\">const n = 1</script>\n<template>{{ n.toUpperCase() }}</template>"
}
```

仓库的 `example/declarations.mjs` 演示如何在构建时收集声明，`example/projects/` 提供三个完整配置。TypeScript 标准库和 Mapper 专属辅助声明已内置。项目使用的第三方类型由宿主提供，MDX 示例使用 `@types/react`，并启用 `allowJs`、`checkJs` 和 `jsx: "react-jsx"`。

### Monaco Language Client

参考 `example/main.ts` 和 `example/language.worker.ts`。先初始化 Monaco 的 VS Code API 服务和文件系统，再创建客户端。浏览器端使用 `vscode-jsonrpc/browser` 的 `BrowserMessageReader` 与 `BrowserMessageWriter` 包装同一个 Worker。语言服务器也会向客户端发出配置等请求，需要双向转发。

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
// 静态 selector 已覆盖所有扩展，避免重复注册导致一次编辑被同步两次。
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

- `wasm` 接受 URL 字符串、URL 对象或可跨会话复用的 WebAssembly.Module。请使用本包的 `tsc.wasm`。
- `send(message)` 接收单个 LSP 对象。打开文档用 didOpen，增量编辑用 didChange，关闭用 didClose。使用 UTF-16 坐标。
- `updateFiles({ 'src/a.ts': text, 'old.ts': null })` 更新已保存的文件并通知服务器。打开的编辑器缓冲区仍由 LSP 同步。
- LSP exit 会结束会话。也可调用 `dispose()` 释放资源。销毁编辑器时先停止客户端，再 terminate Worker。
- `onMapperError` 用于定位转换异常。致命错误可用 `onError` 处理。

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

每条 Mapper 连接有自己的实例，使用 `projectHandle` 区分项目。四个协议方法均可异步返回。`create(host)` 可使用 `host.readFile` 和共享的 TypeScript 7.1 `host.api`，请释放自己创建的 AST 租约，保留 API 的生命周期给宿主。映射中的 0 表示逐字相同的片段，位置顺序为虚拟起点、虚拟长度、原文起点、原文长度、种类、可选功能位。完整规则见 [TypeScript Content Mapper 协议](https://www.typescriptlang.org/docs/handbook/content-mappers/implementation.html)。

## 实现与边界

- 从 TypeScript 7.1.2 的 [gitHead](https://github.com/microsoft/typescript-go/tree/715a8bf8d11b6ffac48be74167ea8caefa09e7a7) 构建 `GOOS=wasip1 GOARCH=wasm` reactor。上游 WASI 入口未实现 LSP 子进程启动。补丁只增加内存消息通道和共享文件系统访问。本包使用上游 LSP 服务、Content Mapper 主机、位置映射和类型检查器。版本与 `typescript/wasm` 严格匹配。
- `scripts/adapters.ts` 在构建时从锁定版本生成浏览器适配器。Vue 使用官方转换入口与 WASI AST，MDX 调用官方请求实现，Svelte 保留官方服务的请求处理函数与 svelte2tsx 的 TS7 路径。适配器覆盖 Node 的 stdio、模块发现、文件读取与调度逻辑。更新版本时需要重新检查这些内部接口。
- `runExternalCode` 允许 TypeScript 启用 Mapper。WASI 通道只分发至宿主提供的 Mapper，不能执行任意命令。仅注册可信代码。浏览器示例不加载磁盘插件、外部 MDX 插件或可执行的 svelte.config.js。Svelte 使用内置的 Svelte 5 编译器与默认配置。
- MDX 在 `{product.}` 等未输入完的表达式上可能返回空映射。适配器在这种情况下用等长空格重试官方转换，并在逐字映射中还原句点。其他语法错误仍由官方 Mapper 报告。
- 此处提供 DSL 内的 TypeScript 语言能力。HTML、CSS、Markdown 专用服务需单独接入。示例的 Monarch 规则仅用于语法着色。

| 入口      | 官方 Mapper                   | 版本           |
| --------- | ----------------------------- | -------------- |
| `/vue`    | `@vue/content-mapper`         | 4.0.0-alpha.13 |
| `/mdx`    | `@mdx-js/content-mapper`      | 0.1.0          |
| `/svelte` | `@sveltejs/ts-content-mapper` | 0.2.1          |

本项目采用 Apache-2.0。包内附有 `LICENSE`、TypeScript 的 `dist/NOTICE.txt` 和适配器依赖的 `dist/MAPPERS.txt`。

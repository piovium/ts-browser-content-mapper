// The esbuild wrapper supplies a host for each mapper connection.
declare const host: import("../src/index.js").MapperHost;

// @mdx-js/content-mapper ships JS handlers without declaration files.
declare module "@mdx-js/content-mapper/lib/requests/initialize.js" {
  export function initialize(): import("../src/protocol.js").InitializeResult;
}
declare module "@mdx-js/content-mapper/lib/requests/open-project.js" {
  export function openProject(
    params: import("../src/protocol.js").OpenProjectParams,
  ): Promise<import("../src/protocol.js").OpenProjectResult>;
}
declare module "@mdx-js/content-mapper/lib/requests/close-project.js" {
  export function closeProject(params: { projectHandle: string }): void;
}
declare module "@mdx-js/content-mapper/lib/requests/transform.js" {
  export function transform(
    params: import("../src/protocol.js").TransformParams,
  ): import("../src/protocol.js").TransformResult;
}

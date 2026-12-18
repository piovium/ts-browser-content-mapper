// The esbuild wrapper supplies a host for each mapper connection.
declare const host: import("ts-browser-content-mapper").MapperHost;

// @mdx-js/content-mapper ships JS handlers without declaration files.
declare module "@mdx-js/content-mapper/lib/requests/initialize.js" {
  export function initialize(): import("ts-browser-content-mapper").InitializeResult;
}
declare module "@mdx-js/content-mapper/lib/requests/open-project.js" {
  export function openProject(
    params: import("ts-browser-content-mapper").OpenProjectParams,
  ): Promise<import("ts-browser-content-mapper").OpenProjectResult>;
}
declare module "@mdx-js/content-mapper/lib/requests/close-project.js" {
  export function closeProject(params: { projectHandle: string }): void;
}
declare module "@mdx-js/content-mapper/lib/requests/transform.js" {
  export function transform(
    params: import("ts-browser-content-mapper").TransformParams,
  ): import("ts-browser-content-mapper").TransformResult;
}

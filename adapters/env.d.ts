// The esbuild wrapper supplies a host for each mapper connection.
declare const host: import("@gytx-ai-slops/ts-browser-content-mapper").MapperHost;

// @mdx-js/content-mapper ships JS handlers without declaration files.
declare module "@mdx-js/content-mapper/lib/requests/initialize.js" {
  export function initialize(): import("@gytx-ai-slops/ts-browser-content-mapper").InitializeResult;
}
declare module "@mdx-js/content-mapper/lib/requests/open-project.js" {
  export function openProject(
    params: import("@gytx-ai-slops/ts-browser-content-mapper").OpenProjectParams,
  ): Promise<import("@gytx-ai-slops/ts-browser-content-mapper").OpenProjectResult>;
}
declare module "@mdx-js/content-mapper/lib/requests/close-project.js" {
  export function closeProject(params: { projectHandle: string }): void;
}
declare module "@mdx-js/content-mapper/lib/requests/transform.js" {
  export function transform(
    params: import("@gytx-ai-slops/ts-browser-content-mapper").TransformParams,
  ): import("@gytx-ai-slops/ts-browser-content-mapper").TransformResult;
}

export const frameworks = ["vue", "mdx", "svelte"] as const;
export type Framework = (typeof frameworks)[number];
export function sourceFiles() {
  const sources = import.meta.glob<string>("./projects/*/*", {
    eager: true,
    query: "?raw",
    import: "default",
  });
  return Object.fromEntries(
    Object.entries(sources).map(([path, content]) => [
      path.slice("./projects/".length),
      content,
    ]),
  );
}

// @ts-check
import { initialize } from "@mdx-js/content-mapper/lib/requests/initialize.js";
import { openProject } from "@mdx-js/content-mapper/lib/requests/open-project.js";
import { closeProject } from "@mdx-js/content-mapper/lib/requests/close-project.js";
import { transform as mapMdx } from "@mdx-js/content-mapper/lib/requests/transform.js";

// Acorn rejects an unfinished member expression such as {product.} and
// discards every mapping. Retry with one space, then restore the dot in
// the mapper's verbatim span. TypeScript can now parse the unfinished
// expression and offer completions without moving any source offsets.
/** @param {import("@gytx-ai-slops/ts-browser-content-mapper").TransformParams} params */
function transform(params) {
  const original = mapMdx(params);
  if (original.mappings?.length || !original.diagnostics?.length)
    return original;
  const index = original.diagnostics[0].start - 1;
  const text = params.content;
  if (text[index] !== "." || text[index + 1] !== "}") return original;
  const result = mapMdx({
    ...params,
    content: text.slice(0, index) + " " + text.slice(index + 1),
  });
  if (result.supplemental?.length) return original;
  const mapped = result.mappings?.filter(
    ([, , start, length]) => index >= start && index < start + length,
  );
  if (mapped?.length !== 1 || mapped[0][4] !== 0) return original;
  const offset = mapped[0][0] + index - mapped[0][2];
  result.text =
    result.text.slice(0, offset) + "." + result.text.slice(offset + 1);
  return result;
}

export default { initialize, openProject, closeProject, transform };

// @ts-check
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { preview } from "vite";

const server = await preview({
  root: "example",
  preview: { host: "127.0.0.1", port: 0 },
});
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  const page = await browser.newPage({
    viewport: { width: 1336, height: 860 },
  });
  page.setDefaultTimeout(8000);
  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const requests = [];
  page.on("pageerror", (error) => {
    console.error(error.message);
    errors.push(error.message);
  });
  page.on("console", (entry) => {
    if (entry.type() === "error") {
      console.error(entry.text());
      errors.push(entry.text());
    }
  });
  page.on("request", (request) => requests.push(request.url()));
  page.on("requestfailed", (request) =>
    console.warn(request.url(), request.failure()),
  );
  const url = server.resolvedUrls?.local[0];
  assert.ok(url, "Vite preview did not provide a local URL");
  await page.goto(url);
  await page.waitForSelector('[data-state="ready"]', { timeout: 30000 });
  assert.ok(requests.some((path) => path.endsWith(".wasm")));
  assert.ok(
    requests.every((path) => !/^https?:/.test(path) || path.startsWith(url)),
  );
  await page.waitForLoadState("networkidle");
  await page.context().setOffline(true);
  /** @param {string | RegExp} name */
  const button = (name) => page.getByRole("button", { name });
  const problem = page.locator(".issue", { hasText: "TS2339" });
  const underline = page.locator(".squiggly-error").first();
  const resolved = page.getByText("No problems in this file.");
  for (const name of ["Vue", "MDX", "Svelte"]) {
    const ext = name.toLowerCase();
    await button(new RegExp("^" + name + "$")).click();
    await page
      .locator("#filename")
      .getByText("Product." + ext)
      .waitFor();
    await problem.waitFor();
    await underline.waitFor();
    await page.locator("#hover", { hasText: /product: Product/ }).waitFor();
    await button("Go to definition").click();
    await page.waitForSelector("#catalog[aria-pressed=true]");
    await page.locator("#location", { hasText: "Ln 9," }).waitFor();
    await button("Product." + ext).click();
    await problem.click();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Control+Space");
    const option = page
      .locator(".suggest-widget.visible .monaco-list-row", {
        hasText: "quantity",
      })
      .first();
    await option.waitFor();
    await option.dblclick();
    await resolved.waitFor();
    await underline.waitFor({ state: "hidden" });
    await page.locator(".view-line", { hasText: "product.quantity" }).waitFor();
    await button("Reset files").click();
    await problem.waitFor();
    await button("quantity Property").click();
    await resolved.waitFor();
    await underline.waitFor({ state: "hidden" });
    await page.locator("#hover", { hasText: "quantity: number" }).waitFor();
    console.log(
      name,
      "✓ diagnostics, hover, definition, Monaco suggestions, edits and reset",
    );
  }
  assert.deepEqual(errors, []);
} catch (error) {
  const page = browser?.contexts()[0].pages()[0];
  if (page) {
    console.error((await page.locator("body").innerText()).slice(0, 1200));
    await page.screenshot({ path: "example/.cache/failure.png" });
  }
  throw error;
} finally {
  await browser?.close();
  await server.close();
}

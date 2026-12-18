import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";

// npm typescript@7.1.2 gitHead. Build the same WASI reactor plus two files.
const revision = "715a8bf8d11b6ffac48be74167ea8caefa09e7a7";
const sha = "4709b1efcd0669f0d4d5e1b6ee6e731173e32e7698058ba2e1553086f8a1058b";
const archive = ".cache/tsgo.tgz";
const source = ".cache/typescript-go-" + revision;
const output = resolve("dist/tsc.wasm");
// Go may reuse an existing output by build ID. Keep its raw reactor intact
// so successive builds always rename the original _initialize export.
const reactor = resolve(".cache/reactor.wasm");
mkdirSync(".cache", { recursive: true });
mkdirSync("dist", { recursive: true });
if (!existsSync(archive)) {
  execFileSync("curl", [
    "-fsSL",
    "--retry",
    "3",
    "https://codeload.github.com/microsoft/typescript-go/tar.gz/" + revision,
    "-o",
    archive,
  ]);
}
if (createHash("sha256").update(readFileSync(archive)).digest("hex") !== sha) {
  throw new Error(
    "Unexpected TypeScript source archive. Check .cache/tsgo.tgz.",
  );
}
if (!existsSync(source + "/NOTICE.txt")) {
  execFileSync("tar", ["-xzf", archive, "-C", ".cache"]);
}
copyFileSync(source + "/NOTICE.txt", "dist/NOTICE.txt");
copyFileSync("native/browser.go", source + "/tsc/cmd/tsc/browser_wasip1.go");
copyFileSync(
  "native/files.go",
  source + "/tsc/internal/api/wasmreactor/files_wasip1.go",
);
execFileSync(
  "go",
  [
    "build",
    "-trimpath",
    "-buildmode=c-shared",
    "-ldflags=-s -w",
    "-o",
    reactor,
    "./cmd/tsc",
  ],
  {
    cwd: source + "/tsc",
    stdio: "inherit",
    env: { ...process.env, GOWORK: "off", GOOS: "wasip1", GOARCH: "wasm" },
  },
);

// typescript/wasm expects typescript_initialize. Rename Go's reactor export
// without linking a second CLI entry point or re-encoding the code section.
const wasm = readFileSync(reactor);
let cursor = 8;
function readSize() {
  let n = 0,
    shift = 0,
    byte;
  do {
    byte = wasm[cursor++];
    n |= (byte & 127) << shift;
    shift += 7;
  } while (byte & 128);
  return n;
}
function size(n: number): Buffer {
  return Buffer.from(n < 128 ? [n] : [128 | (n & 127), ...size(n >>> 7)]);
}
while (cursor < wasm.length) {
  const id = wasm[cursor++];
  const start = cursor;
  const length = readSize();
  if (id !== 7) {
    cursor += length;
    continue;
  }
  const exports = wasm.subarray(cursor, cursor + length);
  const oldName = Buffer.from("\x0b_initialize");
  const name = Buffer.from("typescript_initialize");
  const index = exports.indexOf(oldName);
  if (index < 0) throw new Error("Missing WASI reactor entry point");
  const section = Buffer.concat([
    exports.subarray(0, index),
    size(name.length),
    name,
    exports.subarray(index + oldName.length),
  ]);
  writeFileSync(
    output,
    Buffer.concat([
      wasm.subarray(0, start),
      size(section.length),
      section,
      wasm.subarray(cursor + length),
    ]),
  );
  break;
}
const module = await WebAssembly.compile(readFileSync(output));
const names = WebAssembly.Module.exports(module).map((e) => e.name);
for (const name of [
  "typescript_initialize",
  "browser_start",
  "browser_send",
  "browser_poll",
]) {
  if (!names.includes(name)) throw new Error("Missing export " + name);
}

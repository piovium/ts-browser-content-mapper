import {
  RegisteredFileSystemProvider,
  RegisteredMemoryFile,
  registerFileSystemOverlay,
} from "@codingame/monaco-vscode-files-service-override";
import languagesService from "@codingame/monaco-vscode-languages-service-override";
import * as monaco from "monaco-editor";
import { MonacoLanguageClient } from "monaco-languageclient";
import { MonacoVscodeApiWrapper } from "monaco-languageclient/vscodeApiWrapper";
import {
  BrowserMessageReader,
  BrowserMessageWriter,
} from "vscode-jsonrpc/browser";
import editorWorkerUrl from "monaco-editor/esm/vs/editor/editor.worker.js?worker&url";
import { frameworks, sourceFiles, type Framework } from "./projects";

const el = (id: string) => document.getElementById(id)!;
const worker = new Worker(new URL("./language.worker.ts", import.meta.url), {
  type: "module",
});
const files = sourceFiles();
const models = new Map<string, monaco.editor.ITextModel>();
let languageClient: MonacoLanguageClient;
let editor: monaco.editor.IStandaloneCodeEditor;
let framework: Framework = "vue";
let ready = false;
function fail(error: unknown) {
  console.error(error);
  el("status").textContent = "Server error";
  el("diagnostics").textContent = String(error);
  document.body.dataset.state = "failed";
}
worker.onerror = (e) => fail(e.message);

async function start() {
  const fs = new RegisteredFileSystemProvider(false);
  for (const [path, content] of Object.entries(files)) {
    fs.registerFile(
      new RegisteredMemoryFile(monaco.Uri.file("/workspace/" + path), content),
    );
  }
  registerFileSystemOverlay(1, fs);
  const wrapper = new MonacoVscodeApiWrapper({
    $type: "classic",
    serviceOverrides: languagesService(),
    viewsConfig: {
      $type: "EditorService",
      openEditorFunc: async (ref) => {
        const model = ref.object.textEditorModel;
        if (models.has(model.uri.path)) {
          activate(model.uri.path);
          return editor;
        }
      },
    },
    workspaceConfig: {
      workspaceProvider: {
        trusted: true,
        workspace: { folderUri: monaco.Uri.file("/workspace") },
        open: async () => false,
      },
    },
    monacoWorkerFactory: () => {
      self.MonacoEnvironment = {
        ...self.MonacoEnvironment,
        getWorker: () => new Worker(editorWorkerUrl, { type: "module" }),
      };
    },
  });
  await wrapper.start();
  languageClient = new MonacoLanguageClient({
    name: "TypeScript WASI",
    clientOptions: {
      documentSelector: [...frameworks, "typescript"],
      initializationOptions: { runExternalCode: true },
    },
    messageTransports: {
      reader: new BrowserMessageReader(worker),
      writer: new BrowserMessageWriter(worker),
    },
  });
  for (const id of [...frameworks, "typescript"]) {
    monaco.languages.register({
      id,
      extensions: ["." + (id === "typescript" ? "ts" : id)],
    });
    monaco.languages.setMonarchTokensProvider(id, {
      tokenizer: {
        root: [
          [/^#+ .*/, "heading"],
          [/<\/?[\w-]+/, "tag"],
          [/\/?\>/, "tag"],
          [/'[^']*'|"[^"]*"/, "string"],
          [
            /\b(const|export|import|from|interface|lang|setup|class)\b/,
            "keyword",
          ],
          [/\b\d[\d.]*/, "number"],
          [/\b(string|number|Product)\b/, "type"],
          [/\.[a-zA-Z]+/, "property"],
          [/\b(product|price)\b/, "variable"],
          [/[{}]/, "brace"],
        ],
      },
    });
  }
  monaco.editor.defineTheme("lab", {
    base: "vs",
    inherit: true,
    rules: Object.entries({
      heading: "2648BC",
      tag: "006F64",
      keyword: "9744BC",
      string: "AF5221",
      property: "2458BA",
      variable: "234486",
      brace: "9C48A7",
      type: "06766C",
      number: "C75214",
    }).map(([token, foreground]) => ({ token, foreground })),
    colors: {
      "editor.lineHighlightBackground": "#f1f5ff",
      "editorLineNumber.foreground": "#939CB1",
      "editorLineNumber.activeForeground": "#3456de",
      "editor.foreground": "#273654",
      "editorError.foreground": "#e4484e",
    },
  });
  editor = monaco.editor.create(el("editor"), {
    model: null,
    theme: "lab",
    automaticLayout: true,
    minimap: { enabled: false },
    fontSize: 15,
    lineHeight: 25,
    fontFamily: "Menlo, Consolas, monospace",
    padding: { top: 16, bottom: 12 },
    lineNumbersMinChars: 3,
    scrollBeyondLastLine: false,
    overviewRulerLanes: 0,
    renderLineHighlight: "all",
    hideCursorInOverviewRuler: true,
    overviewRulerBorder: false,
    occurrencesHighlight: "off",
    wordBasedSuggestions: "off",
    stickyScroll: { enabled: false },
    glyphMargin: false,
    folding: false,
  });
  for (const [name, content] of Object.entries(files)) {
    if (name.endsWith(".json")) continue;
    const path = "/workspace/" + name;
    const language = name.endsWith(".ts") ? "typescript" : name.split("/")[0];
    const model = monaco.editor.createModel(
      content,
      language,
      monaco.Uri.file(path),
    );
    models.set(path, model);
  }
  editor.onDidChangeCursorPosition(refresh);
  editor.onDidChangeModelContent(refresh);
  document
    .querySelectorAll<HTMLButtonElement>("[data-lang]")
    .forEach((button) => {
      button.onclick = () => open(button.dataset.lang as Framework);
    });
  el("source").onclick = () => open(framework);
  el("catalog").onclick = () =>
    activate("/workspace/" + framework + "/catalog.ts");
  el("reset").onclick = () => {
    for (const [path, model] of models) {
      if (path.startsWith("/workspace/" + framework + "/"))
        model.setValue(files[path.slice("/workspace/".length)]);
    }
    open(framework);
  };
  open(framework);
  // The static selector already covers all three DSLs. Registering the same
  // filters dynamically would send every incremental edit twice.
  languageClient.registerFeature({
    fillClientCapabilities(caps) {
      caps.textDocument!.synchronization!.dynamicRegistration = false;
    },
    initialize() {},
    clear() {},
    getState: () => ({ kind: "static" }),
  });
  // Monaco first uses the icon font when suggestions open. Fetch it with
  // the initial assets so the entire session can continue while offline.
  await Promise.all([
    languageClient.start(),
    document.fonts.load("16px codicon"),
  ]);
  ready = true;
  refresh();
}

function open(lang: Framework) {
  activate("/workspace/" + lang + "/Product." + lang);
}
function activate(path: string) {
  el("items").replaceChildren();
  el("diagnostics").replaceChildren();
  el("count").textContent = "–";
  el("hover").textContent = "Loading types…";
  (el("definition") as HTMLButtonElement).disabled = true;
  framework = path.split("/")[2] as Framework;
  const catalog = path.endsWith(".ts");
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-lang]")) {
    b.setAttribute("aria-pressed", String(b.dataset.lang === framework));
  }
  el("filename").textContent = "Product." + framework;
  el("mapper").textContent = JSON.parse(
    files[framework + "/tsconfig.json"],
  ).contentMappers[0].package;
  el("catalog").setAttribute("aria-pressed", String(catalog));
  el("source").setAttribute("aria-pressed", String(!catalog));
  const model = models.get(path)!;
  editor.setModel(model);
  const index = model.getValue().lastIndexOf("product.");
  editor.setPosition(model.getPositionAt(index < 0 ? 0 : index + 3));
  editor.focus();
  refresh();
}

let timer: number;
function refresh() {
  const position = editor.getPosition()!;
  el("location").textContent =
    `Ln ${position.lineNumber}, Col ${position.column}`;
  if (!ready) return;
  clearTimeout(timer);
  timer = window.setTimeout(() => inspect().catch(fail), 140);
}
interface Point {
  line: number;
  character: number;
}
interface Span {
  start: Point;
  end: Point;
}
interface Diagnostic {
  code: number;
  message: string;
  range: Span;
}
interface Location {
  uri?: string;
  range: Span;
  targetUri?: string;
  targetSelectionRange?: Span;
}
interface Completion {
  label: string;
  kind: number;
}

const toRange = ({ start, end }: Span) =>
  new monaco.Range(
    start.line + 1,
    start.character + 1,
    end.line + 1,
    end.character + 1,
  );

function showProblems(items: Diagnostic[]) {
  const list = el("diagnostics");
  el("count").textContent = String(items.length);
  el("count").classList.toggle("error", items.length > 0);
  list.textContent = items.length ? "" : "No problems in this file.";
  for (const item of items) {
    const button = document.createElement("button");
    button.className = "issue";
    const code = document.createElement("span");
    code.textContent = "TS" + item.code;
    const pos = item.range.start;
    const location = document.createElement("small");
    location.textContent = `Ln ${pos.line + 1}, Col ${pos.character + 1}`;
    button.append(item.message, code, location);
    button.onclick = () => {
      editor.setSelection(toRange(item.range));
      editor.revealRangeInCenterIfOutsideViewport(toRange(item.range));
      editor.focus();
    };
    list.append(button);
  }
}

function showItems(items: Completion[], replace: monaco.Range) {
  const list = el("items");
  const model = editor.getModel()!;
  const version = model.getVersionId();
  list.replaceChildren();
  if (!items.length) {
    const hint = document.createElement("p");
    hint.textContent =
      "Place the cursor on a member expression to see suggestions.";
    list.append(hint);
  }
  for (const item of items.slice(0, 100)) {
    const button = document.createElement("button");
    button.className = "result";
    const kind = document.createElement("span");
    kind.textContent =
      item.kind === 5 ? "Property" : item.kind === 2 ? "Method" : "Member";
    button.append(item.label, kind);
    button.title = "Insert " + item.label;
    button.onclick = () => {
      if (editor.getModel() !== model || version !== model.getVersionId())
        return;
      editor.pushUndoStop();
      editor.executeEdits("inspector", [{ range: replace, text: item.label }]);
      editor.pushUndoStop();
      editor.setPosition({
        lineNumber: replace.startLineNumber,
        column: replace.startColumn + item.label.length,
      });
      editor.focus();
    };
    list.append(button);
  }
}

async function inspect() {
  const model = editor.getModel()!;
  const version = model.getVersionId();
  const cursor = editor.getPosition()!;
  const line = cursor.lineNumber - 1;
  const position = { line, character: cursor.column - 1 };
  const source = model.getLineContent(cursor.lineNumber);
  const member = [...source.matchAll(/[\w$]+\.([\w$]*)/g)].find(
    (m) =>
      position.character >= m.index &&
      position.character <= m.index + m[0].length,
  );
  const end = member ? member.index + member[0].length : position.character;
  const start = end - (member?.[1].length ?? 0);
  const textDocument = { uri: model.uri.toString() };
  const query = <T>(method: string, point?: Point) =>
    languageClient.sendRequest<T>("textDocument/" + method, {
      textDocument,
      position: point,
    });
  const [diagnostics, hover, locations, completions] = await Promise.all([
    query<{ items: Diagnostic[] }>("diagnostic"),
    query<{ contents: { value: string } } | null>("hover", position),
    query<Location[] | null>("definition", position),
    member
      ? query<{ items: Completion[] } | null>("completion", {
          line,
          character: start,
        })
      : null,
  ]);
  if (
    model !== editor.getModel() ||
    model.getVersionId() !== version ||
    !cursor.equals(editor.getPosition()!)
  )
    return;
  showProblems(diagnostics.items);
  const detail = hover?.contents.value
    .split("\n\u0060\u0060\u0060")[0]
    .replace(/^\u0060\u0060\u0060\w*\n/, "");
  el("hover").textContent =
    detail || "Move the cursor to a symbol to inspect its type.";
  const jump = el("definition") as HTMLButtonElement;
  const target = locations?.[0];
  const path = target && monaco.Uri.parse(target.targetUri ?? target.uri!).path;
  jump.disabled = !path || !models.has(path);
  jump.onclick = () => {
    if (!target || !path) return;
    activate(path);
    const range = toRange(target.targetSelectionRange ?? target.range);
    editor.setSelection(range);
    editor.revealRangeInCenterIfOutsideViewport(range);
  };
  showItems(
    completions?.items ?? [],
    new monaco.Range(line + 1, start + 1, line + 1, end + 1),
  );
  el("status").textContent = "Server ready";
  document.body.dataset.state = "ready";
}
start().catch(fail);

/** The TypeScript 7.1 JSON-RPC contract, in typescript/schemas/contentmapper.schema.json. */
export type PositionEncoding = "utf-8" | "utf-16";
export interface InitializeParams {
  positionEncodings: PositionEncoding[];
  locale?: string;
}
export interface InitializeResult {
  positionEncoding: PositionEncoding;
  diagnosticSource: string;
}

export interface OpenProjectParams {
  projectHandle: string;
  configFileName: string;
  options?: Record<string, unknown>;
  compilerOptions: Record<string, unknown>;
}
interface Diagnostic {
  messageText: string;
  code: number;
}
export interface OpenProjectResult {
  /** Required only when dynamicConfig is true. */
  configIdentity?: string;
  watchedFiles?: string[];
  optionDiagnostics?: (Diagnostic & { path: (string | number)[] })[];
}

export interface TransformParams {
  projectHandle: string;
  fileName: string;
  content: string;
}

/** Kinds are verbatim (0), atom (1) and alias (2). Omit features to enable all. */
export type SpanMapping = [
  virtualStart: number,
  virtualLength: number,
  originalStart: number,
  originalLength: number,
  kind: 0 | 1 | 2,
  features?: number,
];
export interface MappedOutput {
  text: string;
  extension:
    | ".js"
    | ".jsx"
    | ".mjs"
    | ".cjs"
    | ".ts"
    | ".tsx"
    | ".mts"
    | ".cts"
    | ".json";
  mappings?: SpanMapping[];
  diagnosticDirectives?: {
    unusedExpectDirectiveDiagnostics: Diagnostic[];
    directives: [
      originalStart: number,
      originalLength: number,
      virtualStart: number,
      virtualEnd: number,
      policy: 0 | 1,
      unusedExpectDirectiveIndex?: number,
    ][];
  };
}
export interface TransformResult extends MappedOutput {
  diagnostics?: (Diagnostic & { start: number; length: number })[];
  supplemental?: MappedOutput[];
}

type Reply<T> = T | PromiseLike<T>;

/** One instance per connection. A mapper can serve multiple projects. */
export interface MapperConnection {
  initialize(params: InitializeParams): Reply<InitializeResult>;
  openProject(params: OpenProjectParams): Reply<OpenProjectResult>;
  transform(params: TransformParams): Reply<TransformResult>;
  closeProject(params: { projectHandle: string }): Reply<void | null>;
  dispose?(): void;
}

// The process that makes one edited copy for `tsdraft write`. `write.ts` starts it with the edit
// file's path. It loads the edit file and says what file the edit names, then waits for the
// command to say go, with the module of the editor of that file's format, or none for a DXF and for
// a DWG that the core edits. Then it looks for a lock beside the file, checks the file's SHA-256
// against the edit's, reads it, makes the edit, runs the checks of every job on what it made, and
// answers with the checks and the bytes it wrote. Each message to the command is a length and JSON,
// on file descriptor 3.
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
  realpathSync,
  writeSync,
} from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  addedBlocks,
  checkEditedCopy,
  dwgEditor,
  dxfEditor,
  editedRead,
  EditError,
  layerKey,
  lintEdit,
  MOST_OWN_BLOCKS,
  withTextFonts,
  type EditDiagnostic,
  type EditFile,
  type EditorModule,
  type FileEditor,
  type WorkbookAnswer,
} from "tsdraft";
import { editHash } from "./edit-hash.ts";
import { workbookKey } from "./workbooks.ts";
import { suppliedFaces } from "./fonts.ts";
import { standardFontFiles } from "./font-files.ts";
import { isFunction, isObject, isString } from "./guards.ts";
import { locks } from "./locks.ts";
import { cacheFolder, ReadCache } from "./read-cache.ts";
import { ReaderRefusal, readerOrRefuse, type Readers } from "./readers.ts";
import { standardInput } from "./stdio.ts";
import {
  editXrefs,
  quoted,
  sheetHint,
  xrefDeadline,
  xrefProblem,
  xrefWarnings,
  XREFS_NOT_TAKEN,
  type SheetHint,
} from "./xref-reads.ts";
import { isFileItself, xrefFile, xrefNotFound, xrefOfItself } from "./xref-file.ts";

/** What the command says to go on: the editor of the source's format, and the readers. */
export interface GoMessage {
  readonly editor?: string;
  readonly readers: Readers;
  readonly fontRoot: string;
  readonly fontFiles: readonly string[];
  /** The edit's time limit, which this process's CPU limit is set from. */
  readonly timeoutMs: number;
  /** When the edit's time limit ends, as `Date.now` gives it. */
  readonly deadline: number;
  readonly maxMemoryMb: number;
  readonly maxFileBytes: number;
}

/** What the process says, in order: the source, then the result. */
export type WriteMessage =
  | {
      readonly kind: "source";
      readonly fontFiles: readonly string[];
      readonly source: string;
      readonly sha256: string;
      readonly name: string;
      readonly sheets: readonly string[];
    }
  | {
      readonly kind: "done";
      /** The edit's `editHash`. */
      readonly plan: string;
      /** The file read for the source: its real path, and its device and inode. */
      readonly found: Found;
      readonly warnings: readonly string[];
      readonly checks: Awaited<ReturnType<typeof checkEditedCopy>>;
      readonly sha256: string;
      readonly bytes: number;
      /** The blocks the edit adds, by handle, which a read of the copy keeps apart. */
      readonly blocks: readonly string[];
      readonly hint: SheetHint | undefined;
      /** The workbook answers, with each drawing's path resolved from the edit file. */
      readonly workbooks?: readonly WorkbookAnswer[];
      /** Whether the edit holds `e.xref`. */
      readonly xref: boolean;
      /** The warnings `lintEdit` gives for the edit, when it gives any. */
      readonly diagnostics?: readonly EditDiagnostic[];
    }
  | {
      readonly kind: "refused";
      readonly warnings: readonly string[];
      readonly reason: string;
      /** The check of the source that refused it: the SHA-256 the edit was planned on. */
      readonly refusedBy?: "sha256";
      /** Whether the edit holds `e.xref`, once it is built. */
      readonly xref?: boolean;
      /** The edit's `editHash`, once it is built. */
      readonly plan?: string;
      /** The file read for the source, once it is read. */
      readonly found?: Found;
      /**
       * What `lintEdit` gives for the edit: errors first when its errors are why it is refused, and
       * its warnings when the writer refuses the copy after lint passes.
       */
      readonly diagnostics?: readonly EditDiagnostic[];
    }
  | {
      readonly kind: "error";
      readonly error: string;
      /** Whether the edit holds `e.xref`, once it is built. */
      readonly xref?: boolean;
    };

/** A file by its real path, and by its device and inode as `dev:ino`. */
interface Found {
  readonly real: string;
  readonly file: string;
}

const ANSWER = 3;

const [editPath = ""] = process.argv.slice(2);

function send(message: WriteMessage, bytes?: Uint8Array): void {
  const json = Buffer.from(JSON.stringify(message));
  const head = Buffer.alloc(4);
  head.writeUInt32BE(json.length);

  for (const part of [head, json, ...(bytes ? [bytes] : [])])
    for (let at = 0; at < part.length;) at += writeSync(ANSWER, part, at);
}

/** A call's file as a path, as a build gives it, from the URL an ES module's stack has. */
const toPath = (file: string): string => (file.startsWith("file:") ? fileURLToPath(file) : file);

const message = (cause: unknown): string =>
  (cause instanceof Error ? cause.message : String(cause)).slice(0, 2_000);

/** Whether `cause` is an error named `name`, from whichever copy of tsdraft threw it. */
const isNamed = (cause: unknown, name: string): boolean =>
  isObject(cause) && "name" in cause && cause.name === name;

/** Whether the edit holds `e.xref`, once it is built: `write` keeps a job of new paths to those. */
let holdsXref: boolean | undefined;

/** The edit's `editHash`, once it is built. */
let planned: string | undefined;

/** The file read for the source, once it is read. */
let fileRead: Found | undefined;

function fail(error: string): never {
  send({ kind: "error", error, ...(holdsXref !== undefined && { xref: holdsXref }) });
  process.exit(0);
}

// Ends with the command, as a reading process does.
const parent = process.ppid;

setInterval(() => process.ppid !== parent && process.exit(1), 1_000).unref();

function isEditFile(value: unknown): value is EditFile {
  if (!isObject(value) || !("build" in value) || !("source" in value)) return false;
  const { build, source } = value;

  return (
    isFunction(build) &&
    isObject(source) &&
    "file" in source &&
    isString(source.file) &&
    "sha256" in source &&
    isString(source.sha256)
  );
}

/** What an edit file's module exports: its default is checked to be an edit file. */
interface EditFileModule {
  readonly default?: unknown;
}

let file: EditFile;

try {
  const module: EditFileModule = await import(pathToFileURL(editPath).href);

  if (!isEditFile(module.default))
    fail(
      "The default export must be an edit file: `export default editDrawing({ file, sha256, name }, ...)`",
    );
  file = module.default;
} catch (error) {
  fail(`The edit file could not be loaded: ${message(error)}`);
}

const folder = dirname(editPath);
const source = resolve(folder, file.source.file);

send({
  kind: "source",
  fontFiles: standardFontFiles(file.source.standard),
  source,
  sha256: file.source.sha256.toLowerCase(),
  name: file.source.name,
  sheets: (file.source.sheets ?? []).map((sheet) => resolve(folder, sheet)),
});

// The command says `go`, with the module of the editor of the source's format where a package
// edits it.
const go = await new Promise<GoMessage | undefined>((settle) => {
  const lines = createInterface({ input: standardInput() });
  lines.once("line", (line) => {
    // Settled before the close, which `close()` emits at once.
    // SAFETY: the command writes the line, as `JSON.stringify` of a `GoMessage`.
    settle(line.startsWith("go ") ? (JSON.parse(line.slice(3)) as GoMessage) : undefined);
    lines.close();
  });
  lines.once("close", () => settle(undefined));
});

if (!go) process.exit(0);

const editorModule = go.editor;

const warnings: string[] = locks(source).map(
  (lock) =>
    `${lock} beside the file says a CAD program has it open. The edited copy is written; the firm's file would not be`,
);

function refuse(
  reason: string,
  diagnostics?: readonly EditDiagnostic[],
  refusedBy?: "sha256",
): never {
  send({
    kind: "refused",
    warnings,
    reason,
    ...(refusedBy && { refusedBy }),
    ...(holdsXref !== undefined && { xref: holdsXref }),
    ...(planned !== undefined && { plan: planned }),
    ...(fileRead !== undefined && { found: fileRead }),
    ...(diagnostics && { diagnostics }),
  });
  process.exit(0);
}

let bytes: Uint8Array;

try {
  // Read by its real path, and through the one descriptor its device and inode come from, so the
  // bytes are of the file named in `found`. Opened without waiting, as a pipe would hold the open,
  // and never through a link put at the real path since.
  const real = realpathSync.native(source);

  const fd = openSync(
    real,
    constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0),
  );

  try {
    const held = fstatSync(fd, { bigint: true });

    if (!held.isFile()) refuse(`${file.source.file} is not a file`);

    if (realpathSync.native(real) !== real)
      refuse(`${file.source.file} changed path while it was opened`);
    bytes = new Uint8Array(readFileSync(fd));
    fileRead = { real, file: `${held.dev}:${held.ino}` };
  } finally {
    closeSync(fd);
  }
} catch (error) {
  refuse(`${file.source.file} cannot be read: ${message(error)}`);
}

const hash = createHash("sha256").update(bytes).digest("hex");

if (hash !== file.source.sha256.toLowerCase())
  refuse(
    `${file.source.file} has the SHA-256 ${hash}, not the ${file.source.sha256} the edit was planned on: it changed after the edit was planned`,
    undefined,
    "sha256",
  );

let editor: FileEditor;
const extension = extname(source).toLowerCase();

if (extension === ".dxf") editor = dxfEditor;
else if (editorModule === undefined && extension === ".dwg") editor = dwgEditor;
else if (editorModule === undefined) refuse(`No installed package edits ${extension} files`);
else {
  try {
    const loaded: EditorModule = await import(pathToFileURL(editorModule).href);
    editor = loaded.editor;

    if (!isFunction(editor?.edit)) throw new Error(`${editorModule} exports no editor`);
  } catch (error) {
    fail(`The editor could not be loaded: ${message(error)}`);
  }
}

/** The warnings `lintEdit` gave, which a refusal after it keeps. */
let warned: readonly EditDiagnostic[] = [];

try {
  // The same marks of fields as the preview's read, which the command reads with `fieldText`.
  const faces = suppliedFaces(go.fontRoot, go.fontFiles);

  const read = withTextFonts(
    await editor.read(bytes, file.source.only, undefined, true),
    faces.map((f) => f.font),
  );

  // The xrefs as the render reads them, for a function that takes them. Their reads share what
  // is left of the edit's time, less the reserve the edit and its checks need.
  const xrefsEnd = xrefDeadline(go.deadline, go.timeoutMs);

  const told = new Set<string>();

  const xrefs =
    file.takesXrefs === true
      ? await editXrefs({ layerKey, MOST_OWN_BLOCKS }, source, read, {
          cache: new ReadCache(cacheFolder(go.readers.project)),
          readerOf: (extension) => readerOrRefuse(go.readers, extension),
          ReaderRefusal,
          limits: { maxMemoryMb: go.maxMemoryMb, maxFileBytes: go.maxFileBytes },
          deadline: xrefsEnd,
          skipped: ({ name, found }, why) =>
            told.add(`The xref ${quoted(name)}, ${found}, is skipped: ${why}`),
          report: (problem) => told.add(xrefProblem(problem, "is skipped")),
        })
      : XREFS_NOT_TAKEN;

  warnings.push(...xrefWarnings(told, "are skipped"));

  const edit = file.build(read, xrefs);
  const xref = edit.statements.some((s) => s.kind === "xref");
  holdsXref = xref;
  const plan = editHash(edit);
  planned = plan;

  const found = lintEdit(edit, read).map((d) =>
    d.call ? { ...d, call: { ...d.call, file: toPath(d.call.file) } } : d,
  );

  const errors = found.filter((d) => d.severity === "error");
  warned = found.filter((d) => d.severity !== "error");

  if (errors.length > 0) {
    const [first] = errors;
    const at = first!.call ? ` (${first!.call.file}:${first!.call.line})` : "";
    refuse(
      `lintEdit gives ${errors.length === 1 ? "an error" : `${errors.length} errors`} for the edit, the first ${first!.rule}${at}: ${first!.message}`,
      [...errors, ...warned],
    );
  }

  const workbooks = edit.workbooks?.map((w) => ({ ...w, file: resolve(folder, w.file) }));

  if (workbooks && new Set(workbooks.map(workbookKey)).size !== workbooks.length)
    refuse(
      "Two paths in this edit answer the same workbook frame. Keep one answer per drawing and handle.",
    );

  const written = editor.edit(bytes, edit, read);
  const checks = await checkEditedCopy(editor, bytes, read, edit, written);
  const after = editedRead(read, edit);

  // A firm may give an xref the path of a file it has not copied in yet: a warning, not a refusal.
  after.xrefs.forEach((x, i) => {
    if (x.path === read.xrefs[i]?.path) return;
    const file = xrefFile(source, x.path);

    if (file === undefined) warnings.push(xrefNotFound(x.name, x.path));
    else if (isFileItself(file, source)) warnings.push(xrefOfItself(x.name, x.path));
  });
  send(
    {
      kind: "done",
      plan,
      found: fileRead,
      warnings,
      checks,
      sha256: createHash("sha256").update(written).digest("hex"),
      bytes: written.length,
      blocks: addedBlocks(read, after),
      hint: sheetHint(read, MOST_OWN_BLOCKS),
      ...(workbooks && { workbooks }),
      xref,
      ...(warned.length > 0 && { diagnostics: warned }),
    },
    written,
  );
} catch (error) {
  if (error instanceof EditError || isNamed(error, "EditError"))
    refuse(message(error), warned.length > 0 ? warned : undefined);

  if (isNamed(error, "ReadError")) refuse(`The file does not read: ${message(error)}`);
  fail(`The edit failed: ${message(error)}`);
}

process.exit(0);

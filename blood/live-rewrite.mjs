// The file editors read asynchronously but write synchronously. Only send
// the standalone rewriter work it can reconstruct from the file and plan.
// In particular, a matching digest alone says nothing about a caller's read.
import { isPlainRecord } from "../src/guards.ts";
import { isProxy, plainBytes, readBytes } from "./dwg-snapshot.mjs";
import { rewriteBytes, rewriteFallback } from "./rewrite.mjs";

const mb = 1024 * 1024;
const limit = (dwg) => (dwg ? 64 : 16) * mb;
const primitives = new Set(["line", "circle", "arc", "polyline", "point", "ellipse"]);

const viewFields = [
  "buffer",
  "byteLength",
  "byteOffset",
  "length",
  "slice",
  "subarray",
  "set",
  "constructor",
  Symbol.iterator,
];

function ordinaryFile(file, dwg) {
  if (isProxy?.(file) || !ArrayBuffer.isView(file)) return false;
  const proto = Object.getPrototypeOf(file);

  if (proto !== Uint8Array.prototype && proto !== globalThis.Buffer?.prototype) return false;

  if (viewFields.some((key) => Object.hasOwn(file, key))) return false;

  return (
    file.length > 0 &&
    file.length <= limit(dwg) &&
    Object.getPrototypeOf(file.buffer) === ArrayBuffer.prototype &&
    !file.buffer.resizable
  );
}

// Mixed DXF line endings are legal. The two writers can choose different
// ends for inserted records in that case, so retain the record editor.
function uniformLines(file) {
  let crlf;

  for (let i = 0; i < file.length; i++) {
    if (file[i] !== 10) continue;
    const next = file[i - 1] === 13;

    if (crlf === undefined) crlf = next;
    else if (crlf !== next) return false;
  }

  return true;
}

function unchanged(read, original) {
  const stats = {};
  const data = readBytes(read, true, stats, original.bytes.length);

  if (!data || data.length !== original.bytes.length || stats.omitted !== original.omitted)
    return false;

  for (let i = 0; i < data.length; i++) if (data[i] !== original.bytes[i]) return false;

  return true;
}

// Leave replacement and erasure of an earlier edit, custom definitions,
// revision scopes, sheet work and references to the ordinary editor.
// Numbering here starts from the source's seed with no copies to reserve.
function supported(edit, read) {
  if (
    !edit ||
    edit.sha256 !== read.sha256 ||
    edit.only !== undefined ||
    edit.revision !== undefined ||
    edit.units !== undefined ||
    edit.sheets !== undefined ||
    edit.workbooks !== undefined ||
    edit.ratio !== undefined ||
    !Array.isArray(edit.statements)
  )
    return false;

  const a = edit.additions;

  if (a !== undefined) {
    if (
      edit.statements.length ||
      !Array.isArray(a?.model) ||
      !a.model.length ||
      a.model.length > 4096 ||
      !a.layouts ||
      Object.keys(a.layouts).length ||
      !a.definitions ||
      Object.keys(a.definitions).some((k) => k !== "layers")
    )
      return false;

    return a.model.every((e) => primitives.has(e?.kind));
  }

  // Only a direct translation of model geometry. Block contents, picture
  // handles, attributes and repeated targets need the host's reach rules.
  if (edit.statements.length !== 1) return false;
  const s = edit.statements[0];

  if (
    s?.kind !== "move" ||
    !s.transform?.by ||
    Object.keys(s.transform).length !== 1 ||
    !Array.isArray(s.handles) ||
    !s.handles.length ||
    s.handles.length > 4096
  )
    return false;
  const handles = new Set(s.handles);

  if (handles.size !== s.handles.length) return false;

  for (const e of read.model.entities) {
    if (e.handle && primitives.has(e.kind) && !e.mark) handles.delete(e.handle);
  }

  return !handles.size;
}

function liveFormat(call, readFile, editFile, editor, dwg, lintEdit) {
  const originals = new WeakMap();
  const exposed = new WeakSet();

  function remember(read) {
    // DWG's document cache can hand out the same read again. Never bless
    // a mutation as a fresh snapshot on the second call.
    if (originals.has(read)) return read;
    originals.set(read, undefined);

    if (
      read.fileFormat !== (dwg ? "dwg" : "dxf") ||
      read.version !== "AC1032" ||
      read.bytes > limit(dwg) ||
      read.only !== undefined ||
      read.blocksAsked !== undefined ||
      !read.model.entities ||
      read.edits?.length ||
      !read.header.handseed ||
      Object.keys(read.unread.malformed).length ||
      read.model.other?.["past the limit"]
    )
      return read;

    const stats = {};
    const bytes = readBytes(read, true, stats, 4096);

    if (bytes) originals.set(read, { bytes, omitted: stats.omitted });

    return read;
  }

  function direct(file, edit, read) {
    const original = originals.get(read);

    if (!original || rewriteFallback(file) || !ordinaryFile(file, dwg)) return;

    const plan = plainBytes(edit, 16 * mb);

    if (!plan || !unchanged(read, original) || file.length !== read.bytes || !supported(edit, read))
      return;

    if (!dwg && !uniformLines(file)) return;

    // The standalone writer checks physical dependencies and hashes the
    // actual view, even when another alias changed it since read(). Keep
    // the host's refusals for invalid additions and locked or missing layers.
    if (lintEdit(edit, read).some((d) => d.severity === "error")) return;

    return rewriteBytes(call, file, plan, dwg);
  }

  function edit(file, plan, read) {
    return direct(file, plan, read) ?? editFile(file, plan, read);
  }

  function editDocument(bytes, plan, read) {
    const out = exposed.has(bytes) ? undefined : direct(bytes, plan, read);

    return out ?? editor.edit(bytes, plan, read);
  }

  const live = {
    ...editor,
    read(bytes, only, blocks, fieldText) {
      const pending = editor.read(bytes, only, blocks, fieldText);

      return only === undefined && blocks === undefined && !rewriteFallback(bytes)
        ? pending.then(remember)
        : pending;
    },
    edit: editFile === editor.edit && !dwg ? edit : editDocument,
  };

  if (dwg) {
    // These views alias the cached document. After returning them the
    // editor must keep using its own document, including any caller edits.
    live.records = (bytes) => {
      const records = editor.records(bytes);
      exposed.add(bytes);

      return records;
    };
  }

  function reader(file, options) {
    const complete =
      !isProxy?.(options) &&
      isPlainRecord(options) &&
      Object.hasOwn(options, "geometry") &&
      options.geometry === true &&
      Object.keys(options).every((k) => k === "geometry" || k === "fieldText");

    const pending = readFile(file, options);

    return complete ? pending.then(remember) : pending;
  }

  return { reader, edit, editor: live };
}

export function liveRewriteAPI(call, engine) {
  const dxf = liveFormat(
    call,
    engine.readDXF,
    engine.editDXF,
    engine.dxfEditor,
    false,
    engine.lintEdit,
  );

  const dwg = liveFormat(
    call,
    engine.readDWG,
    engine.editDWG,
    engine.dwgEditor,
    true,
    engine.lintEdit,
  );

  return {
    readDXF: dxf.reader,
    editDXF: dxf.edit,
    dxfEditor: dxf.editor,
    readDWG: dwg.reader,
    editDWG: dwg.edit,
    dwgEditor: dwg.editor,
  };
}

// The file editors read asynchronously but write synchronously. Only send
// the standalone rewriter work it can reconstruct from the file and plan.
// In particular, a matching digest alone says nothing about a caller's read.
import { fileOutsideText } from "../src/dimensions.ts";
import { editableDXF } from "../src/edit/dxf.ts";
import { checkEdit } from "../src/edit/model.ts";
import { isFunction, isPlainRecord } from "../src/guards.ts";
import { checkDrawingRead } from "../src/read/check.ts";
import { textFontOf } from "../src/text-font.ts";
import { isProxy, plainBytes, readBytes, readGuardBytes } from "./dwg-snapshot.mjs";
import { editInk } from "./edit-ink.mjs";
import { takeDXFSource } from "./read-objects.mjs";
import { requestBytes } from "./response.mjs";
import { originalFaces } from "./paragraph-faces.mjs";
import { rewriteBytes, rewriteFallback } from "./rewrite.mjs";

const mb = 1024 * 1024;
const limit = (dwg) => (dwg ? 64 : 16) * mb;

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

// New metadata uses the delimiter chosen in the first 64 bytes. When
// only the header has CRLF, the record editor cannot split any later
// table or dictionary by that delimiter. Keep its precise behavior.
// Blood checks individual metadata records in other mixed files.
function metadataDelimiter(file) {
  let crlf = false;

  for (let i = 1; i < Math.min(64, file.length); i++) {
    if (file[i - 1] === 13 && file[i] === 10) {
      crlf = true;
      break;
    }
  }

  if (!crlf) return true;

  for (let i = 64; i < file.length; i++) {
    if (file[i - 1] === 13 && file[i] === 10) return true;
  }

  return false;
}

// Keep the private face tables out of edit JSON. Blood checks the digest
// and rebuilds the original scope from the file before consulting them.
function measuredRewrite(call, file, plan, styles) {
  const faces = editInk(styles);

  if (!faces?.length) return;
  const metrics = plainBytes(faces, 16 * mb);

  if (!metrics) return;
  const bytes = new Uint8Array(8 + plan.length + metrics.length + file.length);
  const header = new DataView(bytes.buffer);
  header.setUint32(0, plan.length, true);
  header.setUint32(4, metrics.length, true);
  bytes.set(plan, 8);
  bytes.set(metrics, 8 + plan.length);
  bytes.set(file, 8 + plan.length + metrics.length);

  return requestBytes(call, "tsdraft_rewrite_dxf_read", bytes, file.length + 65536, 64 * mb);
}

function unchanged(read, original) {
  const stats = {};

  const data = original.fonts
    ? readGuardBytes(read)
    : readBytes(read, true, stats, original.bytes.length);

  if (!data || data.length !== original.bytes.length || stats.omitted !== original.omitted)
    return false;

  for (let i = 0; i < data.length; i++) if (data[i] !== original.bytes[i]) return false;

  return (
    !original.fonts ||
    (read.textStyles.length === original.fonts.length &&
      read.textStyles.every(
        (s, i) => s === original.styles[i] && textFontOf(s) === original.fonts[i],
      ) &&
      !read.dimensionStyles.some((s) => fileOutsideText.has(s)))
  );
}

// Only identities and non-JSON properties are checked here. Blood uses
// the same parsed plan and snapshot for eligibility and regular edit lint.
// Only the live lint API can resolve the measured styles on this read.
function supported(call, plan, original, dwg, edit, read, lintEdit) {
  const defs = edit?.additions?.definitions;

  if (Array.isArray(defs?.textStyles) && defs.textStyles.some(textFontOf)) return false;

  if (
    Array.isArray(defs?.dimensionStyles) &&
    defs.dimensionStyles.some((s) => fileOutsideText.has(s))
  )
    return false;

  // A read snapshot may omit undefined properties or preserve dictionary
  // prototypes. Its filter must itself have been eligible for plan JSON.
  if (read.only !== undefined && !plainBytes(read.only)) return false;

  const data = new Uint8Array(6 + plan.length + original.bytes.length);
  new DataView(data.buffer).setUint32(0, plan.length, true);
  data[4] = Number(dwg);
  // Match readSource's check for unknown own properties set to undefined.
  // A matching count alone cannot distinguish them from optional handles.
  data[5] = Number(Boolean(original.fonts || (original.omitted && checkDrawingRead(read).length)));
  data.set(plan, 6);
  data.set(original.bytes, 6 + plan.length);
  const status = call("tsdraft_rewrite_supported", data, 2, true);

  if (status?.length !== 2 || (status[1] && !originalFaces())) return false;

  if (status[0] !== 1 && status[0] !== 2) return false;

  return status[0] === 1 || !lintEdit(edit, read).some((d) => d.severity === "error");
}

function liveFormat(call, readFile, editFile, editor, dwg, lintEdit) {
  const originals = new WeakMap();
  const exposed = new WeakSet();

  function snapshot(read) {
    const stats = {};
    const bytes = readBytes(read, true, stats, 4096);

    if (bytes) return { bytes, omitted: stats.omitted };
  }

  function originalFor(read) {
    const held = originals.get(read);

    if (!isFunction(held)) return held;
    // Never form a new baseline from caller data, even after a failed
    // first edit. Only the immutable import can supply these bytes.
    originals.set(read, undefined);
    const original = held();
    const result = original && snapshot(original);
    originals.set(read, result);

    return result;
  }

  function remember(read) {
    // DWG's document cache can hand out the same read again. Never bless
    // a mutation as a fresh snapshot on the second call.
    if (originals.has(read)) return read;
    originals.set(read, undefined);
    const source = dwg ? undefined : takeDXFSource(read);

    if (
      read.fileFormat !== (dwg ? "dwg" : "dxf") ||
      read.version !== "AC1032" ||
      read.bytes > limit(dwg) ||
      // Each explicitly requested block has its own geometry allowance.
      // The edit schema has no equivalent of that reader option.
      read.blocksAsked !== undefined ||
      !read.model.entities ||
      read.layouts.some((l) => (!read.only && !l.entities) || l.other?.["past the limit"]) ||
      !read.header.handseed ||
      Object.keys(read.unread.malformed).length ||
      read.model.other?.["past the limit"]
    )
      return read;

    originals.set(read, source ?? snapshot(read));

    return read;
  }

  // withTextFonts clones the read and changed styles. Only follow the
  // returned identity when its plain data still matches our own snapshot.
  function attached(before, after) {
    if (before === after || !isProxy || originals.has(after)) return;
    const source = originalFor(before);

    if (!source || !unchanged(before, source)) return;
    const bytes = readGuardBytes(after);

    if (
      !bytes ||
      bytes.length !== source.bytes.length ||
      !bytes.every((v, i) => v === source.bytes[i])
    )
      return;
    const fonts = after.textStyles.map(textFontOf);

    if (fonts.some(Boolean))
      originals.set(after, { bytes, fonts, styles: after.textStyles.slice() });
  }

  function direct(file, edit, read) {
    if (rewriteFallback(file) || !ordinaryFile(file, dwg)) return;

    // A no-op needs only the read's digest and edit history. Buffer.slice()
    // aliases its input, so only independent Uint8Array copies qualify.
    const copy = !dwg && Object.getPrototypeOf(file) === Uint8Array.prototype;

    if (!copy && !originals.get(read)) return;

    const plan = plainBytes(edit, 16 * mb);

    if (!plan) return;

    if (
      copy &&
      Array.isArray(edit?.statements) &&
      !edit.statements.length &&
      edit.additions === undefined &&
      edit.revision === undefined &&
      read &&
      readBytes(read, true) &&
      read.only === undefined &&
      read.blocksAsked === undefined &&
      edit.only === undefined &&
      read.sha256 === edit.sha256 &&
      (read.edits === undefined || (Array.isArray(read.edits) && !read.edits.length)) &&
      !checkEdit(edit).length
    ) {
      // The host editor has its own record cap and header rules. The
      // standalone reader may also see history absent from a partial read.
      try {
        editableDXF(file);
      } catch {
        return;
      }

      const result = rewriteBytes(call, file, plan, false);

      if (result?.length === file.length && result.every((b, i) => b === file[i])) return result;

      return;
    }

    const original = originalFor(read);

    if (!original) return;

    if (!unchanged(read, original)) {
      // The host indexes handles by read identity. A fallback on a modified
      // read can populate that index even if the caller restores it later.
      if (!dwg) originals.set(read, undefined);

      return;
    }

    if (file.length !== read.bytes || !supported(call, plan, original, dwg, edit, read, lintEdit))
      return;

    if (!dwg && edit.additions && !metadataDelimiter(file)) return;

    // The standalone writer checks physical dependencies and hashes the
    // actual view, even when another alias changed it since read().

    if (original.fonts) return measuredRewrite(call, file, plan, read.textStyles);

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

      return blocks === undefined && !rewriteFallback(bytes) ? pending.then(remember) : pending;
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
    const eligible =
      !isProxy?.(options) &&
      isPlainRecord(options) &&
      Object.hasOwn(options, "geometry") &&
      plainBytes(options) &&
      options.geometry === true &&
      Object.keys(options).every((k) => k === "geometry" || k === "fieldText" || k === "only");

    const pending = readFile(file, options);

    return eligible ? pending.then(remember) : pending;
  }

  return { reader, edit, editor: live, attached };
}

export function liveRewriteAPI(call, engine) {
  const attach = engine.withTextFonts;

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
    withTextFonts(read, fonts) {
      const measured = attach(read, fonts);
      dxf.attached(read, measured);

      return measured;
    },
    readDXF: dxf.reader,
    editDXF: dxf.edit,
    dxfEditor: dxf.editor,
    readDWG: dwg.reader,
    editDWG: dwg.edit,
    dwgEditor: dwg.editor,
  };
}

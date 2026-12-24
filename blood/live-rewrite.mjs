// The file editors read asynchronously but write synchronously. Only send
// the standalone rewriter work it can reconstruct from the file and plan.
// In particular, a matching digest alone says nothing about a caller's read.
import { fileOutsideText } from "../src/dimensions.ts";
import { isPlainRecord } from "../src/guards.ts";
import { checkDrawingRead } from "../src/read/check.ts";
import { textFontOf } from "../src/text-font.ts";
import { isProxy, plainBytes, readBytes } from "./dwg-snapshot.mjs";
import { originalFaces } from "./paragraph-faces.mjs";
import { rewriteBytes, rewriteFallback } from "./rewrite.mjs";

const mb = 1024 * 1024;
const limit = 64 * mb;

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

function ordinaryFile(file) {
  if (isProxy?.(file) || !ArrayBuffer.isView(file)) return false;
  const proto = Object.getPrototypeOf(file);

  if (proto !== Uint8Array.prototype && proto !== globalThis.Buffer?.prototype) return false;

  if (viewFields.some((key) => Object.hasOwn(file, key))) return false;

  return (
    file.length > 0 &&
    file.length <= limit &&
    Object.getPrototypeOf(file.buffer) === ArrayBuffer.prototype &&
    !file.buffer.resizable
  );
}

function unchanged(read, original) {
  const stats = {};
  const data = readBytes(read, true, stats, original.bytes.length);

  if (!data || data.length !== original.bytes.length || stats.omitted !== original.omitted)
    return false;

  for (let i = 0; i < data.length; i++) if (data[i] !== original.bytes[i]) return false;

  return true;
}

// Only identities and non-JSON properties are checked here. Blood uses
// the same parsed plan and snapshot for eligibility and regular edit lint.
// Only the live lint API can resolve the measured styles on this read.
function supported(call, plan, original, edit, read, lintEdit) {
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
  data[4] = 1;
  // Match readSource's check for unknown own properties set to undefined.
  // A matching count alone cannot distinguish them from optional handles.
  data[5] = Number(Boolean(original.omitted && checkDrawingRead(read).length));
  data.set(plan, 6);
  data.set(original.bytes, 6 + plan.length);
  const status = call("tsdraft_rewrite_supported", data, 2, true);

  if (status?.length !== 2 || (status[1] && !originalFaces())) return false;

  if (status[0] !== 1 && status[0] !== 2) return false;

  return status[0] === 1 || !lintEdit(edit, read).some((d) => d.severity === "error");
}

export function liveRewriteAPI(call, { readDWG, editDWG, dwgEditor, lintEdit }) {
  const originals = new WeakMap();
  const exposed = new WeakSet();

  function snapshot(read) {
    const stats = {};
    const bytes = readBytes(read, true, stats, 4096);

    if (bytes) return { bytes, omitted: stats.omitted };
  }

  function remember(read) {
    // DWG's document cache can hand out the same read again. Never bless
    // a mutation as a fresh snapshot on the second call.
    if (originals.has(read)) return read;
    originals.set(read, undefined);

    if (
      read.fileFormat !== "dwg" ||
      read.version !== "AC1032" ||
      read.bytes > limit ||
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

    originals.set(read, snapshot(read));

    return read;
  }

  function direct(file, edit, read) {
    const original = originals.get(read);

    if (!original || rewriteFallback(file) || !ordinaryFile(file)) return;
    const plan = plainBytes(edit, 16 * mb);

    if (!plan || !unchanged(read, original)) return;

    if (file.length !== read.bytes || !supported(call, plan, original, edit, read, lintEdit))
      return;

    // The standalone writer checks physical dependencies and hashes the
    // actual view, even when another alias changed it since read().
    return rewriteBytes(call, file, plan, true);
  }

  function edit(file, plan, read) {
    return direct(file, plan, read) ?? editDWG(file, plan, read);
  }

  const editor = {
    ...dwgEditor,
    read(bytes, only, blocks, fieldText) {
      const pending = dwgEditor.read(bytes, only, blocks, fieldText);

      return blocks === undefined && !rewriteFallback(bytes) ? pending.then(remember) : pending;
    },
    edit(bytes, plan, read) {
      const out = exposed.has(bytes) ? undefined : direct(bytes, plan, read);

      return out ?? dwgEditor.edit(bytes, plan, read);
    },
    // These views alias the cached document. After returning them the
    // editor must keep using its own document, including any caller edits.
    records(bytes) {
      const records = dwgEditor.records(bytes);
      exposed.add(bytes);

      return records;
    },
  };

  function reader(file, options) {
    const eligible =
      !isProxy?.(options) &&
      isPlainRecord(options) &&
      Object.hasOwn(options, "geometry") &&
      plainBytes(options) &&
      options.geometry === true &&
      Object.keys(options).every((k) => k === "geometry" || k === "fieldText" || k === "only");

    const pending = readDWG(file, options);

    return eligible ? pending.then(remember) : pending;
  }

  return { readDWG: reader, editDWG: edit, dwgEditor: editor };
}

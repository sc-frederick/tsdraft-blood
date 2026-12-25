// Preserve the ordinary FileEditor protocol for custom editors. Register
// the composed engine objects by identity and remember their methods, so
// replacing even one callback sends the job through that editor again.
import * as reference from "../src/index.ts";
import { isString } from "../src/guards.ts";
import { isProxy, plainBytes } from "./dwg-snapshot.mjs";
import { readSource } from "./imported.mjs";
import { requestBytes } from "./response.mjs";

const editors = new WeakMap();
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 64 * 1024 * 1024;

const methods = [
  "read",
  "structure",
  "records",
  "links",
  "headerWithoutSeed",
  "xrefPathsWritten",
  "xrefPathOnly",
];

/** `made` holds the methods the two were made with, where a caller may have replaced one since. */
export function registerAuditEditors(dxf, dwg, made = { dxfEditor: dxf, dwgEditor: dwg }) {
  for (const [editor, op, own] of [
    [dxf, 1, made.dxfEditor],
    [dwg, 2, made.dwgEditor],
  ]) {
    editors.set(editor, { op, methods: methods.map((key) => own[key]) });
  }
}

registerAuditEditors(reference.dxfEditor, reference.dwgEditor);

function operation(editor) {
  const held = editors.get(editor);

  if (!held || Object.getPrototypeOf(editor) !== Object.prototype) return;

  for (const [i, key] of methods.entries()) {
    const property = Object.getOwnPropertyDescriptor(editor, key);

    if ((property && !("value" in property)) || property?.value !== held.methods[i]) return;
  }

  return held.op;
}

function bytes(value) {
  if (!value || isProxy?.(value) || !ArrayBuffer.isView(value)) return false;
  const proto = Object.getPrototypeOf(value);

  if (proto !== Uint8Array.prototype && proto !== globalThis.Buffer?.prototype) return false;

  for (const key of [
    "buffer",
    "length",
    "byteOffset",
    "byteLength",
    "subarray",
    "slice",
    "set",
    Symbol.iterator,
  ]) {
    if (Object.hasOwn(value, key)) return false;
  }

  return (
    value.length <= limit &&
    Object.getPrototypeOf(value.buffer) === ArrayBuffer.prototype &&
    !value.buffer.resizable
  );
}

function joined(parts, n) {
  const out = new Uint8Array(n);
  let offset = 0;

  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }

  return out;
}

function dwgParts(editor, file) {
  const report = editor.structure(file);
  const records = editor.records(file);
  const links = editor.links(file);

  if (records.size > 200000) throw new RangeError("Too many audit records");
  const rows = [];
  const parts = [];
  let n = 0;

  for (const [key, part] of records) {
    n += part.length;

    if (n > limit) throw new RangeError("Audit records exceed 64 MiB");
    const link = links.get(key);
    rows.push({
      key,
      size: part.length,
      kind: link?.kind,
      owner: link?.owner,
      references: link?.references,
      field: link?.entries?.ACAD_FIELD,
    });
    parts.push(part);
  }

  const header = editor.headerWithoutSeed(file);
  const retained = editor.headerWithoutSeed(file, true);

  return [encoder.encode(JSON.stringify({ report, rows, header, retained })), joined(parts, n)];
}

function request(call, op, parts) {
  let n = 4;

  for (const value of parts) {
    if (!value || value.length > limit) return;
    n += 4 + value.length;
  }

  if (n > 4 * limit) return;
  const data = new Uint8Array(n);
  const view = new DataView(data.buffer);
  view.setUint32(0, op, true);
  let offset = 4;

  for (const value of parts) {
    view.setUint32(offset, value.length, true);
    data.set(value, offset + 4);
    offset += 4 + value.length;
  }

  const out = requestBytes(call, "tsdraft_edit_audit", data, 8192, limit);

  if (out?.length) return JSON.parse(decoder.decode(out));
}

const names = ["read-back", "structure", "before-after", "lint"];

function strings(list) {
  return Array.isArray(list) && list.every(isString);
}

function count(n) {
  return Number.isSafeInteger(n) && n >= 0;
}

export function editAuditAPI(call) {
  function dxfStructure(file) {
    try {
      if (bytes(file)) {
        const result = request(call, 0, [file]);

        if (
          count(result?.count) &&
          Array.isArray(result.defects) &&
          result.defects.length === Math.min(10000, result.count) &&
          result.defects.every((d) => isString(d?.rule) && isString(d.detail))
        )
          return result;
      }
    } catch {
      // Preserve the reference's exact diagnostics on rejected inputs.
    }

    return reference.dxfStructure(file);
  }

  async function checkEditedCopy(editor, source, read, edit, written) {
    try {
      const op = operation(editor);

      if (op && bytes(source) && bytes(written)) {
        const a = plainBytes(edit, 16 * 1024 * 1024);
        const r = a && readSource(read, reference);

        if (r) {
          const parts =
            op === 1
              ? [r, a, written, source]
              : [r, a, written, ...dwgParts(editor, source), ...dwgParts(editor, written)];

          const result = request(call, op, parts);

          if (
            Array.isArray(result) &&
            result.length === 4 &&
            result.every(
              (row, i) =>
                row?.check === names[i] &&
                strings(row.problems) &&
                row.problems.length <= 50 &&
                row.passed === (row.problems.length === 0) &&
                (i !== 1 || count(row.own)) &&
                (row.notCompared === undefined || strings(row.notCompared)),
            )
          )
            return result;
        }
      }
    } catch {
      // A failure to read back may itself be part of the audit result.
    }

    return reference.checkEditedCopy(editor, source, read, edit, written);
  }

  return { dxfStructure, checkEditedCopy };
}

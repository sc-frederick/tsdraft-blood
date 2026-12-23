// An ordinary PdfSheet list can point to one drawing many times. Preserve
// that identity for adjacent sheets with the same files and references so
// Blood can project the model once for the whole run.
import { isPlainRecord, isString } from "../src/guards.ts";
import { drawingBytes, drawingLimit, isProxy } from "./dwg-snapshot.mjs";

const fields = new Set(["drawing", "layout", "xrefs", "images", "underlays"]);
const encoder = new TextEncoder();

export function sheetSnapshots(sheets, files, prepare) {
  if (
    sheets.length > 4096 ||
    Object.getPrototypeOf(sheets) !== Array.prototype ||
    Reflect.ownKeys(sheets).length !== sheets.length + 1
  )
    return;
  const groups = [];

  for (let i = 0; i < sheets.length; i++) {
    const property = Object.getOwnPropertyDescriptor(sheets, i);

    if (!property?.enumerable || !("value" in property)) return;
    const sheet = property.value;

    if (isProxy?.(sheet)) return;

    if (sheet === null) {
      groups.push(null);
      continue;
    }

    if (!isPlainRecord(sheet) || Object.keys(sheet).some((key) => !fields.has(key))) return;

    if (!Object.hasOwn(sheet, "drawing")) {
      // Pass simple incomplete records through for the sheet diagnostic.
      if (Object.keys(sheet).some((key) => key !== "layout")) return;
      groups.push(sheet);
      continue;
    }

    const { drawing, layout, xrefs } = sheet;

    if (!isString(layout) || isProxy?.(drawing) || Array.isArray(drawing)) return;
    const images = sheet.images ?? files.images;
    const underlays = sheet.underlays ?? files.underlays;
    const last = groups.at(-1);

    if (
      last?.layouts &&
      last.drawing === drawing &&
      last.xrefs === xrefs &&
      last.images === images &&
      last.underlays === underlays
    ) {
      last.layouts.push(layout);
    } else groups.push({ drawing, layouts: [layout], xrefs, images, underlays });
  }

  // Join the checked UTF-8 snapshots directly, never stringifying a
  // caller's objects. The entire envelope shares the drawing byte bound.
  const parts = [];
  let size = 0;

  function put(value) {
    const bytes = isString(value) ? encoder.encode(value) : value;

    if (!bytes || (size += bytes.length) > drawingLimit)
      throw new RangeError("PDF snapshot too large");
    parts.push(bytes);
  }

  put("[");

  for (const group of groups) {
    if (size > 1) put(",");

    if (!group?.layouts) {
      put(drawingBytes(group, { limit: drawingLimit - size }));
      continue;
    }

    const { drawing, layouts, xrefs, images, underlays } = group;
    const snapshot = prepare(drawing, { layouts, xrefs, images, underlays, shx: files.shx }, "pdf");

    if (!snapshot) return;
    const [source, refs, , assets] = snapshot;
    put('{"layouts":');
    put(drawingBytes(layouts, { limit: drawingLimit - size }));
    put(',"drawing":');
    put(source);
    put(',"refs":');
    put(refs ?? "{}");
    put(',"files":');
    put(assets ?? "{}");
    put("}");
  }

  put("]");
  const bytes = new Uint8Array(size);
  let at = 0;

  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }

  return bytes;
}

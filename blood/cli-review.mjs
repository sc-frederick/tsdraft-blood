// The worker checks the identity of the installed library before entering
// these methods. Keep its live arrays for source locations, and decline
// values that would change meaning in a JSON document.
import { isBoolean } from "../src/guards.ts";
import { drawingBytes, plainBytes, readBytes, xrefBytes } from "./dwg-snapshot.mjs";
import { readSource } from "./imported.mjs";
import { located } from "./lint.mjs";
import { originalFaces } from "./paragraph-faces.mjs";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const empty = new TextEncoder().encode("{}");
const limit = 64 * 1024 * 1024;
const fileURLToPath = globalThis.process?.getBuiltinModule?.("url")?.fileURLToPath;

function textOptions(checked, library) {
  if (checked === undefined) return empty;
  const stats = {};
  const bytes = readBytes(checked, true, stats);

  if (!bytes || (stats.omitted && !checked?.over)) return;

  if (checked?.over !== undefined && !readSource(checked.over?.read, library)) return;

  return bytes;
}

function paths(drawing, diagnostics) {
  for (const item of located(drawing, diagnostics)) {
    if (!item.call) continue;
    let file = item.call.file;

    if (file.startsWith("file://")) {
      if (!fileURLToPath) return;

      try {
        file = fileURLToPath(file);
      } catch {
        return;
      }
    }

    item.call = { ...item.call, file };

    // These print after the call, as the reference adds them.
    for (const key of ["overHandle", "kind"]) {
      const value = item[key];

      if (value === undefined) continue;
      delete item[key];
      item[key] = value;
    }
  }

  return diagnostics;
}

export function cliReviewAPI(call) {
  function ask(mode, drawing, references, drawNoPlot, fields) {
    if (!fields || !isBoolean(drawNoPlot) || !originalFaces()) return;
    const model = drawingBytes(drawing);

    if (!model) return;
    const refs = references === undefined ? empty : xrefBytes(references, { limit });

    if (!refs) return;
    const input = new Uint8Array(16 + model.length + refs.length + fields.length);
    const header = new DataView(input.buffer);
    header.setUint32(0, mode, true);
    header.setUint32(4, Number(drawNoPlot), true);
    header.setUint32(8, model.length, true);
    header.setUint32(12, refs.length, true);
    input.set(model, 16);
    input.set(refs, 16 + model.length);
    input.set(fields, 16 + model.length + refs.length);
    const bytes = requestBytes(call, "tsdraft_cli_review", input, 65536, limit);

    if (bytes) return paths(drawing, JSON.parse(decoder.decode(bytes)));
  }

  return {
    textWarnings(library, drawing, referenced, drawNoPlot, checked, fallback) {
      return (
        ask(1, drawing, referenced, drawNoPlot, textOptions(checked, library)) ??
        fallback(library, drawing, referenced, drawNoPlot, checked)
      );
    },
    dimensionWarnings(library, drawing, referenced, drawNoPlot, fallback) {
      return (
        ask(2, drawing, referenced, drawNoPlot, empty) ??
        fallback(library, drawing, referenced, drawNoPlot)
      );
    },
    intentWarnings(library, drawing, intent, fallback) {
      return (
        ask(3, drawing, undefined, false, plainBytes(intent, limit)) ??
        fallback(library, drawing, intent)
      );
    },
  };
}

// Checks of live objects use the same native validators and inspectors as
// the standalone commands. Preserve the host's treatment of accessors,
// custom fonts, shared source locations and inputs outside the byte limits.
import { drawingBytes, inspectionBytes, readBytes, plainBytes } from "./dwg-snapshot.mjs";
import { outputBytes } from "./export-model.mjs";
import { readSource } from "./imported.mjs";
import { located } from "./lint.mjs";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();
const inspection = encoder.encode('{"format":"inspect","live":true}');
const dimensions = encoder.encode('{"format":"inspect-dimensions"}');
const intent = encoder.encode('{"format":"intent"}');

export function reviewAPI(call, reference) {
  function check(name, bytes) {
    if (!bytes) return;
    const data = requestBytes(call, name, bytes, 8192, 64 * 1024 * 1024);

    if (!data) return;
    const reports = JSON.parse(decoder.decode(data));

    // A path in a diagnostic can be truncated in the middle of a surrogate pair.
    if (!reports.some((p) => p.includes("\ufffd"))) return reports;
  }

  function fieldsFor(settings, format) {
    if (format !== "inspect") return inspectionBytes(settings);

    // A read can include null-prototype count maps and optional handles.
    // Walk the whole record before reading any properties. Then check
    // hidden style metrics on both the background and attached drawings.
    const stats = {};
    const bytes = readBytes(settings, true, stats);

    if (!bytes || (stats.omitted && !settings?.over)) return;

    if (settings?.over !== undefined && !readSource(settings.over?.read, reference)) return;

    if (settings?.xrefs !== undefined && !inspectionBytes({ xrefs: settings.xrefs })) return;

    return bytes;
  }

  function inspect(drawing, settings, format, options) {
    const input = drawingBytes(drawing);

    if (!input) return;
    const fields = settings === undefined ? undefined : fieldsFor(settings, format);

    if ((settings !== undefined && !fields) || (format === "intent" && !fields)) return;
    const result = outputBytes(call, input, undefined, { format }, fields, options);

    if (result) return located(drawing, JSON.parse(decoder.decode(result)));
  }

  return {
    inspectText(drawing, options) {
      return (
        inspect(drawing, options, "inspect", inspection) ?? reference.inspectText(drawing, options)
      );
    },
    inspectDimensions(drawing, options) {
      return (
        inspect(drawing, options, "inspect-dimensions", dimensions) ??
        reference.inspectDimensions(drawing, options)
      );
    },
    checkIntent(drawing, options) {
      return inspect(drawing, options, "intent", intent) ?? reference.checkIntent(drawing, options);
    },
    checkDrawingRead(read) {
      return check("tsdraft_check_read", readBytes(read)) ?? reference.checkDrawingRead(read);
    },
    checkEdit(edit) {
      return (
        check("tsdraft_check_edit", plainBytes(edit, 16 * 1024 * 1024)) ?? reference.checkEdit(edit)
      );
    },
  };
}

// Checks of live objects use the same native validators and inspectors as
// the standalone commands. Preserve the host's treatment of accessors,
// custom fonts, shared source locations and inputs outside the byte limits.
import { isString } from "../src/guards.ts";
import {
  drawingBytes,
  inspectionBytes,
  readBytes,
  readGuardBytes,
  plainBytes,
} from "./dwg-snapshot.mjs";
import { outputBytes } from "./export-model.mjs";
import { readSource } from "./imported.mjs";
import { inspectionDrawing, inspectionTables, toleranceOptions } from "./inspect-live.mjs";
import { located } from "./lint.mjs";
import { liveEditCheck, liveIntentCheck } from "./review-input.mjs";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();
const inspection = encoder.encode('{"format":"inspect","live":true}');
const dimensions = encoder.encode('{"format":"inspect-dimensions","live":true}');
const intent = encoder.encode('{"format":"intent"}');

export function reviewAPI(call, reference) {
  function check(name, bytes) {
    if (!bytes) return;
    const data = requestBytes(call, name, bytes, 8192, 64 * 1024 * 1024);

    if (!data) return;
    const reports = JSON.parse(decoder.decode(data));

    // A path can end halfway through a surrogate pair. The read snapshot
    // writes those pairs as four-byte UTF-8, so without one a replacement
    // character in the report came from the input itself.
    if (!reports.some((p) => p.includes("\ufffd"))) return reports;

    if (name === "tsdraft_check_read" && !bytes.some((byte) => byte >= 0xf0)) return reports;
  }

  function fieldsFor(settings, format) {
    if (format === "intent") return inspectionBytes(settings) ?? liveIntentCheck(settings);

    if (format !== "inspect") return inspectionBytes(settings);

    // A read can include null-prototype count maps and optional handles.
    // Walk the whole record before reading any properties. Then check
    // hidden style metrics on both the background and attached drawings.
    const checked = toleranceOptions(settings) ?? settings;
    const bytes = readBytes(checked, true);

    if (!bytes) return;

    if (settings?.over !== undefined && !readSource(settings.over?.read, reference)) return;

    if (settings?.xrefs !== undefined && !inspectionBytes({ xrefs: settings.xrefs })) return;

    return bytes;
  }

  function inspect(drawing, settings, format, options, input) {
    if (!input) return;
    const fields = settings === undefined ? undefined : fieldsFor(settings, format);

    if ((settings !== undefined && !fields) || (format === "intent" && !fields)) return;
    const result = outputBytes(call, input, undefined, { format }, fields, options);

    if (!result) return;
    const report = JSON.parse(decoder.decode(result));

    if (format === "inspect" && isString(report.rangeError))
      throw new RangeError(report.rangeError);

    return located(drawing, report);
  }

  return {
    inspectText(drawing, options) {
      let input = inspectionDrawing(drawing, options === undefined);

      if (!input && options === undefined) {
        const copy = inspectionTables(drawing);

        if (copy) {
          // Once the table fields have been read, both routes must use
          // the snapshot, including a refusal or a missing native engine.
          drawing = copy;
          input = drawingBytes(copy, { omitUndefined: true });
        }
      }

      return (
        inspect(drawing, options, "inspect", inspection, input) ??
        reference.inspectText(drawing, options)
      );
    },
    inspectDimensions(drawing, options) {
      // Dimension checks charge the declared length before looking for holes.
      return (
        inspect(
          drawing,
          options,
          "inspect-dimensions",
          dimensions,
          inspectionDrawing(drawing, false),
        ) ?? reference.inspectDimensions(drawing, options)
      );
    },
    checkIntent(drawing, options) {
      return (
        inspect(drawing, options, "intent", intent, drawingBytes(drawing)) ??
        reference.checkIntent(drawing, options)
      );
    },
    checkDrawingRead(read) {
      return check("tsdraft_check_read", readGuardBytes(read)) ?? reference.checkDrawingRead(read);
    },
    checkEdit(edit) {
      return (
        check("tsdraft_check_edit", plainBytes(edit, 16 * 1024 * 1024) ?? liveEditCheck(edit)) ??
        reference.checkEdit(edit)
      );
    },
  };
}

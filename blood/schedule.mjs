// The geometry stays in Blood. Missing geometry, attached font metrics and
// exceptional inputs use the reference reader and its public EditError.
import { readSchedule, rowPlan, SCHEDULE_LIMITS } from "../src/edit/schedule.ts";
import { isPlainRecord, isRecord, isString } from "../src/guards.ts";
import { isProxy, plainBytes, readBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 64 * 1024 * 1024;

function encoded(json) {
  if (!isString(json)) throw new TypeError("Expected JSON text");

  if (json.length <= limit && json.isWellFormed()) return encoder.encode(json);
}

// In the JSON request null means the undefined (unchanged) value in
// rowPlan. Leave invalid shapes to the public diagnostics.
function rowsOf(rows, limit) {
  if (isProxy?.(rows) || !Array.isArray(rows) || rows.length > limit) return rows;
  let remaining = SCHEDULE_LIMITS.cells;

  return rows.map((row) => {
    if (isProxy?.(row) || !isPlainRecord(row)) return row;
    const cells = row.cells;

    if (isProxy?.(cells) || !Array.isArray(cells) || cells.length > remaining) return row;
    remaining -= cells.length;

    return { ...row, cells: cells.map((value) => (value === null ? undefined : value)) };
  });
}

export function scheduleAPI(call) {
  function native(source, where, plan = false) {
    if (!source || !source.length || source.length > limit) return;
    const options = plainBytes(where);

    if (!options) return;
    const input = new Uint8Array(4 + options.length + source.length);
    new DataView(input.buffer).setUint32(0, options.length + (plan ? 0x80000000 : 0), true);
    input.set(options, 4);
    input.set(source, options.length + 4);

    const data = requestBytes(
      call,
      "tsdraft_schedule",
      input,
      Math.min(1024 * 1024, 8192 + source.length),
      limit,
    );

    if (data) return JSON.parse(decoder.decode(data));
  }

  return {
    readSchedule(read, where) {
      return native(readBytes(read, true), where) ?? readSchedule(read, where);
    },
    readScheduleJSON(json, where) {
      return native(encoded(json), where) ?? readSchedule(JSON.parse(json), where);
    },
    scheduleRowsJSON(json, request) {
      const plan = native(encoded(json), request, true);

      if (plan) {
        if (!Object.hasOwn(plan, "space")) plan.space = undefined;

        return plan;
      }

      const rows = request?.rows;

      return rowPlan(
        JSON.parse(json),
        request,
        rowsOf(isRecord(rows) ? [rows] : rows, SCHEDULE_LIMITS.edges),
        {
          revise: rowsOf(request?.revise, SCHEDULE_LIMITS.cells),
        },
      );
    },
  };
}

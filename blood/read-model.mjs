// A read snapshot returns the serialized DrawingRead. The object API also
// has to preserve undefined handles, dictionary prototypes and shared values.
import { requestBytes } from "./response.mjs";
import { plainBytes } from "./dwg-snapshot.mjs";
import { isBoolean, isString } from "../src/guards.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 64 * 1024 * 1024;

// A small compressed DWG can expand to four times its size in geometry
// JSON. Leave larger allocations and the exact-size retry unchanged.
function initialSize(symbol, length, factor, geometry) {
  const smallDWG = geometry && symbol === "tsdraft_import_dwg" && length <= 256 * 1024;

  return Math.min(limit, 8192 + length * (smallDWG ? 4 : factor));
}

export function readSnapshot(call, symbol, input, geometry) {
  const capacity = initialSize(symbol, input.byteLength, geometry ? 3 : 2, geometry);
  const bytes = requestBytes(call, symbol + (geometry ? "_geometry" : ""), input, capacity, limit);

  if (bytes) return decoder.decode(bytes);
}

export function readOptionsSnapshot(call, symbol, input, options, decoded = false) {
  if (input.byteLength > (symbol === "tsdraft_import_dwg" ? limit : 16 * 1024 * 1024)) return;
  const settings = plainBytes(options);

  if (!settings) return;
  const data = new Uint8Array(4 + settings.length + input.byteLength);
  // DXF bit 31 marks a string already encoded as UTF-8. The same bytes
  // supplied as a file use the header code page. Earlier readers reject
  // this as an oversized options packet, leaving the host to read it.
  const flag = decoded && symbol === "tsdraft_import_dxf" ? 0x80000000 : 0;
  new DataView(data.buffer).setUint32(0, settings.length + flag, true);
  data.set(settings, 4);
  data.set(input, 4 + settings.length);

  const geometry =
    symbol === "tsdraft_import_dwg" &&
    options != null &&
    Object.getOwnPropertyDescriptor(options, "geometry")?.value === true;

  const capacity = initialSize(symbol, input.byteLength, 3, geometry);
  const bytes = requestBytes(call, symbol + "_with", data, capacity, limit);

  if (bytes) return decoder.decode(bytes);
}

export function readAPI(call, engine) {
  async function snapshot(input, options, dwg) {
    if (!(input instanceof Uint8Array)) throw new TypeError("Expected drawing file bytes");

    const { geometry = false, ...extra } = options;

    if (!isBoolean(geometry)) throw new TypeError("Expected a boolean for geometry");

    const file = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    const settings = { geometry, ...extra };

    if (file.length <= (dwg ? limit : 16 * 1024 * 1024)) {
      const symbol = dwg ? "tsdraft_import_dwg" : "tsdraft_import_dxf";

      const json =
        Object.keys(extra).length === 0
          ? readSnapshot(call, symbol, file, geometry)
          : readOptionsSnapshot(call, symbol, file, settings);

      if (json) return json;
    }

    const read = dwg ? engine.readDWG : engine.readDXF;

    return JSON.stringify(await read(file, settings));
  }

  return {
    checkDrawingReadJSON(text) {
      if (!isString(text)) throw new TypeError("Expected a read as JSON text");

      if (text.length <= limit && text.isWellFormed()) {
        const data = encoder.encode(text);

        const result =
          data.length <= limit && requestBytes(call, "tsdraft_check_read", data, 8192, limit);

        if (result) {
          const reports = JSON.parse(decoder.decode(result));

          // A displayed key can end halfway through a UTF-16 surrogate pair.
          // Let the JS formatter produce the exact string in that case.
          if (!reports.some((problem) => problem.includes("\ufffd"))) return reports;
        }
      }

      return engine.checkDrawingRead(JSON.parse(text));
    },
    readDXFJSON(input, options = {}) {
      return snapshot(input, options, false);
    },
    readDWGJSON(input, options = {}) {
      return snapshot(input, options, true);
    },
  };
}

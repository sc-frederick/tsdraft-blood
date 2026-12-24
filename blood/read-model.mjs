// A read snapshot returns the serialized DrawingRead. The object API also
// has to preserve undefined handles, dictionary prototypes and shared values.
import { requestBytes } from "./response.mjs";
import { plainBytes } from "./dwg-snapshot.mjs";
import { dxfSettings, settingsText } from "./dxf-settings.mjs";
import { isBoolean, isString } from "../src/guards.ts";
import { ReadError } from "../src/read/groups.ts";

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

export function readOptionsSnapshot(call, symbol, input, options) {
  if (input.byteLength > limit) return;
  const settings = plainBytes(options);

  if (!settings) return;
  const data = new Uint8Array(4 + settings.length + input.byteLength);
  new DataView(data.buffer).setUint32(0, settings.length, true);
  data.set(settings, 4);
  data.set(input, 4 + settings.length);

  const geometry =
    options != null && Object.getOwnPropertyDescriptor(options, "geometry")?.value === true;

  const capacity = initialSize(symbol, input.byteLength, 3, geometry);
  const bytes = requestBytes(call, symbol + "_with", data, capacity, limit);

  if (bytes) return decoder.decode(bytes);
}

// The longest string V8 makes, which Blood's own bound on a read is below.
const longest = 2 ** 29 - 24;

// The read of a DXF as JSON, which throws what Blood says of a file no read
// takes. A stream says where its header ended, and what it first gave of a
// piece it has written over since.
export function dxfSnapshot(call, file, settings, { decoded, stream, first, header } = {}) {
  const symbol = "tsdraft_import_dxf";
  const plain = !decoded && !stream && Object.keys(settings).every((key) => key === "geometry");
  const factor = settings.geometry || !plain ? 3 : 2;
  const capacity = Math.min(limit, 8192 + file.length * factor);
  let bytes;

  if (plain) {
    bytes = requestBytes(
      call,
      symbol + (settings.geometry ? "_geometry" : ""),
      file,
      capacity,
      longest,
    );
  } else {
    const held = first?.length ?? 0;

    const text = encoder.encode(
      settingsText({
        ...settings,
        ...(header && { header: String(header) }),
        ...(held && { given: String(held) }),
      }),
    );

    const data = new Uint8Array(4 + text.length + held + file.length);
    // Bit 31 marks a string encoded as UTF-8. The same bytes supplied as a
    // file use the header's code page.
    new DataView(data.buffer).setUint32(0, text.length + (decoded ? 0x80000000 : 0), true);
    data.set(text, 4);

    if (held) data.set(first, 4 + text.length);
    data.set(file, 4 + text.length + held);
    bytes = requestBytes(call, symbol + "_with", data, capacity, longest);
  }

  if (!bytes) return;

  // No JSON starts with the mark of a refusal.
  if (bytes[0] === 33) throw new ReadError(decoder.decode(bytes.subarray(1)));

  return decoder.decode(bytes);
}

export function readAPI(call, engine) {
  async function snapshot(input, options, dwg) {
    if (!(input instanceof Uint8Array)) throw new TypeError("Expected drawing file bytes");

    const { geometry = false, ...extra } = options;

    if (!isBoolean(geometry)) throw new TypeError("Expected a boolean for geometry");

    const file = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    const settings = { geometry, ...extra };

    if (!dwg) {
      const json = dxfSnapshot(call, file, dxfSettings(settings));

      if (json) return json;
    } else if (file.length <= limit) {
      const symbol = "tsdraft_import_dwg";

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

// A standalone read returns a serializable snapshot. It deliberately has
// a separate contract from readDXF(), which also preserves undefined handles,
// dictionary prototypes, stream errors, filters and partial reads.
import { requestBytes } from "./response.mjs";
import { isBoolean } from "../src/guards.ts";

const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 64 * 1024 * 1024;

export function readSnapshot(call, symbol, input, geometry) {
  const capacity = Math.min(limit, 8192 + input.byteLength * (geometry ? 3 : 2));
  const bytes = requestBytes(call, symbol + (geometry ? "_geometry" : ""), input, capacity, limit);

  if (bytes) return decoder.decode(bytes);
}

export function readAPI(call, engine) {
  async function snapshot(input, geometry, dwg) {
    if (!(input instanceof Uint8Array)) throw new TypeError("Expected drawing file bytes");

    if (!isBoolean(geometry)) throw new TypeError("Expected a boolean for geometry");
    const file = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);

    if (file.length <= (dwg ? limit : 16 * 1024 * 1024)) {
      const json = readSnapshot(
        call,
        dwg ? "tsdraft_import_dwg" : "tsdraft_import_dxf",
        file,
        geometry,
      );

      if (json) return json;
    }

    const read = dwg ? engine.readDWG : engine.readDXF;

    return JSON.stringify(await read(file, { geometry }));
  }

  return {
    readDXFJSON(input, { geometry = false } = {}) {
      return snapshot(input, geometry, false);
    },
    readDWGJSON(input, { geometry = false } = {}) {
      return snapshot(input, geometry, true);
    },
  };
}

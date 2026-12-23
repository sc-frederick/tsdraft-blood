// A standalone read returns a serializable snapshot. It deliberately has
// a separate contract from readDXF(), which also preserves undefined handles,
// dictionary prototypes, stream errors, filters and partial reads.
import { isBoolean } from "../src/guards.ts";

const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 64 * 1024 * 1024;

export function readSnapshot(call, symbol, input, geometry) {
  const capacity = Math.min(limit, 8192 + input.byteLength * (geometry ? 3 : 2));
  let bytes = call(symbol + (geometry ? "_geometry" : ""), input, capacity, true);

  if (bytes?.length === 4) {
    const required = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);

    if (required <= capacity || required > limit) return;
    bytes = call(symbol + (geometry ? "_geometry" : ""), input, required, true);

    if (bytes?.length !== required) return;
  }

  if (bytes) return decoder.decode(bytes);
}

export function readAPI(call, engine) {
  return {
    async readDXFJSON(input, { geometry = false } = {}) {
      if (!(input instanceof Uint8Array)) throw new TypeError("Expected DXF file bytes");

      if (!isBoolean(geometry)) throw new TypeError("Expected a boolean for geometry");
      const file = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);

      if (file.length <= 16 * 1024 * 1024) {
        const json = readSnapshot(call, "tsdraft_import_dxf", file, geometry);

        if (json) return json;
      }

      return JSON.stringify(await engine.readDXF(file, { geometry }));
    },
  };
}

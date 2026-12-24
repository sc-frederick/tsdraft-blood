import { using } from "../src/engine.ts";
import { readDWGBytes, whole } from "../src/read/dwg/reader.ts";
import { recordReader } from "./object-read.mjs";
import { containerReader } from "./read-container.mjs";

const decoder = new TextDecoder();

/** The parts of src/engine.ts that Blood does of a DWG being read. */
export function readParts(call) {
  return {
    ...recordReader(call),
    sha256: (bytes) => decoder.decode(call("tsdraft_sha256", bytes, 64)),
    container: containerReader(call),
  };
}

/** The read of a DWG by src/, with those parts done in Blood. */
export function dwgReader(parts) {
  return async function readDWGDocument(input, options) {
    const file = input instanceof Uint8Array ? input : await whole(input);

    return using(parts, () => readDWGBytes(file, options));
  };
}

import { requestBytes } from "./response.mjs";
import { settingsText } from "./dxf-settings.mjs";
import { ReadError } from "../src/read/groups.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 64 * 1024 * 1024;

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

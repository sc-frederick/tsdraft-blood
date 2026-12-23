import { READ_LIMITS, readDXFWithin } from "../src/read/dxf.ts";
import { badCode, missingValue, tooLong } from "../src/read/groups.ts";

const kinds = ["value", "section", "end", "mleader", "record", "binary", "xdata"];

// A read has separate scanners for header discovery and decoded text. Keep
// only the unfinished pair. A piece without LF extends one line without
// repeatedly sending an ever longer prefix across the boundary.
function scanner(call, group, header, limit) {
  const decoder = new TextDecoder("utf-16le", { ignoreBOM: true });
  let carry = "";
  let tail = 0;
  let lines = 0;
  let ended = false;

  function batch(piece) {
    if (!piece.includes("\n")) {
      const line = lines + (carry.length === tail ? 1 : 2);
      tail += piece.length;

      if (tail > limit) tooLong(line);
      carry += piece;

      return;
    }

    const text = carry + piece;
    const input = new Uint8Array(8 + 2 * text.length);
    const data = new DataView(input.buffer);
    data.setUint32(0, Number(header), true);
    data.setUint32(4, limit, true);

    for (let i = 0; i < text.length; i++) data.setUint16(8 + 2 * i, text.charCodeAt(i), true);

    // Carry has at most one LF. Each complete pair needs two, even
    // an invalid pair skipped while looking for the code page.
    const capacity = 12 * (1 + Math.ceil(piece.length / 2));
    const bytes = call("tsdraft_dxf_read", input, capacity);
    const out = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    for (let i = 12; i < bytes.length; i += 12) {
      lines += 2;
      const tag = out.getUint32(i, true);

      if (tag === 0) continue;
      const start = out.getUint32(i + 4, true);
      const end = out.getUint32(i + 8, true);

      // V8 copies substrings shorter than 13 units. Give longer values
      // their own storage too, so one kept name cannot pin the whole batch.
      const value =
        end - start < 13
          ? text.slice(start, end)
          : decoder.decode(input.subarray(8 + 2 * start, 8 + 2 * end));

      group((tag & 0xffffff) - 1000000, value, kinds[tag >>> 24]);
    }

    // A record budget can fail before the bad pair in this same batch.
    const status = out.getUint32(8, true);

    if (status === 2) badCode(lines + 1);

    if (status === 3 || status === 4) tooLong(lines + status - 2);
    ended = status === 1;
    carry = ended ? "" : text.slice(out.getUint32(0, true));
    tail = out.getUint32(4, true);
  }

  return {
    push(text) {
      if (!ended) batch(text);

      return ended;
    },
    end() {
      if (tail) batch("\n");

      if (!header && carry.trim() !== "") missingValue(carry);
    },
  };
}

export function readDXF(input, options = {}, call) {
  return readDXFWithin(input, options, READ_LIMITS, (group, header, limit) =>
    scanner(call, group, header, limit),
  );
}

// Edits a DXF with src/edit. Blood hashes the file and finds its records, most of the work of an edit.
import { dxfEditor } from "../src/edit/checks.ts";
import { editDXF } from "../src/edit/dxf.ts";
import { EditError } from "../src/edit/model.ts";
import { using } from "../src/engine.ts";
import { requestBytes } from "./response.mjs";

// The largest file Blood reads, DX_INPUT_LIMIT.
const largest = 1024 * 1024 * 1024;
const decoder = new TextDecoder();

// Two words, the low one first, as the hexadecimal digits of one number.
function hex(low, high) {
  const digits = low.toString(16).toUpperCase();

  return high === 0 ? digits : high.toString(16).toUpperCase() + digits.padStart(8, "0");
}

// The reply of dxf-document.blood as the DxfDocument of src/read/document.ts.
function documentOf(bytes, reply) {
  const words = new Uint32Array(reply.buffer, reply.byteOffset, 5);
  const [count, links, variables, names, capped] = words;
  let at = reply.byteOffset + words.byteLength;

  function list(length) {
    const out = new Uint32Array(reply.buffer, at, length);
    at += out.byteLength;

    return out;
  }

  const starts = list(count);
  const kinds = list(count);
  const has = list(count);
  const first = list(count);
  const handles = list(2 * count);
  const owners = list(2 * count);
  const codes = list(links);
  const references = list(2 * links);
  const spans = list(2 * variables);
  const text = reply.subarray(at - reply.byteOffset);
  const labels = decoder.decode(text.subarray(names)).split("\n");

  return {
    bytes: bytes.length,
    count,
    starts: Float64Array.from(starts),
    kinds: Uint16Array.from(kinds),
    sections: Uint16Array.from(kinds, (kind) => kind >>> 16),
    names: decoder.decode(text.subarray(0, names)).split("\n").slice(0, -1),
    capped: capped === 1,
    length: (i) => (i + 1 < count ? starts[i + 1] : bytes.length) - starts[i],
    handle: (i) => (has[i] & 1 ? hex(handles[2 * i], handles[2 * i + 1]) : undefined),
    owner: (i) => (has[i] & 2 ? hex(owners[2 * i], owners[2 * i + 1]) : undefined),
    references(i) {
      const out = [];

      for (let k = first[i]; k < (i + 1 < count ? first[i + 1] : links); k++)
        out.push({ code: codes[k], handle: hex(references[2 * k], references[2 * k + 1]) });

      return out;
    },
    header: () =>
      Array.from({ length: variables }, (_, i) => ({
        name: labels[i],
        start: spans[2 * i],
        length: spans[2 * i + 1],
      })),
  };
}

/** The parts of src/engine.ts that Blood does of a DXF. */
export function dxfParts(call) {
  function sized(bytes) {
    if (bytes.length > largest) throw new EditError(`The DXF is larger than ${largest} bytes`);

    return bytes;
  }

  return {
    sha256: (bytes) => decoder.decode(call("tsdraft_sha256", sized(bytes), 64)),
    dxfDocument(bytes) {
      const capacity = 1024 + (sized(bytes).length >> 1);

      return documentOf(bytes, requestBytes(call, "tsdraft_dxf_document", bytes, capacity));
    },
  };
}

/** The edits of a DXF by src/, with those parts done in Blood. */
export function dxfEdits(call) {
  const parts = dxfParts(call);

  const inBlood =
    (method) =>
    (...given) =>
      using(parts, () => method(...given));

  return {
    dxfEditor: Object.fromEntries(
      Object.entries(dxfEditor).map(([name, method]) => [name, inBlood(method)]),
    ),
    editDXF: inBlood(editDXF),
  };
}

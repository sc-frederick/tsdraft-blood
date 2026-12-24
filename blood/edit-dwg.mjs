import { using } from "../src/engine.ts";
import { readDWGBytes, whole } from "../src/read/dwg/reader.ts";
import { DEFAULT_PAGE_SIZE } from "../src/write/dwg/container.ts";
import { editDWG } from "../src/write/dwg/edit.ts";
import { editor } from "../src/write/dwg/editor.ts";
import { recordReader } from "./object-read.mjs";
import { containerReader } from "./read-container.mjs";
import { editHandles } from "./sections.mjs";

const decoder = new TextDecoder();

function compressQuickly(call, page) {
  if (!(page instanceof Uint8Array) || page.length < 4 || page.length > DEFAULT_PAGE_SIZE) {
    throw new RangeError("Expected a DWG data page of 4 to 29,696 bytes");
  }

  // A greedy match can cost more than a literal run. The largest page
  // and its worst-case output fit together in the 64 KiB scratch buffer.
  return call("tsdraft_quick", page, 33842);
}

/** The parts of src/engine.ts that Blood does of a DWG. */
export function dwgParts(call) {
  return {
    ...recordReader(call),
    sha256: (bytes) => decoder.decode(call("tsdraft_sha256", bytes, 64)),
    container: containerReader(call),
    handles: (entries) => editHandles(entries, call),
    compress: (page) =>
      page.length >= 4 && page.length <= DEFAULT_PAGE_SIZE
        ? compressQuickly(call, page)
        : undefined,
  };
}

/** The reads and edits of a DWG by src/, with those parts done in Blood. */
export function dwgFiles(call) {
  const parts = dwgParts(call);

  // The editor holds the document of each array it is given. A view of Blood's own for each keeps
  // them apart from those the TypeScript editor holds, which a check may compare them with.
  const views = new WeakMap();

  function view(bytes) {
    if (!views.has(bytes)) views.set(bytes, bytes.subarray());

    return views.get(bytes);
  }

  const inBlood =
    (method) =>
    (...given) =>
      using(parts, () =>
        method(...given.map((value) => (value instanceof Uint8Array ? view(value) : value))),
      );

  return {
    compressQuickly: (page) => compressQuickly(call, page),
    dwgEditor: Object.fromEntries(
      Object.entries(editor).map(([name, method]) => [name, inBlood(method)]),
    ),
    editDWG: inBlood(editDWG),
    async readDWGDocument(input, options) {
      const file = input instanceof Uint8Array ? input : await whole(input);

      return using(parts, () => readDWGBytes(file, options));
    },
  };
}

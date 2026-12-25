import { using } from "../src/engine.ts";
import { DEFAULT_PAGE_SIZE } from "../src/write/dwg/container.ts";
import { editDWG } from "../src/write/dwg/edit.ts";
import { editor } from "../src/write/dwg/editor.ts";
import { dwgReader, readParts } from "./read-dwg.mjs";
import { editHandles } from "./sections.mjs";

/** The parts of src/engine.ts that Blood does of a DWG. */
export function dwgParts(call) {
  return {
    ...readParts(call),
    handles: (entries) => editHandles(entries, call),
    // A greedy match can cost more than a literal run. The largest page
    // and its worst-case output fit together in the 64 KiB scratch buffer.
    compress: (page) =>
      page.length >= 4 && page.length <= DEFAULT_PAGE_SIZE
        ? call("tsdraft_quick", page, 33842)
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
    dwgEditor: Object.fromEntries(
      Object.entries(editor).map(([name, method]) => [name, inBlood(method)]),
    ),
    editDWG: inBlood(editDWG),
    readDWGDocument: dwgReader(parts),
  };
}

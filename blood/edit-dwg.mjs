import { readDWGBytes } from "../src/read/dwg/reader.ts";
import { DEFAULT_PAGE_SIZE } from "../src/write/dwg/container.ts";
import { editWith } from "../src/write/dwg/edit.ts";
import { editorWith } from "../src/write/dwg/editor.ts";
import { compressQuickly as reference } from "../src/write/dwg/lz77.ts";
import { encodeObjectMap } from "../src/write/dwg/sections.ts";
import { editHandles } from "./sections.mjs";

export function dwgEdits(call, decodePage, reader, decodeContainer) {
  function compressQuickly(page) {
    if (!(page instanceof Uint8Array) || page.length < 4 || page.length > DEFAULT_PAGE_SIZE) {
      throw new RangeError("Expected a DWG data page of 4 to 29,696 bytes");
    }

    // A greedy match can cost more than a literal run. The largest page
    // and its worst-case output fit together in the 64 KiB scratch buffer.
    return call("tsdraft_quick", page, 33842);
  }

  const codec = {
    read(bytes, options, limits) {
      return readDWGBytes(bytes, options, limits, decodePage, reader, decodeContainer);
    },
    handles(entries) {
      return editHandles(entries, call) ?? encodeObjectMap(entries);
    },
    compress(page) {
      return page.length >= 4 && page.length <= DEFAULT_PAGE_SIZE
        ? compressQuickly(page)
        : reference(page);
    },
  };

  return {
    compressQuickly,
    dwgEditor: editorWith(codec),
    editDWG(bytes, edit, read) {
      return editWith(bytes, edit, read, codec);
    },
  };
}

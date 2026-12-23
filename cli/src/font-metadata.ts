/**
 * The family name a TrueType file gives itself: name 1 of its `name` table, in the Windows
 * encoding. Undefined for a file that is not a TrueType font or has no such name.
 */
export function familyName(bytes: Uint8Array): string | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  try {
    const tables = view.getUint16(4);

    for (let i = 0; i < tables; i++) {
      const entry = 12 + i * 16;
      const tag = String.fromCharCode(...bytes.subarray(entry, entry + 4));

      if (tag !== "name") continue;
      const table = view.getUint32(entry + 8);
      const strings = table + view.getUint16(table + 4);
      // The family in United States English, language 0x409, or failing that the first.
      let family: string | undefined;

      for (let n = 0; n < view.getUint16(table + 2); n++) {
        const record = table + 6 + n * 12;

        // Platform 3 is Windows, whose strings are UTF-16, and name 1 is the family.
        if (view.getUint16(record) !== 3 || view.getUint16(record + 6) !== 1) continue;
        const english = view.getUint16(record + 4) === 0x409;

        if (family !== undefined && !english) continue;
        const [length, offset] = [view.getUint16(record + 8), view.getUint16(record + 10)];
        family = "";

        for (let at = 0; at + 1 < length; at += 2) {
          family += String.fromCharCode(view.getUint16(strings + offset + at));
        }

        if (english) break;
      }

      return family;
    }
  } catch {
    // The file is shorter than its tables say.
  }

  return undefined;
}

/** Where each table of a TrueType file starts, by its tag. */
function tablesOf(bytes: Uint8Array, view: DataView): Map<string, number> {
  const tables = new Map<string, number>();

  for (let i = 0; i < view.getUint16(4); i++) {
    const entry = 12 + i * 16;
    tables.set(String.fromCharCode(...bytes.subarray(entry, entry + 4)), view.getUint32(entry + 8));
  }

  return tables;
}

/**
 * The height of a capital that a TrueType file states, as a share of the font's size: the cap
 * height of its `OS/2` table over the units of its em. Undefined for a file that states none.
 */
export function capHeight(bytes: Uint8Array): number | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  try {
    const tables = tablesOf(bytes, view);
    const [head, os2] = [tables.get("head"), tables.get("OS/2")];

    // The table has a cap height from its version 2 on.
    if (head === undefined || os2 === undefined || view.getUint16(os2) < 2) return undefined;
    const share = view.getInt16(os2 + 88) / view.getUint16(head + 18);

    return share > 0 && Number.isFinite(share) ? share : undefined;
  } catch {
    // The file is shorter than its tables say.
    return undefined;
  }
}

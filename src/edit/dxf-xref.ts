// The record a DXF holds an xref's path in, its BLOCK, as the writer changes it and the
// before-and-after check holds the copy to: the value of its one group 1, and no other byte.
import { dxfOnce } from "../format.ts";
import { isString } from "../guards.ts";
import { DxfDocumentReader, type DxfDocument } from "../read/document.ts";
import { unescaped } from "../read/groups.ts";
import type { ReadXref } from "../read/model.ts";
import { groupsOf, spliced, type HeldGroup, type Splice } from "./dxf-groups.ts";
import { canonicalHandle } from "./model.ts";
import { xrefPathsMessage } from "./xref.ts";

/** What finds an xref's BLOCK needs of a DXF's records. */
export interface XrefRecords {
  readonly bytes: Uint8Array;
  readonly doc: DxfDocument;
  kind(i: number): string;
  section(i: number): string;
  groups(i: number): readonly HeldGroup[];
}

/**
 * What finds each xref's BLOCK: the BLOCKs of the BLOCKS section its block record owns that have
 * its name, read as the reader reads it. The BLOCKs are listed by their owner once.
 */
export function xrefBlockFinder(r: XrefRecords): (x: ReadXref) => number[] {
  let byOwner: Map<string, number[]> | undefined;
  // The reader decodes the whole file at once, so a value's leading U+FEFF is a character of it.
  const utf8 = new TextDecoder("utf-8", { ignoreBOM: true });

  return (x) => {
    if (x.handle === undefined) return [];

    if (byOwner === undefined) {
      byOwner = new Map();

      for (let i = 0; i < r.doc.count; i++) {
        const o = r.kind(i) === "BLOCK" && r.section(i) === "BLOCKS" ? r.doc.owner(i) : undefined;

        if (o === undefined) continue;
        const list = byOwner.get(canonicalHandle(o));

        if (list) list.push(i);
        else byOwner.set(canonicalHandle(o), [i]);
      }
    }

    // The reader keeps a handle's value as the file spells it; the records are keyed by its digits.
    return (byOwner.get(canonicalHandle(x.handle.trim())) ?? []).filter((i) => {
      const groups = r.groups(i);
      const g = groups.find((n) => n.code === 2) ?? groups.find((n) => n.code === 3);

      return (
        g !== undefined &&
        unescaped(utf8.decode(r.bytes.subarray(g.valueStart, g.valueEnd))) === x.name
      );
    });
  };
}

/**
 * The splice that gives the xref's BLOCK the path `path`, or a message for a BLOCK that holds no
 * path or more than one.
 */
export function xrefPathSplice(
  groups: readonly HeldGroup[],
  name: string,
  path: string,
): Splice | string {
  const held = groups.filter((g) => g.code === 1);

  if (held.length === 0) return `The BLOCK of the xref ${JSON.stringify(name)} holds no path`;

  if (held.length > 1) return xrefPathsMessage(name, held.length);

  return { from: held[0]!.valueStart, to: held[0]!.valueEnd, text: dxfOnce(path) };
}

/**
 * The source with each xref's path made the edit's, as the writer splices it, and no other byte
 * changed: or undefined where one of the xrefs has no single BLOCK with a single path.
 */
export function xrefPathsSpliced(
  bytes: Uint8Array,
  paths: ReadonlyMap<ReadXref, string>,
): Uint8Array | undefined {
  const reader = new DxfDocumentReader();
  reader.push(bytes);
  const doc = reader.end();

  const groups = (i: number): readonly HeldGroup[] => {
    const start = doc.starts[i]!;

    return groupsOf(bytes, start, start + doc.length(i)) ?? [];
  };

  const find = xrefBlockFinder({
    bytes,
    doc,
    kind: (i) => doc.names[doc.kinds[i]!] ?? "",
    section: (i) => doc.names[doc.sections[i]!] ?? "",
    groups,
  });

  const splices: Splice[] = [];

  for (const [x, path] of paths) {
    if (x.path === path) continue;
    const found = find(x);
    const splice = found.length === 1 ? xrefPathSplice(groups(found[0]!), x.name, path) : "";

    if (isString(splice)) return undefined;
    splices.push(splice);
  }

  try {
    return spliced(bytes, 0, bytes.length, splices);
  } catch {
    return undefined;
  }
}

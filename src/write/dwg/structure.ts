// The structure check of a DWG, as the leading CAD app's AUDIT would find a fault: the container's
// checksums, every record's frame and CRC, every handle once and below `HANDSEED`, every reference
// naming a record, every block record listing what it owns and every insert of it, and every
// layer with its plot style. A defect is named by handles, never by offsets, so the defects of a
// file and of its edited copy compare.
import type { StructureDefect, StructureReport } from "../../edit/structure.ts";
import { isEntityType, RECORD, type DwgDocument } from "../../read/dwg/document.ts";
import { decodeBudgetOf, readDWGBytes } from "../../read/dwg/reader.ts";
import { target, targets } from "../../read/dwg/entities.ts";
import { handleOf, hexOf } from "../../read/dwg/handles.ts";
import { Malformed } from "../../read/dwg/bits.ts";
import { decodeObject, readRawObject } from "../../read/dwg/objects.ts";
import { readClasses, readHeader } from "../../read/dwg/sections.ts";
import { fieldOf } from "../../read/dwg/schema.ts";
import { TYPE } from "../../read/dwg/object-schemas.ts";
import { EXTRA_TYPE } from "../../read/dwg/schemas.ts";

/** The most defects a check lists; past them it counts. */
export const MOST_DEFECTS = 10_000;

/** The types of the entities a block record lists by other fields than its owned entities. */
const BLOCK_ENDS: ReadonlySet<number> = new Set([EXTRA_TYPE.BLOCK, EXTRA_TYPE.ENDBLK]);

/** An insert, and one in rows and columns, type 8 (spec 20.4.15). */
const INSERTS: ReadonlySet<number> = new Set([TYPE.INSERT, 8]);

class Defects {
  readonly list: StructureDefect[] = [];
  readonly seen = new Set<string>();
  count = 0;
  add(rule: string, detail: string): void {
    const key = `${rule}\n${detail}`;

    if (this.seen.has(key)) return;
    this.count++;

    if (this.list.length < MOST_DEFECTS) {
      this.seen.add(key);
      this.list.push({ rule, detail });
    }
  }
}

/** True for a reference held in data that names an object only as data, and need not resolve. */
const asData = (doc: DwgDocument, k: number): boolean => {
  const group = doc.refGroups[k]!;

  return (group >= 320 && group <= 329) || group === 1005;
};

/** The structure check of a DWG's bytes. Never throws: a file that does not read is one defect. */
export function dwgStructure(bytes: Uint8Array): StructureReport {
  try {
    return documentStructure(readDWGBytes(bytes).document);
  } catch (error) {
    return {
      defects: [
        {
          rule: "unreadable",
          detail: `the file does not read: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
      count: 1,
    };
  }
}

/**
 * The structure check of a DWG's document. Throws tsdraft's `ReadError` when decoding its records
 * builds more than a read of the file may.
 */
export function documentStructure(doc: DwgDocument): StructureReport {
  const defects = new Defects();
  const c = doc.container;
  const budget = decodeBudgetOf(doc.file.length);

  if (!c.headerCrcOk) defects.add("container", "the file header's CRC does not match");

  if (!c.pageMapPage.checksumOk) defects.add("container", "the page map's checksum does not match");

  if (!c.sectionMapPage.checksumOk)
    defects.add("container", "the section map's checksum does not match");

  for (const s of c.sections) {
    if (s.problem !== undefined && s.encrypted !== 2)
      defects.add("container", `the section ${s.name} does not read`);

    if (s.pages.some((p) => !p.headerChecksumOk || !p.dataChecksumOk))
      defects.add(
        "container",
        `a page of the section ${s.name} has a checksum that does not match`,
      );
  }

  if (doc.mapCrcBad > 0)
    defects.add("object-map", "a part of the object map has a CRC that does not match");

  // Records.
  for (let i = 0; i < doc.count; i++) {
    const at = hexOf(doc.handles[i]!);
    const flags = doc.flags[i]!;

    if (flags & RECORD.replaced) defects.add("handle-twice", `the object map names ${at} twice`);

    if (flags & RECORD.broken) defects.add("record-broken", `the record of ${at} does not read`);
    else if (flags & RECORD.anything)
      defects.add("record-references", `the references of ${at} do not read`);

    if (flags & RECORD.crc) defects.add("record-crc", `the record of ${at}'s CRC does not match`);

    if (flags & RECORD.otherHandle)
      defects.add("record-handle", `the record the map gives ${at} holds another handle`);
  }

  // The handle seed.
  const header = c.sections.find((s) => s.name === "AcDb:Header");
  let seed: bigint | undefined;
  // A layer names a plot style where the file names its dictionary of plot style names. A file
  // that names none, as `toDWG` writes one, holds layers that name none, which the leading CAD app
  // accepts.
  let plotStyles = true;

  try {
    if (header && header.problem === undefined) {
      const vars = readHeader(header.data, doc.format, budget).vars;
      const h = fieldOf.handle(vars, "HANDSEED");

      if (h) seed = handleOf(h.value);
      plotStyles = (fieldOf.handle(vars, "plotStyleDictionary")?.value ?? 0) !== 0;
    }
  } catch (e) {
    if (!(e instanceof Malformed)) throw e;
    // The header that does not read is named below.
  }

  if (seed === undefined) defects.add("handle-seed", "the header's HANDSEED does not read");
  else
    for (const [key] of doc.byHandle)
      if (handleOf(key) >= seed)
        defects.add(
          "handle-past-seed",
          `the handle ${hexOf(key)} is not below HANDSEED ${seed.toString(16).toUpperCase()}`,
        );

  // References.
  for (let i = 0; i < doc.count; i++) {
    if (doc.flags[i]! & RECORD.replaced) continue;

    for (let k = doc.refStarts[i]!; k < doc.refStarts[i + 1]!; k++) {
      const to = doc.refHandles[k]!;

      if (!doc.byHandle.has(to) && !asData(doc, k))
        defects.add(
          "reference",
          `${hexOf(doc.handles[i]!)} refers to ${hexOf(to)} by code ${doc.refCodes[k]!}, which no record holds`,
        );
    }
  }

  for (const to of doc.headerRefs)
    if (!doc.byHandle.has(to))
      defects.add("reference", `the header refers to ${hexOf(to)}, which no record holds`);

  // What each block record lists, and each layer's plot style.
  const decoded = (i: number) => {
    const raw = readRawObject(
      doc.objects,
      { handle: doc.handles[i]!, offset: doc.offsets[i]! },
      doc.format,
    );

    const d = decodeObject(raw, doc.classNames, undefined, true, budget);

    return d.problem === undefined ? d.rec : undefined;
  };

  const owned = new Map<number, Set<number>>();
  const insertLists = new Map<number, Set<number>>();
  const insertsOf = new Map<number, Set<number>>();

  for (let i = 0; i < doc.count; i++) {
    const flags = doc.flags[i]!;

    if (flags & (RECORD.replaced | RECORD.broken)) continue;
    const type = doc.types[i]!;
    const own = doc.handles[i]!;

    if (type === TYPE.BLOCK_HEADER) {
      const rec = decoded(i);

      if (!rec) continue;

      if (rec["isXref"] !== 1) owned.set(own, new Set(targets(rec, "ownedEntities", own)));
      insertLists.set(own, new Set(targets(rec, "inserts", own)));
    } else if (type === TYPE.LAYER) {
      const rec = decoded(i);

      if (plotStyles && rec && target(rec, "plotStyle", own) === undefined)
        defects.add("layer-plot-style", `the layer ${hexOf(own)} names no plot style`);
    } else if (INSERTS.has(type)) {
      const rec = decoded(i);
      const block = rec && target(rec, "block", own);

      if (block !== undefined) {
        const list = insertsOf.get(block) ?? new Set<number>();
        list.add(own);
        insertsOf.set(block, list);
      }
    }
  }

  // A block record owns its extension dictionary too, which is an object and not one of its
  // entities.
  const entityClasses = new Set<number>();
  const classes = c.sections.find((s) => s.name === "AcDb:Classes");

  try {
    if (classes && classes.problem === undefined)
      for (const k of readClasses(classes.data, doc.format, budget).classes)
        if (k["itemClassId"] === 0x1f2) entityClasses.add(fieldOf.number(k, "classNumber")!);
  } catch (e) {
    if (!(e instanceof Malformed)) throw e;
    defects.add("classes", "the class list does not read");
  }

  const isEntity = (type: number): boolean =>
    type >= 500 ? entityClasses.has(type) : isEntityType(type);

  for (let i = 0; i < doc.count; i++) {
    if (doc.flags[i]! & (RECORD.replaced | RECORD.broken)) continue;
    const owner = doc.owners[i]!;
    const list = owned.get(owner);

    if (list === undefined || BLOCK_ENDS.has(doc.types[i]!) || !isEntity(doc.types[i]!)) continue;

    if (!list.has(doc.handles[i]!))
      defects.add(
        "owner-list",
        `the block record ${hexOf(owner)} does not list ${hexOf(doc.handles[i]!)}, which it owns`,
      );
  }

  for (const [block, list] of owned)
    for (const h of list) {
      const i = doc.byHandle.get(h);

      if (i !== undefined && doc.owners[i] !== block)
        defects.add(
          "owner-list",
          `the block record ${hexOf(block)} lists ${hexOf(h)}, which another owns`,
        );
    }

  for (const [block, list] of insertLists) {
    for (const insert of insertsOf.get(block) ?? [])
      if (!list.has(insert))
        defects.add(
          "insert-list",
          `the block record ${hexOf(block)} does not list its insert ${hexOf(insert)}`,
        );

    // A table draws its picture's block, and the block's list names it with the inserts.
    for (const h of list) {
      const i = doc.byHandle.get(h);

      if (
        i !== undefined &&
        doc.classNames.get(doc.types[i]!) !== "ACAD_TABLE" &&
        !insertsOf.get(block)?.has(h)
      )
        defects.add(
          "insert-list",
          `the block record ${hexOf(block)} lists ${hexOf(h)}, which does not insert it`,
        );
    }
  }

  return { defects: defects.list, count: defects.count };
}

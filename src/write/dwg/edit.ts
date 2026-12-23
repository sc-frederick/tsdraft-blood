// `editDWG`: the edited copy of a firm's DWG of the 2018 format. Each record the edit does not
// change is copied from the file, `AcDb:AcDbObjects` is laid out afresh in the source's order with
// its object map, and every other section keeps its stored pages, but `AcDb:AppInfo` and
// `AcDb:AppInfoHistory`, which name the program that last saved the file.
import { replacement, writesAdditions, withReplacement } from "../../edit/replaced.ts";
import { canonicalHandle, checkEdit, EditError, MADE_KINDS, type Edit } from "../../edit/model.ts";
import { copies, copyPlan } from "../../edit/copy.ts";
import { editReach, indexRead } from "../../edit/reach.ts";
import { lintEdit } from "../../edit/lint.ts";
import { stretchPlan, transformOf } from "../../edit/stretch.ts";
import type { Applied } from "../../edit/transform.ts";
import type { DrawingRead } from "../../read/model.ts";
import type { Json } from "../../guards.ts";
import { xrefPathsHeld } from "../../edit/xref.ts";
import { addDwg, newSeed, planDwgAdditions, sectionOf, seedSections } from "./edit-add.ts";
import { copyDwg } from "./edit-copy.ts";
import { readHeader } from "../../read/dwg/sections.ts";
import { isHandle } from "../../read/dwg/schema.ts";
import { changes, fieldErasures } from "./edit-change.ts";
import { erasure } from "./edit-erase.ts";
import { checkBlockOf, moves } from "./edit-move.ts";
import { givePoints } from "./edit-points.ts";
import { Records, type Decoded } from "./edit-records.ts";
import { layoutFile, storeSection, type StoredSection } from "./container.ts";
import type { Container } from "../../read/dwg/container.ts";
import { RECORD, type DwgDocument } from "../../read/dwg/document.ts";
import { readDWGBytes } from "../../read/dwg/reader.ts";
import { handleOf } from "../../read/dwg/handles.ts";
import { compressQuickly } from "./lz77.ts";
import { encodeObjectMap } from "./sections.ts";
import { Sha256 } from "./sha256.ts";

/** The one format an edit writes. */
export const EDIT_VERSION = "AC1032";

/** The sections a copy leaves out: they name the program that last saved the file. */
export const LEFT_OUT: ReadonlySet<string> = new Set(["AcDb:AppInfo", "AcDb:AppInfoHistory"]);

/** The sections a copy makes again from its records: every other it keeps as stored. */
export const MADE_AGAIN: ReadonlySet<string> = new Set([
  "AcDb:AcDbObjects",
  "AcDb:Handles",
  "AcDb:ObjFreeSpace",
]);

/** The sections a copy reads or makes again. */
const REBUILT: ReadonlySet<string> = new Set([
  "AcDb:AcDbObjects",
  "AcDb:Handles",
  "AcDb:Header",
  "AcDb:Classes",
  "AcDb:ObjFreeSpace",
]);

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** The edit this version makes: its shape checked, its statements of the kinds it makes. */
export function editToMake(edit: Json | Edit): Edit {
  const problems = checkEdit(edit);

  if (problems.length > 0) throw new EditError(`The edit is malformed: ${problems.join("; ")}`);
  // SAFETY: `checkEdit` found nothing wrong, so the value holds each field of an `Edit`.
  const made = edit as Edit;

  for (let i = 0; i < made.statements.length; i++)
    if (!MADE_KINDS.has(made.statements[i]!.kind))
      throw new EditError(
        `This version of tsdraft makes no ${made.statements[i]!.kind} statement yet`,
        i,
      );

  return made;
}

/** Why no edit takes the file: what the container or a record holds that a copy cannot keep. */
export function refusal(doc: DwgDocument): string | undefined {
  const c = doc.container;

  if (c.version !== EDIT_VERSION)
    return `The file is of the format ${c.version}, and an edit writes only the 2018 format, ${EDIT_VERSION}`;

  if (!c.headerCrcOk) return "The file header's CRC does not match";

  if (!c.pageMapPage.checksumOk || !c.sectionMapPage.checksumOk)
    return "A map page's checksum does not match";

  if (doc.mapCrcBad > 0) return "A part of the object map has a CRC that does not match";

  for (const s of c.sections) {
    // The spec gives 1 for a section that is encrypted and 2 for one that may be. The leading CAD
    // app gives 2 to `AcDb:FileDepList` in a file with xrefs, whose page holds plain data, so a
    // copy keeps its stored pages as it keeps any section's it does not read.
    if (s.encrypted !== 0 && s.encrypted !== 2) return `The section ${s.name} is encrypted`;

    if (s.problem !== undefined && (s.encrypted === 0 || REBUILT.has(s.name)))
      return `The section ${s.name} cannot be read: ${s.problem}`;

    if (s.pages.length !== s.pageCount) return `The section ${s.name} lacks pages its map names`;

    if (s.pages.some((p) => !p.headerChecksumOk || !p.dataChecksumOk))
      return `A page of the section ${s.name} has a checksum that does not match`;
  }

  for (let i = 0; i < doc.count; i++) {
    const flags = doc.flags[i]!;

    if (flags & RECORD.replaced) continue;

    if (flags & RECORD.broken) return "The object map names records that overlap or do not read";

    if (flags & RECORD.crc) return "A record's CRC does not match";

    if (flags & RECORD.otherHandle) return "A record holds another handle than its entry's";
  }

  return undefined;
}

/** A section as the file stores it, its pages kept. */
const kept = (s: Container["sections"][number]): StoredSection => ({
  name: s.name,
  id: s.id,
  size: s.size,
  pageSize: s.maxPageSize,
  compression: s.compressed,
  encrypted: s.encrypted,
  pages: s.pages.map((p) => ({ stored: p.stored, startOffset: p.startOffset })),
});

/** An editor can reuse the same page and handle codecs as a full read and write. */
export interface EditCodec {
  readonly read: typeof readDWGBytes;
  readonly compress: typeof compressQuickly;
  readonly handles: typeof encodeObjectMap;
}

/** A section of new data, stored in pages of the size the file gives it. */
const stored = (
  s: Container["sections"][number],
  data: Uint8Array,
  codec?: EditCodec,
): StoredSection =>
  storeSection(
    {
      name: s.name,
      id: s.id,
      data,
      pageSize: s.maxPageSize,
      compressed: s.compressed === 2,
    },
    codec?.compress ?? compressQuickly,
  );

/** What an edit changes in the copy: the records it leaves out, and those it encodes again. */
export interface CopyChanges {
  /** One for each record left out. */
  readonly erased?: Uint8Array;
  /** Each changed record's bytes, by its place in the document. */
  readonly records?: ReadonlyMap<number, Uint8Array>;
  /** New records, by their keys, written after every record the file holds. */
  readonly added?: readonly { readonly key: number; readonly bytes: Uint8Array }[];
  /** Sections made again, by name, in place of the file's. */
  readonly sections?: ReadonlyMap<string, Uint8Array>;
}

/**
 * The copy of a DWG the edit makes, from its document. Each record that no later entry of the map
 * replaces is copied in the order of its offset, so a gap the file holds between records closes;
 * a record the edit erases is left out, and one it changes takes its place with its new bytes.
 */
export function copyOf(doc: DwgDocument, changes: CopyChanges = {}, codec?: EditCodec): Uint8Array {
  const why = refusal(doc);

  if (why !== undefined) throw new EditError(why);
  const { erased, records, added = [], sections: madeAgain } = changes;

  const bytesOf = (i: number): Uint8Array =>
    records?.get(i) ?? doc.objects.subarray(doc.offsets[i]!, doc.offsets[i]! + doc.lengths[i]!);

  let length = 4;
  const keep: number[] = [];

  for (let i = 0; i < doc.count; i++) {
    if (doc.flags[i]! & RECORD.replaced || erased?.[i]) continue;
    keep.push(i);
    length += bytesOf(i).length;
  }

  for (const a of added) length += a.bytes.length;

  const objects = new Uint8Array(length);
  objects.set(doc.objects.subarray(0, 4));
  const entries: { handle: number | bigint; offset: number }[] = [];
  let at = 4;

  for (const i of keep) {
    const bytes = bytesOf(i);
    objects.set(bytes, at);
    const key = doc.handles[i]!;
    entries.push({ handle: key >= 0 ? key : handleOf(key), offset: at });
    at += bytes.length;
  }

  for (const a of added) {
    objects.set(a.bytes, at);
    entries.push({ handle: a.key >= 0 ? a.key : handleOf(a.key), offset: at });
    at += a.bytes.length;
  }

  entries.sort((a, b) => (BigInt(a.handle) < BigInt(b.handle) ? -1 : 1));
  const map = (codec?.handles ?? encodeObjectMap)(entries);

  const sections = doc.container.sections
    .filter((s) => !LEFT_OUT.has(s.name))
    .map((s, place) => ({ s, place, first: s.pages[0]?.number ?? 0 }))
    .sort((a, b) => a.first - b.first || a.place - b.place)
    .map(({ s }) => {
      if (s.name === "AcDb:AcDbObjects") return stored(s, objects, codec);

      if (s.name === "AcDb:Handles") return stored(s, map, codec);
      const again = madeAgain?.get(s.name);

      if (again !== undefined) return stored(s, again, codec);

      if (s.name === "AcDb:ObjFreeSpace" && s.data.length >= 16) {
        // The number of objects, which a map of a handle twice states with each entry.
        const view = new DataView(s.data.buffer, s.data.byteOffset, s.data.byteLength);

        if (view.getBigUint64(8, true) !== BigInt(entries.length)) {
          const data = s.data.slice();
          new DataView(data.buffer).setBigUint64(8, BigInt(entries.length), true);

          return stored(s, data, codec);
        }
      }

      return kept(s);
    });

  // The file header's own fields are the source's. The leading CAD app refuses a copy of a file
  // that holds AEC or Civil objects with zeros for the four longs at 0x34, as `toDWG` writes them.
  const file = doc.file;
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const long = (at: number): number => view.getUint32(at, true);

  return layoutFile(sections, {
    header: {
      maintenanceVersion: file[0x0b]!,
      byte0C: file[0x0c]!,
      versionCode: file[0x11]!,
      codePage: view.getUint16(0x13, true),
      buildNumbers: [long(0x34), long(0x38), long(0x3c), long(0x40)],
    },
  });
}

/**
 * Checks what an edit is made on: the edit's shape, the bytes' SHA-256 against the edit's and the
 * read's, and the format. Throws an `EditError`.
 */
export function checkMade(bytes: Uint8Array, edit: Edit, read: DrawingRead): Edit {
  const made = editToMake(edit);
  const hash = hex(new Sha256().update(bytes).digest());

  if (hash !== made.sha256)
    throw new EditError(
      `The file's SHA-256 is ${hash}, not the ${made.sha256} the edit was planned on: it changed after the edit was planned`,
    );

  if (read.sha256 !== hash) throw new EditError("The read given is of other bytes than the file's");
  const version = String.fromCharCode(...bytes.subarray(0, 6));

  if (version !== EDIT_VERSION)
    throw new EditError(
      `The file is of the format ${JSON.stringify(version)}, and an edit writes only the 2018 format, ${EDIT_VERSION}`,
    );

  return made;
}

/** What `make` gives, with any error but an `EditError` made one. */
export function asEdit<T>(make: () => T): T {
  try {
    return make();
  } catch (error) {
    if (error instanceof EditError) throw error;
    throw new EditError(
      `The edit could not be made: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * The edited copy of a DWG of the 2018 format. Throws only tsdraft's `EditError`: for bytes whose
 * SHA-256 is not the edit's, for a file an edit refuses, and for a statement it cannot make.
 */
export function editDWG(bytes: Uint8Array, edit: Edit, read: DrawingRead): Uint8Array {
  return editWith(bytes, edit, read);
}

/** Like editDWG, with a per-engine reader and writer. */
export function editWith(
  bytes: Uint8Array,
  edit: Edit,
  read: DrawingRead,
  codec?: EditCodec,
): Uint8Array {
  return asEdit(() => {
    const made = checkMade(bytes, edit, read);
    const decode = codec?.read ?? readDWGBytes;

    return edited(decode(bytes).document, made, read, codec);
  });
}

const VERBS = { erase: "erases", move: "moves", stretch: "stretches" } as const;

/** The variables of the file's header, which the seed and the tables' controls are among. */
function headerVars(records: Records) {
  const data = sectionOf(records.doc, "AcDb:Header");

  if (data === undefined) throw new EditError("The file's header does not read");

  return readHeader(data, records.doc.format, records.budget).vars;
}

/** The file's `HANDSEED`. */
function dwgSeed(records: Records): bigint {
  const seed = headerVars(records)["HANDSEED"];

  if (!isHandle(seed) || seed.value === 0)
    throw new EditError("The file states no HANDSEED, which a copy's handle is counted from");

  return handleOf(seed.value);
}

/** The key of the block table's control object. */
function blockControlOf(records: Records): number | undefined {
  const v = headerVars(records)["blockControl"];

  return isHandle(v) && v.value !== 0 ? v.value : undefined;
}

/**
 * The copy the edit makes of a document: first the refusals `lintEdit` gives, then what only the
 * records tell, then each erasure and each move made.
 */
export function edited(
  doc: DwgDocument,
  edit: Edit,
  read: DrawingRead,
  codec?: EditCodec,
): Uint8Array {
  const adds = writesAdditions(read, edit);

  if (edit.statements.length === 0 && !adds) return copyOf(doc, {}, codec);
  // A later edit of the same name erases the earlier additions it replaces or drops.
  const stated = adds ? withReplacement(edit, replacement(read, edit)) : edit;
  const why = refusal(doc);

  if (why !== undefined) throw new EditError(why);
  const error = lintEdit(edit, read, { format: "dwg" }).find((d) => d.severity === "error");

  if (error !== undefined) throw new EditError(error.message, error.statement);

  if (xrefPathsHeld(read, edit)) return doc.file.slice();
  const records = new Records(doc);
  const index = indexRead(read);
  const reach = editReach(stated, index);
  const plan = stretchPlan(stated, index);

  const recordOf = (handle: string, statement: number): number => {
    const i = records.indexOfHex(handle);

    if (i === undefined)
      throw new EditError(`The file holds no record of the handle ${handle}`, statement);

    return i;
  };

  stated.statements.forEach((s, statement) => {
    if (s.kind !== "erase" && s.kind !== "move" && s.kind !== "stretch") return;
    const verb = VERBS[s.kind];

    for (const h of new Set(s.handles.map(canonicalHandle)))
      if (s.kind !== "stretch" || plan.moved.get(h) === statement)
        checkBlockOf(records, recordOf(h, statement), statement, verb);
  });
  const erasedNamed = new Map<number, number>();

  for (const [h, s] of reach.erased) erasedNamed.set(recordOf(h, s), s);

  // The fields a whole value takes out of its text go as an erasure takes them.
  for (const [i, s] of fieldErasures(records, edit, read)) erasedNamed.set(i, s);

  const transforms = stated.statements.map((s) => transformOf(s, read));

  // What a stretch reaches moves only where it moves the entity whole: an attribute with its
  // insert, a picture's entity with its dimension.
  const rootOf = (h: string): string => {
    const at = index.byHandle.get(h);

    if (at?.kind === "attribute") return at.insert;

    return at?.kind === "picture" ? at.of : h;
  };

  const movedNamed = new Map<number, { statement: number; transform: Applied }>();

  for (const [h, s] of reach.moved) {
    const kind = edit.statements[s]!.kind;

    if (kind === "vertices" || (kind === "stretch" && plan.moved.get(rootOf(h)) !== s)) continue;
    movedNamed.set(recordOf(h, s), { statement: s, transform: transforms[s]! });
  }

  const changed = new Map<number, Decoded>();
  const gone = erasure(records, erasedNamed, changed);
  moves(records, movedNamed, gone, changed);
  givePoints(records, edit, plan, index, gone, changed);
  changes(records, edit, read, changed);

  // The copies first, then the additions, whose handles the read shows before what a copy takes
  // that it does not show, which is numbered after the additions' records.
  const planned = adds ? planDwgAdditions(records, read, edit) : undefined;

  if (planned !== undefined) newSeed(planned.record.handseed);
  let copied: ReturnType<typeof copyDwg> | undefined;

  if (copies(edit)) {
    const plan = copyPlan(read, edit, planned?.file.handseed ?? dwgSeed(records));
    newSeed(plan.next);
    copied = copyDwg(
      records,
      plan,
      planned?.record.handseed ?? plan.next,
      blockControlOf(records),
      changed,
    );
  }

  const added = planned === undefined ? undefined : addDwg(records, planned, edit, changed);
  const bytes = new Map<number, Uint8Array>();

  for (const [i, d] of changed) bytes.set(i, records.encode(i, d.rec, d.pad));

  for (const [i, b] of added?.rewritten ?? []) bytes.set(i, b);
  const seed = copied?.next ?? planned?.record.handseed;
  const sections = new Map(added?.sections ?? []);

  if (seed !== undefined)
    for (const [name, data] of seedSections(doc, seed, records.budget)) sections.set(name, data);

  return copyOf(
    doc,
    {
      erased: gone.erased,
      records: bytes,
      ...(seed !== undefined && {
        added: [...(copied?.records ?? []), ...(added?.records ?? [])],
        sections,
      }),
    },
    codec,
  );
}

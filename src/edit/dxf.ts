// `editDXF`: the edited copy of a firm's DXF. Each record the edit does not change is copied as
// the file holds it, line ends included, so an edit that changes nothing gives the file back.
import { DxfDocumentReader, type DxfDocument } from "../read/document.ts";
import { BINARY } from "../read/groups.ts";
import type { DrawingRead } from "../read/model.ts";
import { sha256 } from "../sha256.ts";
import { recordEdits, type RecordEdits } from "./dxf-records.ts";
import { lintEdit } from "./lint.ts";
import { addedOf, startsOf } from "./added.ts";
import { planRecord } from "./additions.ts";
import { replacement, withReplacement, writesAdditions } from "./replaced.ts";
import {
  type AddedRecords,
  addedRecords,
  addRecord,
  dxfAdditionsFile,
  withHandseed,
  withHandseedIn,
} from "./dxf-additions.ts";
import { EditError, editToMake, type Edit } from "./model.ts";
import { copies, copyPlan } from "./copy.ts";
import { copiedRecords, type CopiedRecords } from "./dxf-copy.ts";
import { xrefPathsHeld } from "./xref.ts";

/** The one format an edit writes: the 2018 format's. */
export const EDIT_VERSION = "AC1032";

/** The most bytes of a header variable read for its value, comments among them. */
const MOST_VARIABLE = 1 << 20;

/** The value of a header variable, from the bytes of its groups. */
export function headerValue(bytes: Uint8Array, doc: DxfDocument, name: string): string | undefined {
  const variable = doc.header().find((v) => v.name === name);

  if (!variable) return undefined;

  const text = new TextDecoder("latin1").decode(
    bytes.subarray(variable.start, variable.start + Math.min(variable.length, MOST_VARIABLE)),
  );

  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));

  // The code 9 and the name, then the value's group, past any comment, group 999.
  for (let i = 2; i + 1 < lines.length; i += 2)
    if (lines[i]!.trim() !== "999") return lines[i + 1]!.trim();

  return undefined;
}

/**
 * The document of a DXF an edit may be made in, or an `EditError` for one it refuses: one given
 * as binary, past the document's caps, or of a format other than 2018's.
 */
export function editableDXF(bytes: Uint8Array): DxfDocument {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, BINARY.length));

  if (head === BINARY) throw new EditError("The file is a binary DXF, which no edit takes");
  const reader = new DxfDocumentReader();
  reader.push(bytes);
  const doc = reader.end();

  if (doc.capped)
    throw new EditError("The file holds more records than an edit lists, so no edit takes it");
  const version = headerValue(bytes, doc, "$ACADVER");

  if (version !== EDIT_VERSION)
    throw new EditError(
      `The file is of the format ${version ?? "it does not name"}, and an edit writes only the 2018 format, ${EDIT_VERSION}`,
    );

  return doc;
}

/** Checks that the bytes are those the edit was planned on, and those the read was of. */
export function checkHash(bytes: Uint8Array, edit: Edit, read: DrawingRead | undefined): void {
  const hash = sha256(bytes);

  if (hash !== edit.sha256)
    throw new EditError(
      `The file's SHA-256 is ${hash}, not the ${edit.sha256} the edit was planned on: it changed after the edit was planned`,
    );

  if (read !== undefined && read.sha256 !== hash)
    throw new EditError("The read given is of other bytes than the file's");
}

/**
 * The edited copy of a DXF of the 2018 format. Throws only `EditError`: for bytes whose SHA-256
 * is not the edit's, for a file an edit refuses, and for a statement it cannot make.
 */
export function editDXF(bytes: Uint8Array, edit: Edit, read: DrawingRead): Uint8Array {
  return editDXFWithRecords(bytes, edit, read);
}

interface RecordRewrite extends RecordEdits {
  readonly bytes: Uint8Array;
  readonly doc: DxfDocument;
  readonly extra?: { readonly copied: CopiedRecords; readonly added: AddedRecords };
}

/** A rewriter can decline a plan, leaving the original pass to write it or diagnose it. */
export function editDXFWithRecords(
  bytes: Uint8Array,
  edit: Edit,
  read: DrawingRead,
  rewrite?: (records: RecordRewrite) => Uint8Array | undefined,
): Uint8Array {
  try {
    const made = editToMake(edit);
    checkHash(bytes, made, read);
    const doc = editableDXF(bytes);

    const adds = writesAdditions(read, made);
    const copying = copies(made);

    if (made.statements.length === 0 && !adds) return bytes.slice();
    const refused = lintEdit(made, read, { format: "dxf" }).find((d) => d.severity === "error");

    if (refused !== undefined) throw new EditError(refused.message, refused.statement);

    if (xrefPathsHeld(read, made)) return bytes.slice();
    // A later edit of the same name erases the earlier additions it replaces or drops.
    const stated = adds ? withReplacement(made, replacement(read, made)) : made;

    const { erased, patched } =
      stated.statements.length > 0
        ? recordEdits(bytes, doc, stated, read)
        : { erased: new Set<number>(), patched: new Map<number, Uint8Array>() };

    let extra: RecordRewrite["extra"];

    if (adds || copying) {
      const file = dxfAdditionsFile(bytes, doc);
      const a = adds ? addedOf(read, made, file) : undefined;
      const record = a === undefined ? undefined : planRecord(a.plan, file, made.name);
      const plan = copyPlan(read, made, file.handseed);

      // What a copy takes that the read does not show is numbered after the additions' records.
      const copied = copiedRecords(
        bytes,
        doc,
        plan,
        record?.handseed ?? plan.next,
        patched,
        erased,
      );

      const encoder = new TextEncoder();
      const base = new Map(patched);

      for (const [i, t] of copied.patched) base.set(i, encoder.encode(t));

      const added =
        a === undefined || record === undefined
          ? { before: new Map<number, string>(), patched: new Map<number, string>() }
          : addRecord(
              bytes,
              doc,
              file,
              addedRecords(bytes, doc, file, a.plan, a.marks, startsOf(a), base),
              record,
              made.name,
              a.record,
              base,
            );

      extra = { copied, added };
    }

    const result = rewrite?.({ bytes, doc, erased, patched, ...(extra && { extra }) });

    if (result !== undefined) return result;
    let before: ReadonlyMap<number, string> = new Map();
    let texts: ReadonlyMap<number, string> = new Map();
    let seed: ReturnType<typeof withHandseed>;

    if (extra) {
      const { copied, added } = extra;
      const joined = new Map(copied.before);

      for (const [i, t] of added.before) joined.set(i, (joined.get(i) ?? "") + t);
      before = joined;
      texts = new Map([...copied.patched, ...added.patched]);
      seed = withHandseed(bytes, doc, copied.next);

      if (seed === undefined) throw new EditError("The file's header holds no $HANDSEED");

      // A record a statement changed, such as a block's list an erasure took an insert out of,
      // takes the additions' changes on top of the statement's.
      for (const i of texts.keys())
        if (erased.has(i))
          throw new EditError(
            `The record ${doc.handle(i) ?? i} is erased by a statement and changed by the additions`,
          );
    }

    const encoder = new TextEncoder();
    const parts: Uint8Array[] = [];
    let seeded = false;

    for (let i = 0; i < doc.count; i++) {
      const put = before.get(i);

      if (put !== undefined) parts.push(encoder.encode(put));

      if (erased.has(i)) continue;
      const start = doc.starts[i]!;
      const end = start + doc.length(i);
      const text = texts.get(i);

      const held = patched.get(i);

      if (text !== undefined) parts.push(encoder.encode(text));
      else if (seed !== undefined && seed.start >= start && seed.end <= end) {
        // A header a statement changed too, such as its `$VISRETAIN`, takes the seed on top.
        const made = held === undefined ? undefined : withHandseedIn(held, seed.text);

        if (held !== undefined && made === undefined)
          throw new EditError("The changed header holds no $HANDSEED to write again");
        parts.push(
          ...(made === undefined
            ? [
                bytes.subarray(start, seed.start),
                encoder.encode(seed.text),
                bytes.subarray(seed.end, end),
              ]
            : [made]),
        );
        seeded = true;
      } else parts.push(held ?? bytes.subarray(start, end));
    }

    if (seed !== undefined && !seeded)
      throw new EditError(
        "The file's $HANDSEED is in a record the additions change, so it is not written again",
      );

    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;

    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }

    return out;
  } catch (error) {
    if (error instanceof EditError) throw error;
    throw new EditError(
      `The edit could not be made: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

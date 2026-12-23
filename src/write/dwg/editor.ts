// The editor the `tsdraft` command runs for a `.dwg` file when no installed package reads DWG files
// and `--reader` names none: the edit, the read and the structure check the job's checks need. A
// file's document is read once for each array of its bytes and kept while their SHA-256 is the one
// it was read at, so bytes changed in place are read again.
import { canonicalHandle } from "../../edit/model.ts";
import type { DrawingRead, ReadPart } from "../../read/model.ts";
import type { FileEditor, RecordLinks } from "../../edit/checks.ts";
import { asEdit, checkMade, edited, type EditCodec, LEFT_OUT, MADE_AGAIN } from "./edit.ts";
import type { DwgDocument } from "../../read/dwg/document.ts";
import { RECORD } from "../../read/dwg/document.ts";
import { decodeBudgetOf, FIXED_KINDS, readDWGBytes } from "../../read/dwg/reader.ts";
import { Records, sameBytes, type Decoded } from "./edit-records.ts";
import { dwgText } from "./text.ts";
import { isString } from "./guards.ts";
import { TYPE } from "../../read/dwg/object-schemas.ts";
import { fieldOf } from "../../read/dwg/schema.ts";
import { hexOf } from "../../read/dwg/handles.ts";
import { Sha256 } from "./sha256.ts";
import { documentStructure } from "./structure.ts";
import { readHeader } from "../../read/dwg/sections.ts";
import { Malformed } from "../../read/dwg/bits.ts";
import { isBigint } from "./guards.ts";

interface Held {
  sha256: string;
  document: DwgDocument;
  read?: DrawingRead;
  /** The part `read` keeps and the blocks it keeps apart, as JSON, or undefined for neither. */
  only?: string;
}

export const editor = editorWith();

/** Keep the document cache local to one editor and its choice of codecs. */
export function editorWith(codec?: EditCodec): FileEditor {
  const decode = codec?.read ?? readDWGBytes;

  const held = new WeakMap<Uint8Array, Held>();

  const hashOf = (bytes: Uint8Array): string =>
    Array.from(new Sha256().update(bytes).digest(), (b) => b.toString(16).padStart(2, "0")).join(
      "",
    );

  function readOf(
    bytes: Uint8Array,
    geometry: boolean,
    only?: ReadPart,
    blocks?: readonly string[],
    fieldText = false,
  ): Held {
    const sha256 = hashOf(bytes);

    const part =
      only === undefined && blocks === undefined && !fieldText
        ? undefined
        : JSON.stringify([only, blocks, fieldText]);

    let found = held.get(bytes);

    if (
      found?.sha256 !== sha256 ||
      (geometry && (found.read === undefined || found.only !== part))
    ) {
      const { read, document } = decode(bytes, {
        ...(geometry && { geometry }),
        ...(only !== undefined && { only }),
        ...(blocks !== undefined && { blocks }),
        ...(fieldText && { fieldText }),
      });

      found = {
        sha256,
        document,
        ...(geometry && { read }),
        ...(part !== undefined && { only: part }),
      };
      held.set(bytes, found);
    }

    return found;
  }

  return {
    read: async (bytes, only, blocks, fieldText) =>
      readOf(bytes, true, only, blocks, fieldText === true).read!,
    edit: (bytes, edit, read) =>
      asEdit(() => {
        const made = checkMade(bytes, edit, read);

        return edited(readOf(bytes, false).document, made, read, codec);
      }),
    structure: (bytes) => {
      try {
        return documentStructure(readOf(bytes, false).document);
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
    },
    records(bytes) {
      const doc = readOf(bytes, false).document;
      const out = new Map<string, Uint8Array>();

      for (let i = 0; i < doc.count; i++) {
        if (doc.flags[i]! & RECORD.replaced) continue;
        const start = doc.offsets[i]!;
        out.set(hexOf(doc.handles[i]!), doc.objects.subarray(start, start + doc.lengths[i]!));
      }

      // Each section a copy keeps as the file holds it: its size and how it is stored, and its data,
      // or its stored pages and their places where it is not read, as one the map calls encrypted
      // with a 2.
      for (const s of doc.container.sections) {
        if (LEFT_OUT.has(s.name) || MADE_AGAIN.has(s.name)) continue;
        const opaque = s.problem !== undefined;

        const how = {
          size: s.size,
          pageSize: s.maxPageSize,
          compressed: s.compressed,
          encrypted: s.encrypted,
          ...(opaque && { pages: s.pages.map((p) => [p.startOffset, p.dataSize]) }),
        };

        const data = opaque ? joined(s.pages.map((p) => p.stored)) : s.data;
        out.set(`section ${s.name}`, joined([new TextEncoder().encode(JSON.stringify(how)), data]));
      }

      return out;
    },
    headerWithoutSeed(bytes, visretain = false) {
      const doc = readOf(bytes, false).document;
      const data = (name: string) => doc.container.sections.find((s) => s.name === name)?.data;
      const header = data("AcDb:Header");

      const vars =
        header === undefined
          ? {}
          : {
              ...readHeader(header, doc.format, decodeBudgetOf(doc.file.length)).vars,
              HANDSEED: undefined,
              ...(visretain && { VISRETAIN: undefined }),
            };

      // The auxiliary header's low half of the seed, at 0x55.
      const aux = data("AcDb:AuxHeader")?.slice();

      if (aux !== undefined && aux.length >= 0x59) aux.fill(0, 0x55, 0x59);

      return JSON.stringify([vars, aux === undefined ? null : Array.from(aux)], (_, v) =>
        isBigint(v) ? v.toString() : v,
      );
    },
    xrefPathOnly(_was, now, key, source, xref, path) {
      if (xref.path === path || xref.handle === undefined) return false;
      const held = xrefRecord(source, key);

      // The source's record with the new path, encoded as the edit encodes it, is the copy's.
      return (
        held !== undefined &&
        canonicalHandle(xref.handle) === canonicalHandle(key) &&
        sameBytes(
          held.records.encode(held.i, { ...held.rec, xrefPath: dwgText(path) }, held.pad),
          now,
        )
      );
    },
    links(bytes) {
      const doc = readOf(bytes, false).document;
      const out = new Map<string, RecordLinks>();
      // A dictionary's entries where the records read; a file whose classes do not lists none.
      let records: Records | undefined;

      try {
        records = new Records(doc);
      } catch (e) {
        if (!(e instanceof Malformed)) throw e;
        records = undefined;
      }

      for (let i = 0; i < doc.count; i++) {
        if (doc.flags[i]! & RECORD.replaced) continue;
        const references: string[] = [];

        for (let k = doc.refStarts[i]!; k < doc.refStarts[i + 1]!; k++)
          references.push(hexOf(doc.refHandles[k]!));
        const owner = doc.owners[i]!;

        const entries =
          records !== undefined && doc.types[i] === TYPE.DICTIONARY
            ? dictionaryEntries(records, i)
            : undefined;

        out.set(hexOf(doc.handles[i]!), {
          ...(owner !== 0 && { owner: hexOf(owner) }),
          references,
          kind:
            doc.classNames.get(doc.types[i]!) ??
            FIXED_KINDS[doc.types[i]!] ??
            `type ${doc.types[i]}`,
          ...(entries !== undefined && { entries }),
        });
      }

      return out;
    },
  };

  /**
   * The block record of an xref under `key`, decoded, or undefined where it is no such record or does
   * not decode. Its xref path is its xref path name (spec 20.4.52), the one place a DWG holds it.
   */
  function xrefRecord(
    bytes: Uint8Array,
    key: string,
  ): (Decoded & { readonly records: Records; readonly i: number }) | undefined {
    let records: Records;

    try {
      records = new Records(readOf(bytes, false).document);
    } catch (e) {
      if (!(e instanceof Malformed)) throw e;

      return undefined;
    }

    const i = records.indexOfHex(key);

    if (i === undefined || records.kind(i) !== "BLOCK_RECORD") return undefined;
    const d = records.decoded(i);

    return isString(d) || fieldOf.number(d.rec, "isXref") !== 1 ? undefined : { ...d, records, i };
  }
}

/** A dictionary's entries, each name's handle, where its record decodes. */
function dictionaryEntries(records: Records, i: number): Record<string, string> | undefined {
  const d = records.decoded(i);

  if (isString(d)) return undefined;
  const names = fieldOf.texts(d.rec, "names") ?? [];
  const entries = fieldOf.handles(d.rec, "entries") ?? [];
  const out: Record<string, string> = {};

  names.forEach((name, k) => {
    const key = records.key(i, entries[k]);

    if (key !== undefined) out[name] = hexOf(key);
  });

  return out;
}

function joined(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;

  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }

  return out;
}

// Parts of reading and editing a file that another engine can do in place of this code, sooner and
// with the same results. This code asks for each part where it needs it, and does it itself where
// there is no engine or the engine answers undefined.
import type { DxfDocument } from "./read/document.ts";
import type { Container, ContainerLimits } from "./read/dwg/container.ts";
import type { MapEntry, RawObject } from "./read/dwg/objects.ts";
import type { Field, Rec } from "./read/dwg/schema.ts";
import type { StreamLayout, TextFormat } from "./read/dwg/sections.ts";
import type { encodeObjectMap } from "./write/dwg/sections.ts";

export interface Engine {
  /** The SHA-256 of `bytes`, in lower-case hexadecimal. */
  readonly sha256?: (bytes: Uint8Array) => string;
  /** The document of a DXF pushed whole. */
  readonly dxfDocument?: (bytes: Uint8Array) => DxfDocument;
  /** A DWG's container. Undefined for one with a problem to report. */
  readonly container?: (file: Uint8Array, limits: ContainerLimits) => Container | undefined;
  /** The frames of a DWG's records, asked for in `order`. Undefined for one that does not read. */
  readonly frames?: (
    objects: Uint8Array,
    entries: readonly MapEntry[],
    order: readonly number[],
    format: TextFormat,
  ) => (place: number) => RawObject | undefined;
  /**
   * A record's fields, where its streams end and what the fields charge a budget. Undefined for
   * fields that do not read or that cost more than `left`.
   */
  readonly fields?: (
    raw: RawObject,
    fields: readonly Field[],
    left: number,
  ) => { rec: Rec; layout: StreamLayout; words: number } | undefined;
  /**
   * Says that a read drops the entity at this offset, whose fields it asks for next. Of plain
   * linework `fields` may then give those of `ENTITY_COMMON` alone.
   */
  readonly dropped?: (offset: number) => void;
  /** True for the record `fields` gave last where all its numbers are finite. */
  readonly finite?: (record: Rec) => boolean;
  /** A page of a DWG's section as an edit compresses it. Undefined for one of an odd size. */
  readonly compress?: (page: Uint8Array) => Uint8Array | undefined;
  /** A DWG's object map. Undefined for one too large. */
  readonly handles?: (...entries: Parameters<typeof encodeObjectMap>) => Uint8Array | undefined;
}

/** The engine of the call that runs now, if it has one. */
export let engine: Engine | undefined;

/** Runs a synchronous call with the parts `next` has. */
export function using<T>(next: Engine, run: () => T): T {
  const before = engine;
  engine = next;

  try {
    return run();
  } finally {
    engine = before;
  }
}

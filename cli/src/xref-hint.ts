// The blocks a sheet read may need to request separately.
import type { DrawingRead, ReadPart } from "tsdraft";
import { isString } from "./guards.ts";

/** The extent to try first on the sheet reader's own bytes. Never drawing data. */
export type SheetHint =
  | "whole"
  | {
      readonly layouts: readonly string[];
      readonly blocks: readonly string[];
      readonly areas?: ReadPart["areas"];
    };

export const overLimit = (read: DrawingRead): boolean =>
  (read.model.other?.["past the limit"] ?? 0) > 0;

export function sheetHint(read: DrawingRead, most: number): SheetHint | undefined {
  if (read.only === undefined) return overLimit(read) ? undefined : "whole";
  const blocks = pastBlocks(read);

  if (blocks.length === 0 || blocks.length > most) return undefined;

  return { layouts: read.layouts.map((layout) => layout.name), blocks };
}

/** The handles of the blocks the read's spaces draw that the read left past its limit. */
export function pastBlocks(read: DrawingRead): string[] {
  const past = new Map<string, string>();
  const byName = new Map<string, string>();

  for (const b of read.blocks) {
    if (!isString(b.handle) || (b.other["past the limit"] ?? 0) === 0) continue;
    past.set(b.handle, b.handle);
    byName.set(b.name, b.handle);
  }

  if (past.size === 0) return [];
  const out = new Set<string>();

  for (const list of [read.model.entities, ...read.layouts.map((l) => l.entities)])
    for (const e of list ?? []) {
      const h =
        e.kind === "insert"
          ? byName.get(e.block)
          : "blockHandle" in e && isString(e.blockHandle)
            ? past.get(e.blockHandle)
            : undefined;

      if (h !== undefined) out.add(h);
    }

  return [...out];
}

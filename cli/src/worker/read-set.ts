// The installed library can supply one batch. For other libraries, keep
// each readPicture call next to its consumer, including the font lookup.
import type { DrawingRead } from "tsdraft";
import { framed } from "../framed.ts";
import type { DrawingSummary } from "../state.ts";
import { farFromOrigin } from "./diagnostics.ts";
import type { CoreLibrary } from "./library.ts";
import type { ReadContext } from "./reads.ts";

/** The names of a read's layouts that have a picture: a layout the read did not read is not empty. */
export function pictured(read: DrawingRead): string[] {
  const names = new Set<string>();

  for (const layout of read.layouts) if (layout.entities !== undefined) names.add(layout.name);

  return [...names];
}

/** The names of a read's layouts that hold nothing, no viewport and no entity. */
function blankLayouts(read: DrawingRead): Set<string> {
  const seen = new Set<string>();
  const blank = new Set<string>();

  // The first of a name is the one drawn, as in `pictured`.
  for (const layout of read.layouts) {
    if (layout.entities === undefined || seen.has(layout.name)) continue;
    seen.add(layout.name);

    if (layout.entities.length === 0 && layout.viewports.length === 0) blank.add(layout.name);
  }

  return blank;
}

interface PreparedRead {
  model: string;
  layouts: { name: string; svg: string }[];
  listing: Omit<DrawingSummary, "extents">;
}

export function readSet(
  library: CoreLibrary,
  read: DrawingRead,
  options: ReadContext["options"],
  fontsOf: ReadContext["fontsOf"],
  width?: number,
  prepared?: PreparedRead,
) {
  const model = prepared?.model ?? library.readPicture(read, { ...options, margin: 0 }).svg;
  const { svg, min, max } = framed(model);
  const far = farFromOrigin(min, max, svg, width);
  const blank = blankLayouts(read);
  const sheets: { name: string; svg: string; fonts: string[]; blank?: true }[] = [];

  for (const name of pictured(read)) {
    const sheet =
      prepared?.layouts[sheets.length]?.svg ??
      library.readPicture(read, { ...options, layout: name }).svg;

    sheets.push({
      name,
      svg: sheet,
      fonts: fontsOf(sheet),
      ...(blank.has(name) && { blank: true }),
    });
  }

  return { svg, min, max, far, sheets, listing: prepared?.listing };
}

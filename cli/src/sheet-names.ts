// Picture names for render and write. The caller supplies the directory entries.
import { basename, extname } from "node:path";

/** Does another drawing or program in the folder already use this stem? */
export function pictureTwin(own: string, stem: string, others: readonly string[]): boolean {
  return others.some(
    (other) =>
      other.toLowerCase() !== own &&
      /\.(?:[cm]?[jt]sx?|dxf|dwg)$/i.test(other) &&
      basename(other, extname(other)).toLowerCase() === stem.toLowerCase(),
  );
}

/**
 * The name of a layout's pictures, without an extension: the drawing file's name, `.layout-`
 * and the layout's name with every character a file name may not hold as `_`. A second layout
 * that comes to the same name has a number after it.
 */
export function layoutFile(name: string, layout: string, taken: Set<string>): string {
  const safe = layout.replaceAll(/[^A-Za-z0-9._-]/g, "_");
  let stem = `${name}.layout-${safe}`;

  for (let n = 2; taken.has(stem.toLowerCase()); n++) stem = `${name}.layout-${safe}-${n}`;
  taken.add(stem.toLowerCase());

  return stem;
}

/**
 * The stem of a layout's pictures, `<name>.layout-<layout>`, as `tsdraft render` names them, and
 * one not taken yet among `taken`, which holds the stems taken by their paths in lower case.
 */
export function sheetStem(
  folder: string,
  name: string,
  layout: string,
  taken: Set<string>,
): string {
  const safe = layout.replaceAll(/[^A-Za-z0-9._-]/g, "_");
  let stem = `${name}.layout-${safe}`;

  for (let n = 2; taken.has(`${folder}/${stem}`.toLowerCase()); n++)
    stem = `${name}.layout-${safe}-${n}`;
  taken.add(`${folder}/${stem}`.toLowerCase());

  return stem;
}

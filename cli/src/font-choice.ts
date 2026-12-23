import { capHeightOf, FONTS } from "tsdraft";

/** The `font-family` `toSVG` writes for each font of `FONTS`, by the font's name. */
export const FAMILIES = new Map<string, string>(
  Object.entries(FONTS).map(([font, info]) => [font, info.family]),
);

/** A font file the renderer loads, and what the SVG's `font-family` becomes for it. */
export interface Face {
  /** The `font-family` `toSVG` writes for the font. */
  readonly family: string;
  /** The family name the file gives itself, which the renderer finds it by. */
  readonly face: string;
  readonly file: string;
  /** The height of a capital in the file, as a share of the font's size. */
  readonly capHeight: number;
  /** The file of the face's bold, of the same family, and the height of a capital in it. */
  readonly bold?: { readonly file: string; readonly capHeight: number };
}

/** Prefer the project file, preserving the family's existing bold file. */
export function projectFace(
  name: string,
  path: string,
  capHeight: number,
  bold: Face["bold"],
): Face {
  return {
    face: name,
    family: FAMILIES.get(name) ?? `"${name}", sans-serif`,
    file: path,
    capHeight: capHeightOf(name) ?? capHeight,
    ...(bold && { bold }),
  };
}

/** Size an exact match by its CAD metrics and a substitute by its own capitals. */
export function systemCap(
  font: string,
  face: string,
  measured: number | undefined,
  bold: boolean,
): number | undefined {
  return (face === font ? capHeightOf(font, bold) : measured) ?? capHeightOf(font);
}

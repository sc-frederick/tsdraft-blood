// Prepare the command's SVG for resvg without loading a font or drawing pixels.
import { sheetPlotScale } from "./framed.ts";
import type { PngRequest } from "./png-child.ts";

const FOREGROUND = "#f2f2f3";

const attribute = (value: string): string =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

export function pngInput(
  svg: string,
  fitted: number,
  faces: PngRequest["faces"],
  capHeight: number,
) {
  const [, , w = 1, h = 1] = (/viewBox="([^"]+)"/.exec(svg)?.[1] ?? "").split(" ").map(Number);
  // resvg ignores non-scaling-stroke, so each stroke width, which toSVG gives in screen pixels
  // on the group and on each element with a heavier or lighter pen, is turned into drawing units
  // for this size, in proportion to the group's.
  const base = Number(/<g [^>]*stroke-width="([^"]*)"/.exec(svg)?.[1]) || 1;

  // A layout's lines are as wide as their lineweights on the paper. They are kept, and all
  // widened alike only where the default pen would come out under a pixel wide.
  const toUnits = / data-layout="/.test(svg)
    ? Math.max(1, 1 / (base * sheetPlotScale(svg) * (fitted / w)))
    : Math.max(1, fitted / 1200) / (fitted / w) / base;

  // `toSVG` gives each text the height of its capitals, and sizes it for the font it names.
  // Here it is sized for the face it is drawn in, so that its capitals are that tall, in bold where
  // the text is bold and the face has one.
  const byFamily = new Map(faces.map((face) => [attribute(face.family), face]));

  let set = svg.replace(
    /( font-weight="bold")? font-size="[^"]*" font-family="([^"]*)" data-height="([^"]*)"/g,
    (_, bold: string | undefined, family: string, height: string) => {
      const face = byFamily.get(family);
      const cap = (bold ? face?.bold?.capHeight : undefined) ?? face?.capHeight ?? capHeight;
      const size = Number(height) / cap;

      return `${bold ?? ""} font-size="${size}" font-family="${face ? attribute(face.face) : family}"`;
    },
  );

  // A picture from a copy of tsdraft that gives no height keeps its sizes.
  for (const { family, face } of faces) {
    set = set.replaceAll(
      ` font-family="${attribute(family)}"`,
      ` font-family="${attribute(face)}"`,
    );
  }

  const source = set
    .replace("<svg ", `<svg color="${FOREGROUND}" `)
    .replace(
      /stroke-width="([^"]*)"/g,
      (_, px: string) => `stroke-width="${Number(px) * toUnits}"`,
    );

  return { source, w, h };
}

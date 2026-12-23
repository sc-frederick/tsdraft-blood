import { FONT_METRICS } from "../src/font-metrics.ts";
import { FONTS } from "../src/fonts.ts";

// Whole-document writers embed the built-in metrics. A missing or
// replaced face needs the host's own positioning and diagnostics.
const builtIn = Object.keys(FONTS).map((name) => [name, FONT_METRICS[name]]);

export function originalFaces() {
  return builtIn.every(([name, face]) => face !== undefined && FONT_METRICS[name] === face);
}

// The columns of a character's row, in the order LAY_ADVANCE and those after it name.
export const COLUMNS = [
  "advances",
  "lefts",
  "rights",
  "tops",
  "bottoms",
  "stackTops",
  "heads",
  "tails",
];

/** The regular faces in the order of FONTS, and then each bold face. */
export function facesOf() {
  const names = Object.keys(FONTS);
  const regular = names.map((font, name) => ({ font, name, own: FONT_METRICS[font] }));

  const bold = regular
    .filter(({ font }) => FONT_METRICS[font].bold !== undefined)
    .map(({ font, name }) => ({ font, name, own: FONT_METRICS[font].bold, bold: true }));

  return [...regular, ...bold];
}

// The read has already passed the data-only snapshot guard. Its style
// identities still own the file measurements, even for identically named
// fonts. Copy both cached tables before sending them across the ABI.
import { FONT_METRICS_RANGES } from "../src/font-metrics.ts";
import { isString } from "../src/guards.ts";
import { base64 } from "../src/raster.ts";
import { textFontOf, textInk } from "../src/text-font.ts";
import { faceTable } from "./measure.mjs";
import { COLUMNS } from "./paragraph-faces.mjs";

const littleEndian = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1;

const suppliedTables = new WeakMap();
const rows = FONT_METRICS_RANGES.reduce((n, [first, last]) => n + last - first + 1, 0);

/** A supplied face's numbers as Blood reads them, and a byte for each character it has. */
function suppliedTable(ink) {
  let table = suppliedTables.get(ink);

  if (table) return table;
  const numbers = [ink.below, ink.afterStack, ink.unit];

  for (let row = 0; row < rows; row++) for (const column of COLUMNS) numbers.push(ink[column][row]);
  table = new Uint8Array(8 * numbers.length + rows);
  table.set(new Uint8Array(Float64Array.from(numbers).buffer));
  table.set(ink.available.map(Number), 8 * numbers.length);
  suppliedTables.set(ink, table);

  return table;
}

export function editInk(textStyles) {
  if (!Array.isArray(textStyles) || textStyles.length > 100000) return;
  const faces = new Map();
  const names = new Set();

  for (const style of textStyles) {
    if (!isString(style?.name) || style.name.length > 2049) return;
    const key = style.name.toLowerCase();

    if (names.has(key)) return;
    names.add(key);
    const font = textFontOf(style);

    if (!font) continue;

    if (!faces.has(font)) {
      const ink = textInk(font);

      if (!ink || faces.size >= 128 || !littleEndian) return;
      const line = faceTable(ink, font.family, true);
      const paragraph = suppliedTable(ink);
      const metrics = new Uint8Array(line.length + paragraph.length);
      metrics.set(line);
      metrics.set(paragraph, line.length);
      faces.set(font, { family: font.family, styles: [], metrics: base64(metrics) });
    }

    faces.get(font).styles.push(style.name);
  }

  return [...faces.values()];
}

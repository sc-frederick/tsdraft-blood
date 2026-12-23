// The read has already passed the data-only snapshot guard. Its style
// identities still own the file measurements, even for identically named
// fonts. Copy both cached tables before sending them across the ABI.
import { isString } from "../src/guards.ts";
import { base64 } from "../src/raster.ts";
import { textFontOf, textInk } from "../src/text-font.ts";
import { faceTable } from "./measure.mjs";
import { suppliedTable } from "./paragraph-layout.mjs";

const littleEndian = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1;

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

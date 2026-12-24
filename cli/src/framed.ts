// The frame the command gives a model-space picture, which `tsdraft/png` gives it too, and the
// size its PNG is drawn at.

/** Physical page units for each layout unit in a sheet SVG. */
export function sheetPlotScale(svg: string): number {
  return Number(/^<svg [^>]* data-plot-scale="([^"]+)"/.exec(svg)?.[1] ?? 1);
}

/** The most pixels one PNG may have: 16 million, 64 MB while it is drawn. */
export const MAX_PIXELS = 16_000_000;

/** How a picture is drawn as a PNG: the width it is drawn, and its `viewBox`'s width and height. */
export interface Fitted {
  /** The width in pixels it is drawn, which is NaN when it fits within `MAX_PIXELS` at none. */
  readonly width: number;
  readonly across: number;
  readonly down: number;
}

/**
 * The width a PNG of the SVG asked for `width` pixels wide is drawn, its height following the
 * picture's proportions: narrower when that would make more than `MAX_PIXELS`.
 */
export function fitted(svg: string, width: number): Fitted {
  const [, , across = 1, down = 1] = (/viewBox="([^"]+)"/.exec(svg)?.[1] ?? "")
    .split(" ")
    .map(Number);

  const aspect = Math.max(down, 1e-9) / Math.max(across, 1e-9);
  const drawn = Math.max(1, Math.min(width, Math.floor(Math.sqrt(MAX_PIXELS / aspect))));

  // Too tall even one pixel wide, or a box that is not numbers.
  return { width: drawn * drawn * aspect <= MAX_PIXELS ? drawn : NaN, across, down };
}

/** An SVG with the margin `toSVG` gives by default, and the extents of what it draws. */
export interface Framed {
  readonly svg: string;
  readonly min: [number, number];
  readonly max: [number, number];
}

/**
 * Reads the extents from an SVG drawn with no margin, then gives it the margin `toSVG` uses by
 * default, 2% of the larger side, so one render serves both.
 */
export function framed(svg: string): Framed {
  const box = /viewBox="([^"]+)"/.exec(svg);
  const [x = 0, y = 0, w = 1, h = 1] = (box?.[1] ?? "").split(" ").map(Number);
  const m = Math.max(w, h, 1) * 0.02;
  const round = (n: number) => Number(n.toFixed(6));
  const frame = [x - m, y - m, w + m * 2, h + m * 2].map(round);
  // A model-space background covers the added margin, too. A sheet has its own paper.
  const enlarged = svg.replace(/viewBox="[^"]+"/, `viewBox="${frame.join(" ")}"`);

  return {
    svg: enlarged.replace(
      /<rect data-background="" x="[^"]+" y="[^"]+" width="[^"]+" height="[^"]+"/,
      `<rect data-background="" x="${frame[0]}" y="${frame[1]}" width="${frame[2]}" height="${frame[3]}"`,
    ),
    // The SVG flips Y, so its top edge is the drawing's highest point.
    min: [round(x), round(-y - h)],
    max: [round(x + w), round(-y)],
  };
}

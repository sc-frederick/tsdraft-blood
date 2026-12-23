// The process that draws PNGs for the command. The renderer is a native module, and a fault in
// it ends the process it runs in, so it runs here and not in the command: `png.ts` starts this
// process, sends it one picture at a time and starts another when this one dies.
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { renderAsync as RenderAsync } from "@resvg/resvg-js";
import { pngInput } from "./png-input.ts";
import { sheetCoverage } from "./sheet-coverage.ts";
import type { SheetCoverage } from "./state.ts";

const require = createRequire(import.meta.url);

// `toSVG` sets each text in a font family for its style's font, ending in a generic family.
// This font, JetBrains Mono under the OFL in assets/fonts/OFL.txt, answers for every family
// that a request names no face for. A text is then as long and as tall as it plots, in this
// font's letters. The system's fonts are not consulted: a request brings the file of each face
// it wants.
const FONT = fileURLToPath(new URL("../assets/fonts/JetBrainsMono-Regular.ttf", import.meta.url));

/** The page's dark theme: color 7, drawn as currentColor, is bone on ink as in CAD. */
const BACKGROUND = "#0b0b0c";

/** A picture to draw, and the answer to it. */
export interface PngRequest {
  readonly id: number;
  readonly svg: string;
  /** Measure the ink in a whole layout as it plots. */
  readonly measure: boolean;
  /** The width in pixels, already narrowed to what one PNG may have. */
  readonly width: number;
  /**
   * The font file to set a font family of the SVG in, with the family name the file has and
   * the height of its capitals as a share of its size.
   */
  readonly faces: readonly {
    readonly family: string;
    readonly face: string;
    readonly file: string;
    readonly capHeight: number;
    /** The file of its bold, of the same family name, and the height of a capital in it. */
    readonly bold?: { readonly file: string; readonly capHeight: number };
  }[];
  /** The height of a capital of this process's own font, as a share of its size. */
  readonly capHeight: number;
}

export interface Rendered {
  readonly png: Uint8Array;
  readonly coverage?: SheetCoverage;
}

export type PngAnswer = { readonly id: number } & (Rendered | { readonly error: string });

let render: typeof RenderAsync | undefined;

// Where the machine runs short of memory, the kernel ends this process before the command.
try {
  writeFileSync("/proc/self/oom_score_adj", "1000");
} catch {
  // Not Linux, or not allowed: the heap's cap and the picture's deadline still hold.
}

async function draw({
  svg,
  width: fitted,
  faces,
  capHeight,
  measure,
}: PngRequest): Promise<Rendered> {
  if (render === undefined) {
    const resvg: { renderAsync: typeof RenderAsync } = require("@resvg/resvg-js");
    render = resvg.renderAsync;
  }

  const { source, w, h } = pngInput(svg, fitted, faces, capHeight);

  const image = await render(source, {
    fitTo: { mode: "width", value: fitted },
    background: BACKGROUND,
    font: {
      fontFiles: [
        FONT,
        ...faces.flatMap((face) => [face.file, ...(face.bold ? [face.bold.file] : [])]),
      ],
      loadSystemFonts: false,
      defaultFontFamily: "JetBrains Mono",
      monospaceFamily: "JetBrains Mono",
      sansSerifFamily: "JetBrains Mono",
      serifFamily: "JetBrains Mono",
    },
  });

  return {
    png: image.asPng(),
    ...(measure && { coverage: sheetCoverage(image.pixels, image.width, image.height, w, h) }),
  };
}

process.on("message", (request: PngRequest) => {
  draw(request).then(
    (picture) => process.send!({ id: request.id, ...picture } satisfies PngAnswer),
    (cause: unknown) => process.send!({ id: request.id, error: String(cause) } satisfies PngAnswer),
  );
});

process.once("disconnect", () => process.exit(0));

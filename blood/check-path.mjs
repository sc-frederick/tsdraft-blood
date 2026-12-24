import assert from "node:assert/strict";
import { createDrawing, svgToPDF, toSVG } from "../src/index.ts";

export function checkPath(engine) {
  const drawing = createDrawing({ units: "in" });
  drawing.layout("A", { paper: "ANSI A" }, () => drawing.line([1, 1], [2, 2]));
  const sheet = toSVG(drawing.build(), { layout: "A" });
  const picture = (element) => sheet.replace(/<line [^>]*\/>/, element);
  const path = (d) => `<path d="${d}" stroke="#112233"/>`;

  const paths = [
    " M -.5e+1,,.25 L 1. 3e-2 C 2,3 4,5 6,7 Z M 0 0 Z ",
    "M 1 0 L 0 1 Z A 1 1 0 0 1 0 1 A 2 2 0 1 0 0 1 A 0 3 0 0 1 4 4",
    "M 0 0 A -1 -2 30 1 0 5 5 A 6 3 -45 0 1 7 8",
    "M 0 0 A 12 12 0 1 1 12 12",
    // A last-bit change in the rotation can turn two cubics into three.
    "M .934828 -.234729 A .419207 .458426 222.8054 1 0 -.491715 .888062",
    "M 0\u20031 L 1,\t2 Z",
  ];

  const pages = [
    picture(paths.map(path).join("\n")),
    picture(
      '<polygon points="1,2 3,4 5,6" fill="#123456"/>' +
        '<polyline points="0 0,, 4e-1,-.5" stroke="#111111"/>' +
        '<polygon points=" " fill="#334455"/>',
    ),
    picture(
      '<clipPath id="c"><path d="M 1 1 A 4 3 0 0 1 5 5 Z"/></clipPath>' +
        '<g clip-path="url(#c)">' +
        path(paths[0]) +
        "</g>",
    ),
  ];

  assert.deepEqual(engine.svgToPDF(pages), svgToPDF(pages), "path, points and clip operators");

  for (const element of [
    path(""),
    path("M 1 2 Q 3 4 5 6"),
    path("M 1 2 L 1E3 0"),
    path("M 1 2 L +3 4"),
    path("M 1 2 C 3 4 5 6 7"),
    path("M 1 2 A 3 4 5 0 1 6"),
    path("M 1 2 Z,"),
    path("M 0 0 A 1e30 1e30 0 1 1 1 1"),
    // A clip is read even if nothing uses it.
    '<clipPath id="c"><path d="M 1 2 L 3"/></clipPath>',
    '<polygon points="1,2 3"/>',
    '<polyline points=",1 2"/>',
    '<polygon points="1,2 3,1e999"/>',
  ]) {
    const invalid = [sheet, picture(element)];

    assert.throws(
      () => svgToPDF(invalid),
      (error) => {
        assert.ok(error instanceof RangeError);
        assert.throws(() => engine.svgToPDF(invalid), { name: error.name, message: error.message });

        return true;
      },
      element,
    );
  }
}

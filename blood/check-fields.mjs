import assert from "node:assert/strict";
import { createDrawing, toDWG } from "../src/index.ts";

// Use the public writer so a misplaced bit affects the rest of the record,
// the object map, the compressed pages and the final file, on both backends.
export function checkFields(engine) {
  let state = 90210;

  const random = (n) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

    return Math.floor((state / 2 ** 32) * n);
  };

  const coordinate = () => (random(2000000) - 1000000) / 1000;
  const base = createDrawing().build();

  for (let run = 0; run < 6; run++) {
    const entities = [];

    for (let i = 0; i < 128; i++) {
      const x = coordinate();
      const y = coordinate();
      const layer = "0";
      const color = random(2) ? [random(256), random(256), random(256)] : random(255) + 1;
      const common = { layer, color, transparency: random(91), id: "sample-" + i };

      switch (random(5)) {
        case 0:
          entities.push({
            ...common,
            kind: "line",
            from: [x, y],
            to: [x + [0, 0.000001, 0.1, 10][random(4)], y + 1],
            linetype: "DASH",
          });
          break;
        case 1:
          entities.push({
            ...common,
            kind: "polyline",
            points: [
              [x, y],
              [x + 1, y],
              [x + 2, y + 1],
            ],
            bulges: [0, 0.125],
            widths: [
              [0, 1],
              [1, 0],
            ],
            closed: false,
          });
          break;
        case 2:
          entities.push({
            ...common,
            kind: "text",
            at: [x, y],
            value: "Ø界ßλ".repeat(random(80)),
            rotation: random(360),
            height: 1,
          });
          break;
        case 3:
          entities.push({
            ...common,
            kind: "insert",
            at: [x, y],
            block: "mark",
            scale: [1 + random(2), 1 + random(2)],
          });
          break;
        default:
          entities.push({
            ...common,
            kind: "hatch",
            loops: [
              {
                points: [
                  [x, y],
                  [x + 1, y],
                  [x, y + 1],
                ],
              },
            ],
          });
      }
    }

    const drawing = {
      ...base,
      linetypes: [{ name: "DASH", description: "- -", pattern: [0.5, -0.25] }],
      blocks: [
        { name: "mark", entities: [{ kind: "line", layer: "0", from: [0, 0], to: [1, 0] }] },
      ],
      entities,
    };

    assert.deepEqual(engine.toDWG(drawing), toDWG(drawing), "DWG field batch " + run);
  }
}

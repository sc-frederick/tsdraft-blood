// Drawings that the TypeScript library tests don't make, found by the shape sweep.
import { drawing, tsdraft } from "../save.mjs";

// Leaders above, below and beside their points with a block in place of the note.
function blockLeaders() {
  const leaderStyles = [];
  const entities = [];
  let y = 0;
  for (const blockConnection of ["extents", "insertion"]) {
    for (const shaft of ["straight", "curved"]) {
      for (const direction of ["vertical", "horizontal"]) {
        const name = [blockConnection, shaft, direction].join(" ");
        const sizes = { textHeight: 0.2, arrowSize: 0.3, landing: 0.4, gap: 0.1 };
        leaderStyles.push({
          ...{ name, block: "TREE", blockConnection, shaft, direction, ...sizes },
          ...{ textStyle: "NOTES", arrowhead: "dot", blockScale: 2, scale: 1.5 },
          verticalAttachment: shaft === "curved" ? "line" : "center",
        });
        let x = 0;
        for (const side of [undefined, "above", "below", "left", "right"]) {
          for (const far of [false, true]) {
            entities.push({
              ...{ kind: "leader", layer: "0", style: name, at: [x, y] },
              shafts: [[[x - 4, y - 6]]],
              ...(side && { side }),
              ...(far && { farShafts: [[[x + 5, y + 9]]] }),
            });
            x += 20;
          }
        }
        y += 30;
      }
    }
  }
  return {
    ...tsdraft.createDrawing({ units: "in" }).build(),
    textStyles: [{ name: "NOTES", font: "Arial", widthFactor: 0.9 }],
    leaderStyles,
    blocks: [
      {
        name: "TREE",
        entities: [
          { kind: "circle", layer: "0", center: [0, 0], radius: 1 },
          { kind: "line", layer: "0", from: [-2, -1], to: [3, 0] },
        ],
      },
    ],
    entities,
  };
}
drawing("drawing/leader-blocks", blockLeaders());
